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
