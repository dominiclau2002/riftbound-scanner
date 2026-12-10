import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { callWebapp, WebappError } from '../webapp.js';
import { runSync, EXIT } from '../index.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/riven-seraphine.json', import.meta.url), 'utf8'));
const WEBAPP = 'https://script.google.com/macros/s/FAKE/exec';
const SECRET = 'super-secret-value-1234';
const UA = 'RiftboundScanner/1.0 (+https://github.com/dominiclau2002/riftbound-scanner)';
const ENV = { WEBAPP_URL: WEBAPP, INGEST_SECRET: SECRET, TCGCSV_USER_AGENT: UA };
const STAMP = '2026-12-09T20:06:35+0000';

const json = (obj, status = 200) => ({ status, text: async () => JSON.stringify(obj) });

// Fake world: TCGCSV with one group (Radiance), and a web app with a LAST_STAMP.
function world({ lastStamp = null, webappSecret = SECRET, tcgcsv = {}, ingestReply } = {}) {
  const calls = { tcgcsv: [], webapp: [] };
  const fetchImpl = async (url, init) => {
    if (url === WEBAPP) {
      const body = JSON.parse(init.body);
      calls.webapp.push(body);
      if (body.secret !== webappSecret) return json({ ok: false, error: 'unauthorized' });
      if (body.action === 'status') return json({ ok: true, lastStamp, schema: 1, codeVersion: 'test' });
      if (body.action === 'ingest') {
        if (ingestReply) return json(ingestReply);
        const snap = JSON.parse(gunzipSync(Buffer.from(body.gzipBase64, 'base64')).toString());
        calls.ingested = snap;
        if (snap.stamp === lastStamp) return json({ ok: true, duplicate: true, stamp: snap.stamp });
        lastStamp = snap.stamp;
        return json({ ok: true, stamp: snap.stamp, products: snap.products.length, historyRows: 2, alertsQueued: 0 });
      }
    }
    calls.tcgcsv.push(url);
    assert.equal(init.headers['User-Agent'], UA);
    const path = url.replace('https://tcgcsv.com', '');
    if (tcgcsv[path]) return tcgcsv[path]();
    if (path === '/last-updated.txt') return { status: 200, text: async () => `${STAMP}\n` };
    if (path === '/tcgplayer/89/groups') return json({ success: true, results: fixture.groups });
    if (path === '/tcgplayer/89/24819/products') return json({ success: true, results: fixture.products });
    if (path === '/tcgplayer/89/24819/prices') return json({ success: true, results: fixture.prices });
    return { status: 404, text: async () => '' };
  };
  return { calls, fetchImpl };
}

function run(w, { env = ENV, argv = [] } = {}) {
  const out = [];
  const err = [];
  const files = {};
  const summaryLines = [];
  const p = runSync({
    env: { ...env, GITHUB_STEP_SUMMARY: '/tmp/summary' },
    argv,
    fetchImpl: w.fetchImpl,
    sleep: async () => {},
    log: (m) => out.push(m),
    logError: (m) => err.push(m),
    writeFile: (f, data) => { files[f] = data; },
    appendFile: (f, data) => summaryLines.push(data),
    now: () => new Date('2026-12-09T20:23:40.120Z'),
  });
  return p.then((code) => ({ code, out: out.join('\n'), err: err.join('\n'), files, summary: summaryLines.join('') }));
}

test('fresh install: status, stamp, fetch everything, ingest, summary', async () => {
  const w = world();
  const r = await run(w);
  assert.equal(r.code, EXIT.OK);
  assert.deepEqual(w.calls.webapp.map((c) => c.action), ['status', 'ingest']);
  assert.equal(w.calls.tcgcsv.length, 4);
  assert.equal(w.calls.ingested.stamp, STAMP);
  assert.equal(w.calls.ingested.products.length, 2);
  assert.match(r.out, /ingested 2026-12-09T20:06:35\+0000: 2 products, 2 history rows, 0 alerts queued/);
  assert.match(r.out, /TCGCSV requests: 4/);
  assert.match(r.summary, /\| Products \| 2 \|/);
  assert.match(r.summary, /\| TCGCSV requests \| 4 \|/);
});

test('second run the same day: no new data, exactly 1 TCGCSV request', async () => {
  const w = world({ lastStamp: STAMP });
  const r = await run(w);
  assert.equal(r.code, EXIT.OK);
  assert.match(r.out, /no new data/);
  assert.deepEqual(w.calls.tcgcsv, ['https://tcgcsv.com/last-updated.txt']);
  assert.deepEqual(w.calls.webapp.map((c) => c.action), ['status']);
  assert.match(r.summary, /No new data/);
});

test('wrong secret: unauthorized, no TCGCSV requests at all', async () => {
  const w = world({ webappSecret: 'the-real-one' });
  const r = await run(w);
  assert.equal(r.code, EXIT.FAILED);
  assert.match(r.err, /status failed: unauthorized/);
  assert.equal(w.calls.tcgcsv.length, 0);
});

