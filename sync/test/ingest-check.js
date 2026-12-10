// Stage 05 acceptance checks against the deployed web app. Not part of `npm test`.
// Needs WEBAPP_URL and INGEST_SECRET in the environment (for example a local, git-ignored .env).
// Never prints the secret.
//
// Run: node --env-file=.env sync/test/ingest-check.js --raw <raw.json>
//   <raw.json> is a raw TCGCSV dump ({ stamp?, groups, products, prices }) such as the one
//   sync/test/survey.js --save writes. It is built into a snapshot with sync/snapshot.js.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { buildSnapshot, validateSnapshot } from '../snapshot.js';

const url = process.env.WEBAPP_URL;
const secret = process.env.INGEST_SECRET;
if (!url || !secret) {
  console.error('Set WEBAPP_URL and INGEST_SECRET (for example in .env) first.');
  process.exit(2);
}
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const rawPath = arg('--raw');
if (!rawPath) { console.error('Pass --raw <raw.json>'); process.exit(2); }

const raw = JSON.parse(readFileSync(rawPath, 'utf8'));
const stamp = arg('--stamp') || raw.stamp || '2026-12-09T20:06:35+0000';
const snap = buildSnapshot({
  stamp, fetchedAt: new Date().toISOString(), categoryId: 89,
  groups: raw.groups, productsByGroup: raw.products, pricesByGroup: raw.prices,
});
const problems = validateSnapshot(snap);
if (problems.length) { console.error('local snapshot is invalid:', problems.slice(0, 5)); process.exit(1); }
const gz = (s) => gzipSync(Buffer.from(JSON.stringify(s))).toString('base64');
const payload = gz(snap);
console.log(`snapshot ${stamp}: ${snap.products.length} products, gzip+base64 ${(payload.length / 1024).toFixed(0)} KiB`);

async function post(body) {
  const t0 = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'follow',
  });
  const text = await res.text();
  const ms = Date.now() - t0;
  try { return { body: JSON.parse(text), ms }; } catch { return { body: { nonJson: text.slice(0, 200), status: res.status }, ms }; }
}

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
};

const health = await (await fetch(url, { redirect: 'follow' })).json();
check('doGet health', health.ok === true && health.service === 'riftbound', JSON.stringify(health));

let r = await post({ secret: 'wrong-secret', action: 'status' });
check('wrong secret is unauthorized', r.body.error === 'unauthorized', JSON.stringify(r.body));

r = await post({ secret, action: 'status' });
const startStamp = r.body.lastStamp;
check('status', r.body.ok === true, JSON.stringify(r.body));
if (startStamp !== null) console.log(`note: lastStamp is ${startStamp}, not null (not a fresh install)`);

const bad = structuredClone(snap);
const priced = bad.products.find((p) => Object.keys(p.finishes).length);
priced.finishes[Object.keys(priced.finishes)[0]].low = -1;
r = await post({ secret, action: 'ingest', stamp, gzipBase64: gz(bad) });
check('forced validation problem is invalid', r.body.error === 'invalid', JSON.stringify(r.body).slice(0, 200));
r = await post({ secret, action: 'status' });
check('  ... LAST_STAMP unchanged', r.body.lastStamp === startStamp, `lastStamp=${r.body.lastStamp}`);

if (startStamp !== stamp) {
  r = await post({ secret, action: 'ingest', stamp, gzipBase64: payload, _testFailAfter: 'history' });
  check('forced exception after history fails', r.body.error === 'failed', JSON.stringify(r.body).slice(0, 200));
  r = await post({ secret, action: 'status' });
  check('  ... LAST_STAMP unchanged', r.body.lastStamp === startStamp, `lastStamp=${r.body.lastStamp}`);

  r = await post({ secret, action: 'ingest', stamp, gzipBase64: payload });
  check('ingest succeeds (retry)', r.body.ok === true && !r.body.duplicate, `${JSON.stringify(r.body)} in ${(r.ms / 1000).toFixed(1)} s (round trip)`);
  check('  ... under 60 s', r.ms < 60000, `${(r.ms / 1000).toFixed(1)} s`);
}

r = await post({ secret, action: 'ingest', stamp, gzipBase64: payload });
check('same stamp again is duplicate', r.body.duplicate === true, JSON.stringify(r.body));

r = await post({ secret, action: 'status' });
check('status shows the new LAST_STAMP', r.body.lastStamp === stamp, JSON.stringify(r.body));

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
