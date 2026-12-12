import { test } from 'node:test';
import assert from 'node:assert/strict';
import relay from '../../worker/relay.js';

const env = { RELAY_SECRET: 's'.repeat(64), WEBAPP_URL: 'https://script.google.com/macros/s/FAKE/exec' };

async function call(headers, body, method = 'POST') {
  const forwarded = [];
  const waits = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { forwarded.push({ url, body: JSON.parse(init.body) }); return new Response('{}'); };
  try {
    const res = await relay.fetch(new Request('https://relay.test/', { method, headers, body: method === 'POST' ? body : undefined }), env, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    return { status: res.status, forwarded };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test('authentic update: 200 at once, forwarded with the relay secret', async () => {
  const r = await call({ 'X-Telegram-Bot-Api-Secret-Token': env.RELAY_SECRET }, JSON.stringify({ update_id: 5 }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.forwarded, [{ url: env.WEBAPP_URL, body: { secret: env.RELAY_SECRET, action: 'telegram', update: { update_id: 5 } } }]);
});

test('missing or wrong secret header: 403, nothing forwarded', async () => {
  for (const headers of [{}, { 'X-Telegram-Bot-Api-Secret-Token': 'nope' }]) {
    const r = await call(headers, '{"update_id":1}');
    assert.equal(r.status, 403);
    assert.equal(r.forwarded.length, 0);
  }
});

test('bad JSON is 400 and GET is a harmless 200', async () => {
  assert.equal((await call({ 'X-Telegram-Bot-Api-Secret-Token': env.RELAY_SECRET }, 'nope')).status, 400);
  const g = await call({}, null, 'GET');
  assert.equal(g.status, 200);
  assert.equal(g.forwarded.length, 0);
});

// Spec 16: daily sync trigger.
import { dispatchSync, DISPATCH_URL } from '../../worker/relay.js';

const TOKEN = 'github_pat_' + 'x'.repeat(40);

function fakeGithub(statuses) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const s = statuses[Math.min(calls.length - 1, statuses.length - 1)];
    if (s === 'throw') throw new Error('network down');
    return new Response(s === 204 ? null : `{"message":"boom ${TOKEN}"}`, { status: s });
  };
  return { calls, fetchImpl };
}

test('dispatch: one POST to the dispatches URL with ref main, bearer token and headers; 204 means no second call', async () => {
  const g = fakeGithub([204]);
  const slept = [];
  const logs = [];
  const r = await dispatchSync({ GH_DISPATCH_TOKEN: TOKEN }, { cron: '23 20 * * *', fetchImpl: g.fetchImpl, sleep: async (ms) => slept.push(ms), log: (l) => logs.push(l) });
  assert.equal(r.ok, true);
  assert.equal(g.calls.length, 1);
  assert.equal(slept.length, 0);
  const { url, init } = g.calls[0];
  assert.equal(url, DISPATCH_URL);
  assert.equal(url, 'https://api.github.com/repos/dominiclau2002/riftbound-scanner/actions/workflows/sync.yml/dispatches');
  assert.equal(init.method, 'POST');
  assert.deepEqual(JSON.parse(init.body), { ref: 'main' });
  assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(init.headers.Accept, 'application/vnd.github+json');
  assert.equal(init.headers['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal(init.headers['User-Agent'], 'riftbound-relay');
  assert.ok(logs.every((l) => !l.includes(TOKEN)));
});

test('dispatch: 500 retries once after 60 s, then throws; the log has the status, not the token', async () => {
  const g = fakeGithub([500, 500]);
  const slept = [];
  const logs = [];
  await assert.rejects(
    dispatchSync({ GH_DISPATCH_TOKEN: TOKEN }, { cron: '23 21 * * *', fetchImpl: g.fetchImpl, sleep: async (ms) => slept.push(ms), log: (l) => logs.push(l) }),
    /status 500/,
  );
  assert.equal(g.calls.length, 2);
  assert.deepEqual(slept, [60_000]);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /failed, status 500/);
  assert.ok(!logs[0].includes(TOKEN), 'token redacted even when GitHub echoes it');
});

test('dispatch: a network error then 204 succeeds on the retry', async () => {
  const g = fakeGithub(['throw', 204]);
  const r = await dispatchSync({ GH_DISPATCH_TOKEN: TOKEN }, { fetchImpl: g.fetchImpl, sleep: async () => {}, log: () => {} });
  assert.equal(r.ok, true);
  assert.equal(g.calls.length, 2);
});

test('dispatch: no token set throws without calling GitHub', async () => {
  const g = fakeGithub([204]);
  await assert.rejects(dispatchSync({}, { fetchImpl: g.fetchImpl, sleep: async () => {}, log: () => {} }), /GH_DISPATCH_TOKEN/);
  assert.equal(g.calls.length, 0);
});

test('scheduled() dispatches through the global fetch', async () => {
  const realFetch = globalThis.fetch;
  const realLog = console.log;
  const g = fakeGithub([204]);
  globalThis.fetch = g.fetchImpl;
  console.log = () => {};
  try {
    await relay.scheduled({ cron: '23 20 * * *' }, { GH_DISPATCH_TOKEN: TOKEN }, { waitUntil() {} });
  } finally {
    globalThis.fetch = realFetch;
    console.log = realLog;
  }
  assert.equal(g.calls.length, 1);
  assert.equal(g.calls[0].url, DISPATCH_URL);
});