test('missing configuration exits 2 naming the variables', async () => {
  const r = await run(world(), { env: { TCGCSV_USER_AGENT: UA } });
  assert.equal(r.code, EXIT.CONFIG);
  assert.match(r.err, /missing WEBAPP_URL, INGEST_SECRET/);
  const r2 = await run(world(), { env: { ...ENV, TCGCSV_USER_AGENT: 'curl/8' } });
  assert.equal(r2.code, EXIT.CONFIG);
});

test('TCGCSV throttled exits 3 without retrying', async () => {
  const w = world({ tcgcsv: { '/tcgplayer/89/groups': () => ({ status: 429, text: async () => '' }) } });
  const r = await run(w);
  assert.equal(r.code, EXIT.THROTTLED);
  assert.equal(w.calls.tcgcsv.filter((u) => u.endsWith('/groups')).length, 1);
  assert.equal(w.calls.webapp.filter((c) => c.action === 'ingest').length, 0);
});

test('invalid snapshot is not sent', async () => {
  const bad = structuredClone(fixture.prices);
  bad[0].lowPrice = -5;
  const w = world({ tcgcsv: { '/tcgplayer/89/24819/prices': () => json({ success: true, results: bad }) } });
  const r = await run(w);
  assert.equal(r.code, EXIT.FAILED);
  assert.match(r.err, /snapshot is invalid/);
  assert.equal(w.calls.webapp.filter((c) => c.action === 'ingest').length, 0);
});

test('ingest answering invalid or busy exits 1', async () => {
  for (const reply of [{ ok: false, error: 'invalid', problems: ['x'] }, { ok: false, error: 'busy' }]) {
    const r = await run(world({ ingestReply: reply }));
    assert.equal(r.code, EXIT.FAILED);
    assert.match(r.err, new RegExp(`ingest failed: ${reply.error}`));
  }
});

test('dry run: no web app calls, writes snapshot.local.json, only needs the User-Agent', async () => {
  const w = world();
  const r = await run(w, { env: { TCGCSV_USER_AGENT: UA }, argv: ['--dry-run'] });
  assert.equal(r.code, EXIT.OK);
  assert.equal(w.calls.webapp.length, 0);
  const snap = JSON.parse(r.files['snapshot.local.json']);
  assert.equal(snap.stamp, STAMP);
  assert.equal(snap.products.length, 2);
});

test('the secret never appears in output', async () => {
  for (const w of [world(), world({ lastStamp: STAMP }), world({ webappSecret: 'x' }), world({ ingestReply: { ok: false, error: 'failed', message: 'boom' } })]) {
    const r = await run(w);
    for (const text of [r.out, r.err, r.summary]) {
      assert.ok(!text.includes(SECRET), 'secret leaked');
      assert.ok(!text.includes(WEBAPP), 'web app URL leaked');
    }
  }
});

// --- callWebapp

test('callWebapp retries once on 5xx and network errors, after 30 s', async () => {
  const waits = [];
  let n = 0;
  const fetchImpl = async () => { n += 1; if (n === 1) return { status: 503, text: async () => '' }; return json({ ok: true }); };
  assert.deepEqual(await callWebapp(WEBAPP, {}, { fetchImpl, sleep: async (ms) => waits.push(ms) }), { ok: true });
  assert.deepEqual(waits, [30000]);

  n = 0;
  const flaky = async () => { n += 1; if (n === 1) throw new TypeError('fetch failed'); return json({ ok: true }); };
  assert.deepEqual(await callWebapp(WEBAPP, {}, { fetchImpl: flaky, sleep: async () => {} }), { ok: true });

  n = 0;
  const down = async () => { n += 1; return { status: 500, text: async () => '' }; };
  await assert.rejects(callWebapp(WEBAPP, {}, { fetchImpl: down, sleep: async () => {} }), (e) => e instanceof WebappError && e.status === 500);
  assert.equal(n, 2);
});

test('callWebapp never retries answers, 4xx or HTML', async () => {
  let n = 0;
  const unauthorized = async () => { n += 1; return json({ ok: false, error: 'unauthorized' }); };
  assert.deepEqual(await callWebapp(WEBAPP, {}, { fetchImpl: unauthorized, sleep: async () => {} }), { ok: false, error: 'unauthorized' });
  assert.equal(n, 1);

  n = 0;
  const notFound = async () => { n += 1; return { status: 404, text: async () => '' }; };
  await assert.rejects(callWebapp(WEBAPP, {}, { fetchImpl: notFound, sleep: async () => {} }), /HTTP 404/);
  assert.equal(n, 1);

  const html = async () => ({ status: 200, text: async () => '<html><title>Error</title>Script function not found: doGet</html>' });
  await assert.rejects(callWebapp(WEBAPP, {}, { fetchImpl: html, sleep: async () => {} }), (e) => /Script function not found: doGet/.test(e.message) && !e.message.includes(WEBAPP));
});

test('callWebapp sends JSON, follows redirects and sets a timeout', async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = init; return json({ ok: true }); };
  await callWebapp(WEBAPP, { a: 1 }, { fetchImpl });
  assert.equal(seen.method, 'POST');
  assert.equal(seen.redirect, 'follow');
  assert.equal(seen.headers['Content-Type'], 'application/json');
  assert.equal(seen.body, '{"a":1}');
  assert.ok(seen.signal instanceof AbortSignal);
});
