import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient, TcgcsvError } from '../tcgcsv.js';

const UA = 'RiftboundScanner/1.0 (+https://github.com/dominiclau2002/riftbound-scanner)';
const ok = (results = []) => ({ status: 200, body: JSON.stringify({ success: true, errors: [], results }) });

// Fake fetch: replies from a list of responses (last one repeats), records every call.
function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, at: performance.now() });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (r instanceof Error) throw r;
    return { status: r.status, text: async () => r.body ?? '' };
  };
  return { impl, calls };
}

const instantSleep = () => {
  const waits = [];
  const fn = async (ms) => { waits.push(ms); };
  fn.waits = waits;
  return fn;
};

test('sends the User-Agent on every call, with the right Accept and URLs', async () => {
  const f = fakeFetch([{ status: 200, body: '2026-12-09T20:06:35+0000\n' }, ok([{ groupId: 1 }])]);
  const c = createClient({ userAgent: UA, fetchImpl: f.impl, sleep: instantSleep() });
  assert.equal(await c.getStamp(), '2026-12-09T20:06:35+0000');
  assert.deepEqual(await c.getGroups(89), [{ groupId: 1 }]);
  await c.getProducts(89, 24344);
  await c.getPrices(89, 24344);
  assert.equal(f.calls.length, 4);
  for (const call of f.calls) assert.equal(call.init.headers['User-Agent'], UA);
  assert.equal(f.calls[0].init.headers.Accept, 'text/plain');
  assert.equal(f.calls[1].init.headers.Accept, 'application/json');
  assert.deepEqual(f.calls.map((x) => x.url), [
    'https://tcgcsv.com/last-updated.txt',
    'https://tcgcsv.com/tcgplayer/89/groups',
    'https://tcgcsv.com/tcgplayer/89/24344/products',
    'https://tcgcsv.com/tcgplayer/89/24344/prices',
  ]);
  assert.equal(c.requestCount(), 4);
});

test('gaps between requests are at least minGapMs, even when called concurrently', async () => {
  const f = fakeFetch([ok()]);
  const c = createClient({ userAgent: UA, minGapMs: 120, fetchImpl: f.impl });
  await Promise.all([c.getGroups(89), c.getGroups(89), c.getGroups(89), c.getGroups(89)]);
  assert.equal(f.calls.length, 4);
  for (let i = 1; i < f.calls.length; i++) {
    const gap = f.calls[i].at - f.calls[i - 1].at;
    assert.ok(gap >= 119, `gap ${i} was ${gap.toFixed(1)} ms`);
  }
});

test('minGapMs never goes below 100', async () => {
  const sleep = instantSleep();
  const c = createClient({ userAgent: UA, minGapMs: 0, fetchImpl: fakeFetch([ok()]).impl, sleep });
  await c.getGroups(89);
  await c.getGroups(89);
  assert.equal(sleep.waits.length, 1);
  assert.ok(sleep.waits[0] > 90 && sleep.waits[0] <= 100, `waited ${sleep.waits[0]}`);
});

for (const status of [401, 403, 429]) {
  test(`${status} throws throttled with no second call`, async () => {
    const f = fakeFetch([{ status }, ok()]);
    const c = createClient({ userAgent: UA, fetchImpl: f.impl, sleep: instantSleep() });
    await assert.rejects(c.getGroups(89), (e) => e instanceof TcgcsvError && e.kind === 'throttled' && e.status === status);
    assert.equal(f.calls.length, 1);
  });
}

test('503 retries once after 5 s, then succeeds', async () => {
  const sleep = instantSleep();
  const f = fakeFetch([{ status: 503 }, ok([{ x: 1 }])]);
  const c = createClient({ userAgent: UA, fetchImpl: f.impl, sleep });
  assert.deepEqual(await c.getGroups(89), [{ x: 1 }]);
  assert.equal(f.calls.length, 2);
  assert.ok(sleep.waits.includes(5000));
});

test('503 twice fails with server after exactly 2 calls', async () => {
  const f = fakeFetch([{ status: 503 }]);
  const c = createClient({ userAgent: UA, fetchImpl: f.impl, sleep: instantSleep() });
  await assert.rejects(c.getGroups(89), (e) => e.kind === 'server' && e.status === 503);
  assert.equal(f.calls.length, 2);
});

test('network error is server and retries once', async () => {
  const f = fakeFetch([new TypeError('fetch failed')]);
  const c = createClient({ userAgent: UA, fetchImpl: f.impl, sleep: instantSleep() });
  await assert.rejects(c.getGroups(89), (e) => e.kind === 'server');
  assert.equal(f.calls.length, 2);
});

test('404 is client with no retry', async () => {
  const f = fakeFetch([{ status: 404 }]);
  const c = createClient({ userAgent: UA, fetchImpl: f.impl, sleep: instantSleep() });
  await assert.rejects(c.getGroups(89), (e) => e.kind === 'client' && e.status === 404 && e.url.endsWith('/89/groups'));
  assert.equal(f.calls.length, 1);
});

test('invalid JSON and success !== true are bad_payload', async () => {
  const f = fakeFetch([{ status: 200, body: '<html>' }, { status: 200, body: JSON.stringify({ success: false, results: [] }) }]);
  const c = createClient({ userAgent: UA, fetchImpl: f.impl, sleep: instantSleep() });
  await assert.rejects(c.getGroups(89), (e) => e.kind === 'bad_payload');
  await assert.rejects(c.getGroups(89), (e) => e.kind === 'bad_payload');
  assert.equal(f.calls.length, 2);
});

test('the 101st request throws budget without fetching', async () => {
  const f = fakeFetch([ok()]);
  const c = createClient({ userAgent: UA, fetchImpl: f.impl, sleep: instantSleep() });
  for (let i = 0; i < 100; i++) await c.getGroups(89);
  await assert.rejects(c.getGroups(89), (e) => e instanceof TcgcsvError && e.kind === 'budget');
  assert.equal(f.calls.length, 100);
  assert.equal(c.requestCount(), 100);
});

test('passes an abort signal for the timeout', async () => {
  const f = fakeFetch([ok()]);
  const c = createClient({ userAgent: UA, fetchImpl: f.impl, sleep: instantSleep() });
  await c.getGroups(89);
  assert.ok(f.calls[0].init.signal instanceof AbortSignal);
});

test('generic or empty User-Agents are rejected', () => {
  for (const ua of ['', '   ', undefined, 'Mozilla/5.0', 'node', 'undici', 'curl/8.0', 'python-requests/2.31', 'Python/3']) {
    assert.throws(() => createClient({ userAgent: ua }), /userAgent|User-Agent/, `accepted ${ua}`);
  }
  assert.doesNotThrow(() => createClient({ userAgent: UA }));
});
