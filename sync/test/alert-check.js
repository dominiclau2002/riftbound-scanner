// Stage 11 live alert check. Not part of `npm test`.
// Ingests a copy of snapshot.local.json with every market price moved by --pct (default 3)
// under a fake stamp, so watched cards cross a 1% threshold and the group gets an alert.
// Afterwards run the sync workflow: the real stamp differs from the fake one, so it re-ingests
// the real data and replaces the fake history rows for that date.
//
// Run: node --env-file=.env sync/test/alert-check.js [--pct 3] [--stamp 2026-12-10T00:00:00+0000]
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { validateSnapshot } from '../snapshot.js';
import { callWebapp } from '../webapp.js';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const pct = Number(arg('--pct', '3'));
const stamp = arg('--stamp', '2026-12-10T00:00:00+0000');
const { WEBAPP_URL: url, INGEST_SECRET: secret } = process.env;
if (!url || !secret) { console.error('Set WEBAPP_URL and INGEST_SECRET'); process.exit(2); }

const snap = JSON.parse(readFileSync(arg('--file', 'snapshot.local.json'), 'utf8'));
snap.stamp = stamp;
for (const p of snap.products) {
  for (const f of Object.values(p.finishes)) if (typeof f.market === 'number') f.market = Math.round(f.market * (1 + pct / 100) * 100) / 100;
}
const problems = validateSnapshot(snap);
if (problems.length) { console.error(problems.slice(0, 5)); process.exit(1); }
const res = await callWebapp(url, { secret, action: 'ingest', stamp, gzipBase64: gzipSync(Buffer.from(JSON.stringify(snap))).toString('base64') });
console.log(JSON.stringify(res));
process.exit(res.ok ? 0 : 1);
