import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import {
  loadGs, fakeProperties, fakeSpreadsheet, fakeScriptApp, fakeDrive, fakeLock, fakeCache, fakeHttp,
} from './harness.js';
import { buildSnapshot } from '../../sync/snapshot.js';

const FILES = ['Config.gs', 'Log.gs', 'Lock.gs', 'Setup.gs', 'Tick.gs', 'Views.gs', 'Ingest.gs', 'Search.gs',
  'Telegram.gs', 'Watchlist.gs', 'Commands.gs', 'Alerts.gs', 'Images.gs', 'Daily.gs'];
const SECRET = 'f'.repeat(64);
const TOKEN = '123:ABCtoken';
const CHAT = '-1001';
const fixture = JSON.parse(readFileSync(new URL('../../sync/test/fixtures/riven-seraphine.json', import.meta.url), 'utf8'));

function snapshot(stamp, edit) {
  const products = structuredClone(fixture.products);
  const prices = structuredClone(fixture.prices);
  products.push({ productId: 700001, name: 'Irelia, Blade Dancer', cleanName: 'Irelia Blade Dancer', groupId: 24819,
    extendedData: [{ name: 'Number', value: '195/221' }, { name: 'Rarity', value: 'Rare' }, { name: 'Card Type', value: 'Legend' }] });
  prices.push({ productId: 700001, subTypeName: 'Normal', marketPrice: 3.1 }, { productId: 700001, subTypeName: 'Foil', marketPrice: 10 });
  const snap = buildSnapshot({ stamp, fetchedAt: 'x', categoryId: 89, groups: fixture.groups,
    productsByGroup: { 24819: products }, pricesByGroup: { 24819: prices } });
  if (edit) edit(snap);
  return snap;
}
const price = (snap, id, finish, v) => { snap.products.find((p) => p.productId === id).finishes[finish].market = v; };

function env({ telegram, cardApi } = {}) {
  const p = fakeProperties({ INGEST_SECRET: SECRET, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: CHAT });
  const s = fakeSpreadsheet(['Sheet1']);
  const d = fakeDrive([]);
  const sent = [];
  const tgCalls = [];
  const state = { updates: [], replies: {} };
  const tgFn = telegram || ((method, payload) => {
    tgCalls.push({ method, payload });
    if (state.replies[method]?.length) return state.replies[method].shift();
    if (method === 'getUpdates') return { body: { ok: true, result: state.updates.filter((u) => u.update_id >= (payload.offset || 0)) } };
    if (method === 'sendMessage') { sent.push(payload); return { body: { ok: true, result: { message_id: sent.length } } }; }
    return { body: { ok: true, result: true } };
  });
  const http = fakeHttp({ telegram: tgFn, drive: d.Drive, cardApi });
  const ctx = loadGs(FILES, { ...p, ...s, ...fakeScriptApp(), ...d, ...fakeLock(), ...fakeCache(), ...http });
  ctx.install();
  tgCalls.length = 0;
  const ingest = (snap, extra = {}) => {
    const out = ctx.doPost({ postData: { contents: JSON.stringify({ secret: SECRET, action: 'ingest', stamp: snap.stamp,
      gzipBase64: gzipSync(Buffer.from(JSON.stringify(snap))).toString('base64'), ...extra }) } });
    return JSON.parse(out.text);
  };
  let nextId = 100;
  const msg = (text, chat = CHAT, from = { id: 7, first_name: 'Dom' }) => ({ update_id: nextId++, message: { message_id: nextId, chat: { id: Number(chat) }, from, text } });
  const press = (data, markup) => ({ update_id: nextId++, callback_query: { id: 'cq' + nextId, data, from: { id: 7, first_name: 'Dom' },
    message: { message_id: 55, chat: { id: Number(CHAT) }, reply_markup: markup } } });
  const tab = (n) => s.ss.getSheetByName(n);
  const rows = (n) => tab(n).rows.slice(1).filter((r) => r && r.some((v) => v !== '' && v !== undefined));
  const handle = (u) => ctx.Commands.handle(u);
  const flushAll = () => { let clock = Date.now(); ctx.Utilities.sleep = (ms) => { clock += ms; }; return ctx.Outbox.flush(10 ** 9, () => clock); };
  return { ctx, props: p.store, drive: d.Drive, sent, tgCalls, state, ingest, msg, press, tab, rows, handle, flushAll };
}

test('Telegram_split: 9,000 characters become 3 parts under 4,096', () => {
  const e = env();
  const text = Array.from({ length: 300 }, (_, i) => `line ${String(i).padStart(3, '0')} ` + 'x'.repeat(22)).join('\n');
  assert.ok(text.length >= 9000);
  const parts = e.ctx.Telegram_split(text);
  assert.equal(parts.length, 3);
  assert.ok(parts.every((p) => p.length <= 4000));
  assert.equal(parts.join('\n'), text);
  assert.deepEqual([...e.ctx.Telegram_split('x'.repeat(9000))].map((p) => p.length), [4000, 4000, 1000]);
  assert.equal(e.ctx.Telegram_escapeHtml('<b>&</b>'), '&lt;b&gt;&amp;&lt;/b&gt;');
});

test('tick: handles our chat, ignores and logs others, advances TG_OFFSET, sends the reply', () => {
  const e = env();
  e.ingest(snapshot('2026-12-09T20:00:00+0000'));
  e.state.updates.push(e.msg('/help@bilgewatermarket_bot'), e.msg('/help', '-999'));
  const r = e.ctx.tick();
  assert.equal(r.handled, 1);
  const reg = e.tgCalls.filter((c) => c.method === 'setMyCommands');
  assert.deepEqual(reg.map((c) => c.payload.scope.type), ['default', 'all_group_chats']);
  assert.ok(reg[0].payload.commands.some((c) => c.command === 'search'));
  assert.equal(e.props.BOT_COMMANDS_VERSION, '2');
  assert.equal(r.ignored, 1);
  assert.equal(e.props.TG_OFFSET, String(e.state.updates[1].update_id + 1));
  assert.equal(e.sent.length, 1);
  assert.match(e.sent[0].text, /Riftbound price bot/);
  assert.match(e.sent[0].text, /This bot was created by @donininic\. Please contact me if there are any errors or if you have any suggestions!/);
  assert.equal(e.sent[0].parse_mode, 'HTML');
  assert.ok(e.rows('log').some((row) => /ignored update \d+ from chat -999 \(\?\)/.test(row[3])));
  // Next tick asks from the new offset and gets nothing.
  e.ctx.tick();
  assert.equal(e.sent.length, 1);
  assert.equal(e.tgCalls.filter((c) => c.method === 'setMyCommands').length, 2, 'registered only once');
});

test('outbox: 30 messages go out over several flushes, 3.1 s apart, never more than 20 a minute', () => {
  const e = env();
  for (let i = 0; i < 30; i++) e.ctx.Outbox.enqueue(CHAT, `msg ${i}`);
  let clock = Date.now();
  const times = [];
  e.ctx.Utilities.sleep = (ms) => { clock += ms; };
  const real = e.ctx.tg;
  e.ctx.tg = (m, p) => { times.push(clock); return real(m, p); };
  let flushes = 0;
  while (e.sent.length < 30 && flushes < 20) { e.ctx.Outbox.flush(20000, () => clock); clock += 60000; flushes += 1; }
  assert.equal(e.sent.length, 30);
  assert.ok(flushes >= 5, `took ${flushes} flushes`);
  for (let i = 1; i < times.length; i++) if (times[i] - times[i - 1] < 60000) assert.ok(times[i] - times[i - 1] >= 3100);
  assert.deepEqual(e.sent.map((m) => m.text), Array.from({ length: 30 }, (_, i) => `msg ${i}`));
});

test('outbox: retryAfter 40 s delays the row, a later flush sends it', () => {
  const e = env();
  e.ctx.Outbox.enqueue(CHAT, 'hello');
  e.state.replies.sendMessage = [{ code: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 40 } } }];
  let clock = Date.now();
  e.ctx.Utilities.sleep = (ms) => { clock += ms; };
  assert.equal(e.ctx.Outbox.flush(20000, () => clock).stoppedFor, 'retryAfter');
  assert.equal(e.sent.length, 0);
  clock += 20000;
  assert.equal(e.ctx.Outbox.flush(20000, () => clock).sent, 0, 'still waiting');
  clock += 21000;
  assert.equal(e.ctx.Outbox.flush(20000, () => clock).sent, 1);
  assert.equal(e.sent[0].text, 'hello');
});

test('outbox: retryable errors retry 5 times, 403 blocks, migration updates the chat ID', () => {
  const e = env();
  e.ctx.Outbox.enqueue(CHAT, 'a');
  e.state.replies.sendMessage = Array.from({ length: 5 }, () => ({ code: 502, body: { ok: false, error_code: 502, description: 'Bad Gateway' } }));
  let clock = Date.now();
  e.ctx.Utilities.sleep = (ms) => { clock += ms; };
  for (let i = 0; i < 5; i++) { e.ctx.Outbox.flush(20000, () => clock); clock += 61000; }
  assert.equal(e.rows('outbox')[0][7], 'failed');
  assert.equal(e.rows('outbox')[0][6], '5');

  e.ctx.Outbox.enqueue(CHAT, 'b');
  e.state.replies.sendMessage = [{ code: 400, body: { ok: false, error_code: 400, description: 'group chat was upgraded', parameters: { migrate_to_chat_id: -100777 } } }];
  e.ctx.Outbox.flush(20000, () => clock);
  assert.equal(e.props.TELEGRAM_CHAT_ID, '-100777');
  assert.equal(e.sent.at(-1).chat_id, -100777);

  e.ctx.Outbox.enqueue(CHAT, 'c');
  e.state.replies.sendMessage = [{ code: 403, body: { ok: false, error_code: 403, description: 'Forbidden: bot was kicked' } }];
  assert.equal(e.ctx.Outbox.flush(20000, () => clock).stoppedFor, 'blocked');
  assert.equal(e.props.BOT_BLOCKED, '1');
  const before = e.tgCalls.length;
  assert.equal(e.ctx.Outbox.flush(20000, () => clock).stoppedFor, 'blocked');
  assert.equal(e.tgCalls.length, before, 'no send loop while blocked');
  assert.ok(e.rows('log').some((r) => /403/.test(r[3])));
  assert.ok(!JSON.stringify(e.rows('log')).includes(TOKEN));
});

test('no data yet', () => {
  const e = env();
  e.handle(e.msg('/search riven'));
  e.flushAll();
  assert.match(e.sent[0].text, /No price data yet/);
});

test('search, add buttons, already on list, forged id, remove, list, alert', () => {
  const e = env();
  e.ingest(snapshot('2026-12-09T20:00:00+0000'));
  const before = { snap: e.props.SNAPSHOT_FILE_ID, idx: e.props.INDEX_FILE_ID, latest: e.rows('latest').length, history: e.rows('history').length };

  e.handle(e.msg('/search irelia blade'));
  e.flushAll();
  const search = e.sent.at(-1);
  assert.match(search.text, /<b>Irelia, Blade Dancer<\/b> · <code>RAD · 195\/221<\/code> · Rare/);
  assert.match(search.text, /^<b>Search<\/b> · <b>irelia blade<\/b>\n-{30}\n1\. /);
  assert.match(search.text, /\n-{30}\nPrices from <a href="https:\/\/www\.tcgplayer\.com\/search\/riftbound-league-of-legends-trading-card-game\/product\?productLineName=riftbound-league-of-legends-trading-card-game&q=irelia">TCGplayer<\/a>\n<i>Group limit 20 messages\/min · \d+ sent in the last minute<\/i>$/);
  assert.match(search.text, /Normal \$3\.10 · Foil \$10\.00/);
  const buttons = search.reply_markup.inline_keyboard[0];
  assert.deepEqual(buttons.map((b) => [b.text, b.callback_data]), [['1 + Normal', 'a:700001:N'], ['1 + Foil', 'a:700001:F']]);
  for (const row of search.reply_markup.inline_keyboard) for (const b of row) assert.ok(Buffer.byteLength(b.callback_data) <= 64);

  e.handle(e.press('a:700001:F', search.reply_markup));
  const answers = () => e.tgCalls.filter((c) => c.method === 'answerCallbackQuery').map((c) => c.payload.text);
  assert.deepEqual(answers(), ['Added']);
  const edit = e.tgCalls.find((c) => c.method === 'editMessageReplyMarkup');
  assert.deepEqual(edit.payload.reply_markup.inline_keyboard[0].map((b) => b.text), ['1 + Normal', '1 ✓ Foil']);
  assert.equal(e.rows('watchlist').length, 1);
  assert.deepEqual(e.rows('watchlist')[0].slice(0, 2).concat(e.rows('watchlist')[0].slice(4)), [700001, 'Foil', 10, 10, 'active', '-1001']);
  assert.match(e.rows('watchlist')[0][2], /Dom \(7\)/);

  e.handle(e.press('a:700001:F'));
  assert.equal(answers().at(-1), 'Already on the list');
  e.handle(e.press('a:999999:F'));
  assert.equal(answers().at(-1), 'Not in the current data');
  e.handle(e.press('a:724654:N'));
  assert.equal(answers().at(-1), 'Not in the current data', 'Riven Signature has no Normal price');
  e.handle(e.press('x:1:F'));
  assert.equal(answers().at(-1), 'Unknown button');
  assert.equal(e.rows('watchlist').length, 1);

  e.handle(e.msg('/add RAD 173*'));
  e.flushAll();
  const add = e.sent.at(-1);
  assert.match(add.text, /Riven, The Exile \(Signature\)/);
  assert.match(add.text, /<code>RAD · 173\*\/167<\/code>/);
  e.handle(e.press(add.reply_markup.inline_keyboard[0][0].callback_data, add.reply_markup));
  assert.equal(answers().at(-1), 'Added');
  assert.equal(e.rows('watchlist').length, 2);

  e.handle(e.msg('/remove'));
  e.flushAll();
  const rem = e.sent.at(-1);
  assert.equal(rem.reply_markup.inline_keyboard.length, 2);
  assert.equal(rem.reply_markup.inline_keyboard[0][0].text, '1 − Foil');
  e.handle(e.press(rem.reply_markup.inline_keyboard[0][0].callback_data, rem.reply_markup));
  assert.equal(answers().at(-1), 'Removed');
  assert.equal(e.rows('watchlist').length, 1);
  assert.equal(e.tgCalls.filter((c) => c.method === 'editMessageReplyMarkup').at(-1).payload.reply_markup.inline_keyboard.length, 1);

  e.handle(e.msg('/list'));
  e.flushAll();
  assert.match(e.sent.at(-1).text, /Riven, The Exile \(Signature\).*Foil\n    ➖ \$997\.51 \(0\.0% since added at \$997\.51\)/s);

  e.handle(e.msg('/alert 12'));
  e.handle(e.msg('/alert 0'));
  e.handle(e.msg('/alert abc'));
  e.handle(e.msg('/alert'));
  e.handle(e.msg('/nope'));
  e.handle(e.msg('/search'));
  e.flushAll();
  assert.equal(e.ctx.Config.alertPct(CHAT), 12);
  const last = e.sent.slice(-6).map((m) => m.text);
  assert.match(last[0], /set to 12%/);
  assert.match(last[1], /from 1 to 100/);
  assert.match(last[2], /from 1 to 100/);
  assert.match(last[3], /threshold is 12%/);
  assert.match(last[4], /Unknown command \/nope/);
  assert.match(last[5], /Usage: \/search/);

  e.handle(e.msg('/price riven'));
  e.flushAll();
  assert.doesNotMatch(JSON.stringify(e.sent.at(-1).reply_markup || null), /inline_keyboard/);

  assert.deepEqual({ snap: e.props.SNAPSHOT_FILE_ID, idx: e.props.INDEX_FILE_ID, latest: e.rows('latest').length, history: e.rows('history').length }, before);
  assert.ok(e.sent.every((m) => m.text.length < 4096));
});

test('alerts: 6% gives a line, 4% none; lastAlertPrice moves; missing once; back; duplicate stamp', () => {
  const e = env();
  e.ingest(snapshot('2026-12-08T20:00:00+0000'));
  e.ctx.Watchlist.add(e.ctx.BotData.index().byId[700001], 'Foil', 'test', CHAT);
  e.ctx.Watchlist.add(e.ctx.BotData.index().byId[724654], 'Foil', 'test', CHAT);
  e.ctx.Watchlist.add(e.ctx.BotData.index().byId[700001], 'Normal', 'test', CHAT);
  const alerts = () => e.rows('outbox').filter((r) => /price alerts/.test(r[3])).map((r) => r[3]);

  // Irelia Foil +6%, Riven Foil +4%, Irelia Normal −20%.
  let r = e.ingest(snapshot('2026-12-09T20:00:00+0000', (s) => { price(s, 700001, 'Foil', 10.6); price(s, 724654, 'Foil', 997.51 * 1.04); price(s, 700001, 'Normal', 2.48); }));
  assert.equal(r.alertsQueued, 1);
  let text = alerts()[0];
  assert.match(text, /<b>Riftbound price alerts<\/b> · 10 Dec 2026/);
  assert.match(text, /<b>Riftbound price alerts<\/b> · 10 Dec 2026\n-{30}\n📉 <b>Irelia, Blade Dancer<\/b> · <code>RAD · 195\/221<\/code> · Normal\n   \$3\.10 → \$2\.48 \(−20\.0%\)\n-{30}\n📈 <b>Irelia, Blade Dancer<\/b> · <code>RAD · 195\/221<\/code> · Foil\n   \$10\.00 → \$10\.60 \(\+6\.0%\)/);
  assert.doesNotMatch(text, /Riven/);
  const wl = e.ctx.Watchlist.read();
  assert.equal(wl.find((w) => w.productId === 700001 && w.finish === 'Foil').lastAlertPrice, 10.6);
  assert.equal(wl.find((w) => w.productId === 724654).lastAlertPrice, 997.51, 'no alert, unchanged');

  // Same prices next day: no line. Duplicate stamp: nothing at all.
  assert.equal(e.ingest(snapshot('2026-12-10T20:00:00+0000', (s) => { price(s, 700001, 'Foil', 10.6); price(s, 724654, 'Foil', 997.51 * 1.04); price(s, 700001, 'Normal', 2.48); })).alertsQueued, 0);
  assert.equal(e.ingest(snapshot('2026-12-10T20:00:00+0000')).duplicate, true);
  assert.equal(alerts().length, 1);

  // Riven removed: listed once, status missing; not again next day; back the day after.
  const noRiven = (st) => snapshot(st, (s) => { s.products = s.products.filter((p) => p.productId !== 724654); price(s, 700001, 'Foil', 10.6); price(s, 700001, 'Normal', 2.48); });
  assert.equal(e.ingest(noRiven('2026-12-11T20:00:00+0000')).alertsQueued, 1);
  assert.match(alerts().at(-1), /Not in today's data: Riven, The Exile \(Signature\) · Foil/);
  assert.equal(e.ctx.Watchlist.read().find((w) => w.productId === 724654).status, 'missing');
  assert.equal(e.ingest(noRiven('2026-12-12T20:00:00+0000')).alertsQueued, 0);
  e.handle(e.msg('/list'));
  e.flushAll();
  assert.match(e.sent.findLast((m) => /<b>Watchlist \(\d+\)<\/b>\n-{30}\n/.test(m.text)).text, /not in current data/);
  const back = e.ingest(snapshot('2026-12-13T20:00:00+0000', (s) => { price(s, 700001, 'Foil', 10.6); price(s, 700001, 'Normal', 2.48); price(s, 724654, 'Foil', 1037.41); }));
  assert.equal(back.alertsQueued, 1);
  assert.match(alerts().at(-1), /Back in the data: Riven, The Exile \(Signature\) · Foil/);
  assert.equal(e.ctx.Watchlist.read().find((w) => w.productId === 724654).status, 'active');
});

test('an exception inside alerts still completes the ingest', () => {
  const e = env();
  e.ingest(snapshot('2026-12-08T20:00:00+0000'));
  e.ctx.Watchlist.add(e.ctx.BotData.index().byId[700001], 'Foil', 'test', CHAT);
  const r = e.ingest(snapshot('2026-12-09T20:00:00+0000', (s) => price(s, 700001, 'Foil', 20)), { _testFailAlerts: true });
  assert.equal(r.ok, true);
  assert.equal(r.alertsQueued, 0);
  assert.equal(e.props.LAST_STAMP, '2026-12-09T20:00:00+0000');
  assert.ok(e.rows('log').some((row) => /alerts failed, ingest continues/.test(row[3])));
});

test('index cache: chunks under 100 KB keyed by stamp, Drive read only once', () => {
  const e = env();
  e.ingest(snapshot('2026-12-09T20:00:00+0000'));
  e.ctx.BotData.memo_ = null;
  e.ctx.BotData.index();
  e.ctx.BotData.memo_ = null;
  e.ctx.BotData.index();
  const reads = e.ctx.UrlFetchApp.calls.filter((c) => /alt=media/.test(c.url)).length;
  assert.equal(reads, 1);
});

// --- spec 12: relay

const RELAY = 'r'.repeat(64);
function relayEnv() {
  const e = env();
  e.props.RELAY_SECRET = RELAY;
  e.ingest(snapshot('2026-12-09T20:00:00+0000'));
  const post = (body) => JSON.parse(e.ctx.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  return { ...e, post };
}

test('relay: telegram action replies at once, auth is separate from ingest, duplicates handled once', () => {
  const e = relayEnv();
  const u = e.msg('/help');
  assert.deepEqual(e.post({ secret: RELAY, action: 'telegram', update: u }), { ok: true, handled: 'handled' });
  assert.equal(e.sent.length, 1, 'sent immediately, no outbox flush needed');
  assert.match(e.sent[0].text, /Riftbound price bot/);
  assert.equal(e.rows('outbox').length, 0);
  assert.deepEqual(e.post({ secret: RELAY, action: 'telegram', update: u }), { ok: true, handled: 'duplicate' });
  assert.equal(e.sent.length, 1);
  assert.equal(e.post({ secret: SECRET, action: 'telegram', update: e.msg('/help') }).error, 'unauthorized', 'ingest secret cannot drive the bot');
  assert.equal(e.post({ secret: RELAY, action: 'ingest', stamp: 'x', gzipBase64: 'x' }).error, 'unauthorized', 'relay secret cannot ingest');
  assert.equal(e.post({ secret: RELAY, action: 'telegram', update: e.msg('/help', '-999') }).handled, 'ignored');
});

test('relay: tick registers the webhook once and stops polling; removing the URL goes back', () => {
  const e = relayEnv();
  e.props.TELEGRAM_WEBHOOK_URL = 'https://relay.example.workers.dev/';
  e.ctx.tick();
  e.ctx.tick();
  const calls = (m) => e.tgCalls.filter((c) => c.method === m);
  assert.equal(calls('setWebhook').length, 1);
  assert.deepEqual({ ...calls('setWebhook')[0].payload }, { url: 'https://relay.example.workers.dev/', secret_token: RELAY, allowed_updates: ['message', 'callback_query'] });
  assert.equal(calls('getUpdates').length, 0);
  delete e.props.TELEGRAM_WEBHOOK_URL;
  e.ctx.tick();
  assert.equal(calls('deleteWebhook').length, 1);
  assert.equal(calls('getUpdates').length, 1);
});

test('relay: secrets survive resetAll and RELAY_SECRET is redacted', () => {
  const e = relayEnv();
  e.props.TELEGRAM_WEBHOOK_URL = 'https://relay.example.workers.dev/';
  e.ctx.resetAll();
  assert.equal(e.props.RELAY_SECRET, RELAY);
  assert.equal(e.props.TELEGRAM_WEBHOOK_URL, 'https://relay.example.workers.dev/');
  assert.equal(e.ctx.Log.redact('x ' + RELAY), 'x [redacted]');
});

test('immediate reply falls back to the outbox on 429 and keeps the wait', () => {
  const e = relayEnv();
  e.state.replies.sendMessage = [{ code: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 30 } } }];
  e.post({ secret: RELAY, action: 'telegram', update: e.msg('/help') });
  const q = e.rows('outbox');
  assert.equal(q.length, 1);
  assert.equal(q[0][7], 'queued');
  assert.ok(new Date(q[0][5]).getTime() > Date.now() + 25000);
});

// --- spec 13: images

const API = {
  'blade dancer': [{ set: 'RAD', number: '195', image_path: 'rad/blade-dancer-195.webp' }],
  'riven the exile': null,
  'the exile': [{ set: 'RAD', number: '149', image_path: 'rad/the-exile-rad-149.webp' }, { set: 'RAD', number: '173', image_path: 'rad/the-exile-rad-173.webp' }],
  'starry eyed songstress': [{ set: 'RAD', number: '151', image_path: 'rad/s-151.webp' }, { set: 'RAD', number: '174*', image_path: 'rad/s-174*.webp' }],
};

function imgEnv(api = API) {
  const calls = [];
  const e = env({ cardApi: (name) => { calls.push(name); return typeof api === 'function' ? api(name) : (api[name] ?? null); } });
  e.ctx.Config.IMAGES_ENABLED = true;
  e.ingest(snapshot('2026-12-09T20:00:00+0000'));
  e.state.replies.sendPhoto = [];
  return { ...e, apiCalls: calls };
}

test('Images pure helpers: names, exact match, URL', () => {
  const e = imgEnv();
  const { Images_lookupNames, Images_pick, Images_url } = e.ctx;
  assert.deepEqual([...Images_lookupNames({ base: 'riven the exile', arch: 'the exile', type: ['legend'] })], ['the exile', 'riven the exile']);
  assert.deepEqual([...Images_lookupNames({ base: 'ahri alluring', arch: 'alluring', type: ['unit'] })], ['ahri alluring', 'alluring']);
  const rows = [{ set: 'OGN', number: '030', image_path: 'a' }, { set: 'OGN', number: '030a', image_path: 'b' },
    { set: 'RAD', number: 'SP4', image_path: 'c' }, { set: 'OGN', number: '301', image_path: 'd' }, { set: 'OGN', number: '301*', image_path: 'e' }];
  const card = (set, num, sfx = '', pre = null) => ({ set, num, sfx, pre });
  assert.equal(Images_pick(card('OGN', 30), rows).image_path, 'a');
  assert.equal(Images_pick(card('OGN', 30, 'a'), rows).image_path, 'b');
  assert.equal(Images_pick(card('RAD', 4, '', 'SP'), rows).image_path, 'c');
  assert.equal(Images_pick(card('OGN', 301, '*'), rows).image_path, 'e');
  assert.equal(Images_pick(card('OGN', 301), rows).image_path, 'd');
  assert.equal(Images_pick(card('RAD', 173, '*'), [{ set: 'RAD', number: '173', image_path: 'x' }]), null, 'signature never gets the overnumbered image');
  assert.equal(Images_pick(card('SFD', 30), rows), null, 'other set');
  assert.equal(Images_url('ogn/loose-cannon-301*.webp'), 'https://images.ninetailedfox.gg/images/ogn/loose-cannon-301*.webp');
  assert.equal(Images_url('a b/c.webp'), 'https://images.ninetailedfox.gg/images/a%20b/c.webp');
});

test('/price sends the top match as a photo, then the text; file_id reused, one API call per name', () => {
  const e = imgEnv();
  e.state.replies.sendPhoto = [{ body: { ok: true, result: { photo: [{ file_id: 'small' }, { file_id: 'BIG' }] } } }];
  e.handle(e.msg('/price irelia blade dancer'));
  const photos = () => e.tgCalls.filter((c) => c.method === 'sendPhoto');
  assert.equal(photos().length, 1);
  assert.equal(photos()[0].payload.photo, 'https://images.ninetailedfox.gg/images/rad/blade-dancer-195.webp');
  assert.match(photos()[0].payload.caption, /<b>Irelia, Blade Dancer<\/b>/);
  assert.match(e.sent.at(-1).text, /Prices/);
  e.handle(e.msg('/price irelia blade dancer'));
  assert.equal(photos()[1].payload.photo, 'BIG', 'second send uses the file_id');
  assert.deepEqual(e.apiCalls, ['blade dancer'], 'Legend looked up by archetype, once');
  const map = JSON.parse(e.drive.files.find((f) => f.id === e.props.IMAGES_FILE_ID).content);
  assert.equal(map.fid['https://images.ninetailedfox.gg/images/rad/blade-dancer-195.webp'], 'BIG');
});

test('image button: sends the image or says there is none; signature gets none, not the overnumbered art', () => {
  const e = imgEnv();
  const answers = () => e.tgCalls.filter((c) => c.method === 'answerCallbackQuery').map((c) => c.payload.text);
  e.handle(e.press('i:724654'));            // Riven, The Exile (Signature) 173*
  assert.equal(answers().at(-1), 'No image for this card');
  e.handle(e.press('i:724655'));            // Seraphine (Signature) 174* is listed with *
  assert.equal(answers().at(-1), 'Image sent');
  assert.match(e.tgCalls.filter((c) => c.method === 'sendPhoto').at(-1).payload.photo, /s-174\*\.webp$/);
  e.handle(e.press('i:724654'));
  assert.equal(e.apiCalls.filter((n) => n === 'the exile').length, 1, '"none" is remembered');
  e.handle(e.press('i:999'));
  assert.equal(answers().at(-1), 'Not in the current data');
});

test('API down: no photo, the text reply still goes out, nothing recorded', () => {
  const e = imgEnv(() => 'down');
  e.handle(e.msg('/price irelia blade dancer'));
  assert.equal(e.tgCalls.filter((c) => c.method === 'sendPhoto').length, 0);
  assert.match(e.sent.at(-1).text, /Prices/);
  assert.equal(e.props.IMAGES_FILE_ID, undefined);
});

test('ingest writes the chart image table for mapped cards', () => {
  const e = imgEnv();
  e.ctx.buildChartTab();
  e.handle(e.press('i:700001'));
  e.ingest(snapshot('2026-12-10T20:00:00+0000'));
  const chart = e.tab('chart');
  assert.deepEqual(chart.rows[0].slice(26, 28), [700001, 'https://images.ninetailedfox.gg/images/rad/blade-dancer-195.webp']);
  assert.match(chart.formulas.K3, /IMAGE\(VLOOKUP\(VALUE\(LEFT\(\$B\$2/);
});

// --- spec 14: multi-chat allowlist

const DM = '555';      // a private chat
const OTHER = '-1009'; // a second group

test('allowlist: other chats ignored with their ID logged; added chats answer', () => {
  const e = env();
  e.ingest(snapshot('2026-12-09T20:00:00+0000'));
  const dm = (text) => ({ update_id: 9000 + e.sent.length + Math.floor(Math.random() * 1e6), message: { message_id: 1, chat: { id: Number(DM), type: 'private', first_name: 'Dom' }, from: { id: 7 }, text } });
  assert.equal(e.ctx.Tick.handleUpdate(dm('/help')), 'ignored');
  assert.ok(e.rows('log').some((r) => /ignored update \d+ from chat 555 \(private, "Dom"\)/.test(r[3])));
  assert.equal(e.sent.length, 0);
  e.props.TELEGRAM_CHAT_IDS = `${DM}, ${OTHER}`;
  e.props.TG_OFFSET = '0';
  assert.equal(e.ctx.Tick.handleUpdate(dm('/help')), 'handled');
  assert.match(e.sent.at(-1).text, /Chat limit about 1 message\/sec<\/i>$/);
  assert.equal(String(e.sent.at(-1).chat_id), DM);
  assert.equal(e.ctx.Log.redact(`x ${OTHER} ${DM}`), 'x [redacted] [redacted]');
});

test('per-chat watchlists, thresholds and alerts', () => {
  const e = env();
  e.props.TELEGRAM_CHAT_IDS = `${DM},${OTHER}`;
  e.ingest(snapshot('2026-12-08T20:00:00+0000'));
  const idx = () => e.ctx.BotData.index();
  // A row from before spec 14 (no chatId) belongs to the home group.
  e.ctx.Watchlist.add(idx().byId[700001], 'Foil', 'old', CHAT);
  const sh = e.tab('watchlist');
  sh.rows[1][7] = '';
  e.ctx.Watchlist.add(idx().byId[724654], 'Foil', 'dm', DM);
  e.ctx.Watchlist.add(idx().byId[700001], 'Foil', 'other', OTHER);
  assert.deepEqual(e.ctx.Watchlist.forChat(CHAT).map((w) => w.addedBy), ['old']);
  assert.deepEqual(e.ctx.Watchlist.forChat(DM).map((w) => w.addedBy), ['dm']);
  assert.equal(e.ctx.Watchlist.add(idx().byId[700001], 'Foil', 'x', OTHER), 'exists');
  assert.equal(e.ctx.Watchlist.remove(724654, 'Foil', CHAT), false, 'cannot remove another chat\'s row');

  // /list in the DM shows only its own card.
  e.handle({ update_id: 1, message: { message_id: 1, chat: { id: Number(DM), type: 'private' }, from: { id: 7 }, text: '/list' } });
  const list = e.sent.at(-1).text;
  assert.match(list, /Watchlist \(1\)/);
  assert.match(list, /Riven/);
  assert.doesNotMatch(list, /Irelia/);

  // Thresholds per chat.
  e.handle({ update_id: 2, message: { message_id: 2, chat: { id: Number(OTHER) }, from: { id: 7 }, text: '/alert 10' } });
  assert.equal(e.ctx.Config.alertPct(OTHER), 10);
  assert.equal(e.ctx.Config.alertPct(CHAT), 5);

  // Irelia Foil +6%: home (5%) gets an alert, OTHER (10%) does not; Riven +20%: DM gets one.
  const r = e.ingest(snapshot('2026-12-09T20:00:00+0000', (s) => { price(s, 700001, 'Foil', 10.6); price(s, 724654, 'Foil', 1197.01); }));
  assert.equal(r.alertsQueued, 2);
  const queued = e.rows('outbox').filter((x) => /price alerts/.test(x[3])).map((x) => [x[2], /Irelia/.test(x[3]), /Riven/.test(x[3])]);
  assert.deepEqual(queued.sort(), [[CHAT, true, false], [DM, false, true]].sort());
  assert.deepEqual(e.ctx.Watchlist.read().map((w) => w.chatId).sort(), [CHAT, DM, OTHER].sort(), 'old row now carries the home chat');
});

test('supergroup migration moves the ID in the allowlist and the watchlist', () => {
  const e = env();
  e.props.TELEGRAM_CHAT_IDS = `${DM},${OTHER}`;
  e.ingest(snapshot('2026-12-08T20:00:00+0000'));
  e.ctx.Watchlist.add(e.ctx.BotData.index().byId[700001], 'Foil', 'other', OTHER);
  e.ctx.Outbox.enqueue(OTHER, 'hi');
  e.state.replies.sendMessage = [{ code: 400, body: { ok: false, error_code: 400, description: 'upgraded', parameters: { migrate_to_chat_id: -100777 } } }];
  e.flushAll();
  assert.equal(e.props.TELEGRAM_CHAT_IDS, `${DM},-100777`);
  assert.equal(e.props.TELEGRAM_CHAT_ID, CHAT);
  assert.equal(e.ctx.Watchlist.read()[0].chatId, '-100777');
});

test('image API errors other than 404 are logged and not remembered', () => {
  let mode = 403;
  const calls = [];
  const e = env({ cardApi: (name) => { calls.push(name); return mode === 403 ? 'http403' : API[name] ?? null; } });
  e.ctx.Config.IMAGES_ENABLED = true;
  e.ingest(snapshot('2026-12-09T20:00:00+0000'));
  // fakeHttp: 'http403' -> send a 403 page
  e.handle(e.msg('/price irelia blade dancer'));
  assert.equal(e.tgCalls.filter((c) => c.method === 'sendPhoto').length, 0);
  assert.ok(e.rows('log').some((r) => /API answered HTTP 403 for "blade dancer"/.test(r[3])));
  mode = 200;
  e.handle(e.msg('/price irelia blade dancer'));
  assert.equal(calls.length, 1, 'paused after the 403: no second request');
  assert.equal(e.tgCalls.filter((c) => c.method === 'sendPhoto').length, 0);
  e.ctx.CacheService.getScriptCache().store['img:pause'] && delete e.ctx.CacheService.getScriptCache().store['img:pause'];
  e.handle(e.msg('/price irelia blade dancer'));
  assert.equal(e.tgCalls.filter((c) => c.method === 'sendPhoto').length, 1, 'after the pause: retried, not remembered as "none"');
});

test('images switched off: no button, no photo, no API request, chart without image box', () => {
  const calls = [];
  const e = env({ cardApi: (n) => { calls.push(n); return API[n] ?? null; } });
  assert.equal(e.ctx.Config.IMAGES_ENABLED, false);
  e.ingest(snapshot('2026-12-09T20:00:00+0000'));
  e.handle(e.msg('/search irelia blade'));
  assert.ok(!JSON.stringify(e.sent.at(-1).reply_markup).includes('🖼'));
  e.handle(e.msg('/price irelia blade dancer'));
  e.handle(e.press('i:700001'));
  assert.equal(e.tgCalls.filter((c) => c.method === 'sendPhoto').length, 0);
  assert.equal(e.tgCalls.filter((c) => c.method === 'answerCallbackQuery').at(-1).payload.text, 'Card images are turned off');
  assert.deepEqual(calls, []);
  assert.equal(e.tab('chart').formulas.K3, undefined);
});

test('price source line: once, above the limit line, only when prices are shown', () => {
  const e = env();
  e.ingest(snapshot('2026-12-09T20:00:00+0000'));
  const src = (t) => (t.match(/Prices from <a href="([^"]+)">TCGplayer<\/a>/g) || []).length;
  e.handle(e.msg('/price riven exile sig'));
  const priceText = e.sent.at(-1).text;
  assert.equal(src(priceText), 1);
  assert.match(priceText, /&q=riven">TCGplayer<\/a>\n<i>Group limit/);
  e.handle(e.msg('/search brawl'));
  assert.doesNotMatch(e.sent.at(-1).text, /Prices from/, 'no results, no source');
  e.handle(e.msg('/help'));
  assert.doesNotMatch(e.sent.at(-1).text, /Prices from/);
  e.ctx.Watchlist.add(e.ctx.BotData.index().byId[700001], 'Foil', 't', CHAT);
  e.handle(e.msg('/list'));
  assert.match(e.sent.at(-1).text, /productLineName=riftbound-league-of-legends-trading-card-game">TCGplayer<\/a>\n<i>Group limit/);
  e.handle(e.msg('/remove'));
  assert.doesNotMatch(e.sent.at(-1).text, /Prices from/);
  const r = e.ingest(snapshot('2026-12-10T20:00:00+0000', (s) => price(s, 700001, 'Foil', 20)));
  assert.equal(r.alertsQueued, 1);
  assert.match(e.rows('outbox').findLast((row) => /price alerts/.test(row[3]))[3], /Threshold 5%\. \/list for all watched cards\.\nPrices from <a href="[^"]+">TCGplayer<\/a>$/);
});

test('spec 15: index carries the previous day prices; day one has none', () => {
  const e = env();
  e.ingest(snapshot('2026-12-08T20:00:00+0000'));
  let idx = e.ctx.BotData.index();
  assert.equal(idx.prevStamp, null);
  assert.deepEqual({ ...idx.byId[700001].pp }, {});
  e.ingest(snapshot('2026-12-09T20:00:00+0000', (s) => { price(s, 700001, 'Foil', 12); }));
  idx = e.ctx.BotData.index();
  assert.equal(idx.stamp, '2026-12-09T20:00:00+0000');
  assert.equal(idx.prevStamp, '2026-12-08T20:00:00+0000');
  assert.deepEqual({ ...idx.byId[700001].pp }, { Normal: 3.1, Foil: 10 });
  assert.deepEqual({ ...idx.byId[700001].px }, { Normal: 3.1, Foil: 12 });
});

test('spec 15: a retry after a failed ingest keeps the real previous day', () => {
  const e = env();
  e.ingest(snapshot('2026-12-08T20:00:00+0000'));
  const day2 = snapshot('2026-12-09T20:00:00+0000', (s) => { price(s, 700001, 'Foil', 12); });
  assert.equal(e.ingest(day2, { _testFailAfter: 'drive' }).ok, false);
  // The failed attempt left a day-2 index behind. Drop caches so the retry reads that file.
  e.ctx.BotData.memo_ = null;
  e.ctx.CacheService.getScriptCache().put('idx:2026-12-08T20:00:00+0000:n', '0');
  assert.equal(e.ingest(day2).ok, true);
  const idx = e.ctx.BotData.index();
  assert.equal(idx.prevStamp, '2026-12-08T20:00:00+0000');
  assert.deepEqual({ ...idx.byId[700001].pp }, { Normal: 3.1, Foil: 10 });
});

test('spec 15: Daily_rank orders by change, highest first; new and missing rows last', () => {
  const e = env();
  const card = (id, name, px, pp) => ({ id, name, disp: 'X · ' + id, rarity: 'Rare', px, pp });
  const index = { byId: {
    1: card(1, 'Ahri', { Normal: 1 }, { Normal: 1 }),
    2: card(2, 'Braum', { Foil: 4.59 }, { Foil: 4.12 }),
    3: card(3, 'Caitlyn', { Normal: 2.7 }, { Normal: 3.1 }),
    4: card(4, 'Darius', { Normal: 5 }, {}),
    5: card(5, 'Ezreal', { Normal: 5 }, { Normal: 5 }),
  } };
  const row = (productId, finish, status = 'active') => ({ productId, finish, status, lastAlertPrice: 4 });
  const r = e.ctx.Daily_rank([row(3, 'Normal'), row(1, 'Normal'), row(4, 'Normal'), row(2, 'Foil'), row(5, 'Normal', 'missing'), row(9, 'Foil')], index);
  assert.deepEqual([...r.moves.map((m) => m.name)], ['Braum', 'Ahri', 'Caitlyn']);
  assert.deepEqual([...r.fresh.map((m) => m.name)], ['Darius']);
  assert.deepEqual([...r.gone.map((m) => m.name)], ['Ezreal', 'Product 9']);
  const text = e.ctx.Daily_format(r, '10 Dec 2026', '9 Dec 2026');
  assert.match(text, /^<b>Daily change<\/b> · 10 Dec 2026 vs 9 Dec 2026\n-{30}\n1\. 📈 <b>Braum<\/b>.* · Foil\n    \$4\.12 → \$4\.59 \(\+11\.4%\)\n-{30}\n2\. ➖ <b>Ahri<\/b>.*\n    \$1\.00 → \$1\.00 \(0\.0%\)\n-{30}\n3\. 📉 <b>Caitlyn<\/b>.*\n    \$3\.10 → \$2\.70 \(−12\.9%\)/);
  assert.match(text, /\n-{30}\nNew today: Darius · Normal \$5\.00\nNot in current data: Ezreal · Normal; Product 9 · Foil$/);
  assert.match(e.ctx.Daily_format(e.ctx.Daily_rank([row(4, 'Normal')], index), '10 Dec 2026', null), /No previous day yet/);
});

test('spec 15: AlertsView shows trigger prices, off rows, and orders by distance moved', () => {
  const e = env();
  const index = { byId: {
    1: { id: 1, name: 'Ahri', disp: 'X · 1', rarity: 'Rare', px: { Normal: 41 } },
    2: { id: 2, name: 'Braum', disp: 'X · 2', rarity: 'Rare', px: { Foil: 39 } },
  } };
  const v = e.ctx.AlertsView_rows([
    { productId: 1, finish: 'Normal', status: 'active', lastAlertPrice: 40 },
    { productId: 2, finish: 'Foil', status: 'active', lastAlertPrice: 42 },
    { productId: 3, finish: 'Foil', status: 'missing', lastAlertPrice: 5 },
    { productId: 1, finish: 'Foil', status: 'active', lastAlertPrice: 40 },
  ], index, 5);
  assert.deepEqual([...v.on.map((a) => a.name)], ['Braum', 'Ahri']);
  assert.deepEqual([...v.off.map((a) => a.name)], ['Ahri', 'Product 3']);
  const text = e.ctx.AlertsView_format(v, 5);
  assert.match(text, /^<b>Active alerts<\/b> · threshold 5%\n-{30}\n1\. 🔔 <b>Braum<\/b>/);
  assert.match(text, /2\. 🔔 <b>Ahri<\/b>.* · Normal\n    Alerts at ≥ \$42\.00 or ≤ \$38\.00 · ref \$40\.00\n    Now \$41\.00 \(\+2\.5%\)/);
  assert.match(text, /🔕 Product 3 · Foil\n    Off · not in current data/);
  assert.match(text, /2 on, 2 off\. Checked once a day after the sync\./);
});

test('spec 15: /daily and /alerts in the chat, per-chat threshold, nothing written', () => {
  const e = env();
  e.props.TELEGRAM_CHAT_IDS = OTHER;
  e.handle(e.msg('/daily'));
  e.ingest(snapshot('2026-12-08T20:00:00+0000'));
  e.handle(e.msg('/alerts'));
  e.ctx.Watchlist.add(e.ctx.BotData.index().byId[700001], 'Foil', 'test', CHAT);
  e.ctx.Watchlist.add(e.ctx.BotData.index().byId[700001], 'Normal', 'test', CHAT);
  e.ctx.Watchlist.add(e.ctx.BotData.index().byId[724654], 'Foil', 'test', OTHER);
  e.handle(e.msg('/daily'));
  e.ingest(snapshot('2026-12-09T20:00:00+0000', (s) => { price(s, 700001, 'Foil', 10.3); price(s, 700001, 'Normal', 2.9); price(s, 724654, 'Foil', 1000); }));
  e.handle({ update_id: 3, message: { message_id: 3, chat: { id: Number(OTHER) }, from: { id: 7 }, text: '/alert 10' } });
  const before = { wl: JSON.stringify(e.rows('watchlist')), snap: e.props.SNAPSHOT_FILE_ID, idx: e.props.INDEX_FILE_ID,
    latest: e.rows('latest').length, history: e.rows('history').length };
  e.handle(e.msg('/daily'));
  e.handle(e.msg('/alerts'));
  e.handle({ update_id: 4, message: { message_id: 4, chat: { id: Number(OTHER) }, from: { id: 7 }, text: '/alerts' } });
  e.handle(e.msg('/help'));
  e.flushAll();
  const t = e.sent.map((m) => m.text).filter((x) => !/price alerts/.test(x) && !/Alert threshold set/.test(x) && !/\/daily any time/.test(x));
  assert.match(t[0], /No price data yet/);
  assert.match(t[1], /watchlist is empty/);
  assert.match(t[2], /Daily change<\/b> · 9 Dec 2026\n-{30}\nNo previous day yet/);
  const daily = t.at(-4);
  assert.match(daily, /<b>Daily change<\/b> · 10 Dec 2026 vs 9 Dec 2026/);
  assert.match(daily, /1\. 📈 <b>Irelia, Blade Dancer<\/b>.* · Foil\n    \$10\.00 → \$10\.30 \(\+3\.0%\)\n-{30}\n2\. 📉 .* · Normal\n    \$3\.10 → \$2\.90 \(−6\.5%\)/);
  assert.doesNotMatch(daily, /Riven/);
  assert.match(daily, /Prices from <a /);
  assert.match(t.at(-3), /threshold 5%/);
  assert.match(t.at(-3), /Foil\n    Alerts at ≥ \$10\.50 or ≤ \$9\.50 · ref \$10\.00\n    Now \$10\.30 \(\+3\.0%\)/);
  assert.match(t.at(-3), /Normal\n    Alerts at ≥ \$3\.04 or ≤ \$2\.75 · ref \$2\.90/, 'ref moved to the alerted price');
  assert.match(t.at(-2), /threshold 10%\n-{30}\n1\. 🔔 <b>Riven/);
  assert.match(t.at(-1), /\/daily today's price change, highest first\n\/alerts alert prices for each watched card/);
  assert.deepEqual({ wl: JSON.stringify(e.rows('watchlist')), snap: e.props.SNAPSHOT_FILE_ID, idx: e.props.INDEX_FILE_ID,
    latest: e.rows('latest').length, history: e.rows('history').length }, before);
  assert.ok(e.sent.every((m) => m.text.length < 4096));
});

// Spec 16: daily post at ingest.
test('spec 16: one daily post per allowed chat with a watchlist, after the alert; none for other chats', () => {
  const e = env();
  const STRANGER = '-1007'; // not on the allowlist
  e.props.TELEGRAM_CHAT_IDS = OTHER;
  const first = e.ingest(snapshot('2026-12-08T20:00:00+0000'));
  assert.equal(first.dailyQueued, 0, 'empty watchlist: nothing to post');
  const card = (id) => e.ctx.BotData.index().byId[id];
  e.ctx.Watchlist.add(card(700001), 'Foil', 'test', CHAT);
  e.ctx.Watchlist.add(card(724654), 'Foil', 'test', OTHER);
  e.ctx.Watchlist.add(card(724654), 'Foil', 'test', STRANGER);
  const before = e.rows('outbox').length;

  const r = e.ingest(snapshot('2026-12-09T20:00:00+0000', (s) => { price(s, 700001, 'Foil', 20); price(s, 724654, 'Foil', 1000); }));
  assert.equal(r.alertsQueued, 1);
  assert.equal(r.dailyQueued, 2);
  const queued = e.rows('outbox').slice(before).map((row) => ({ chat: row[2], text: row[3] }));
  assert.deepEqual(queued.map((q) => q.chat), [CHAT, CHAT, OTHER], 'alert first, then the daily post; nothing for the stranger');
  assert.match(queued[0].text, /price alerts/);
  assert.match(queued[1].text, /^<b>Daily change<\/b> · 10 Dec 2026 vs 9 Dec 2026\n-{30}\n1\. 📈 <b>Irelia, Blade Dancer<\/b>.* · Foil\n    \$10\.00 → \$20\.00 \(\+100\.0%\)/);
  assert.match(queued[1].text, /-{30}\n\/daily any time · \/alerts for alert prices\nPrices from <a href="[^"]+">TCGplayer<\/a>$/);
  assert.match(queued[2].text, /Riven, The Exile \(Signature\)<\/b>.* · Foil\n    \$997\.51 → \$1000\.00 \(\+0\.2%\)/);
  assert.doesNotMatch(queued[2].text, /Irelia/, 'each chat sees only its own watchlist');
  assert.ok(queued.every((q) => q.text.length < 4096));
  assert.ok(e.rows('log').some((row) => /2 daily posts/.test(row[3])));

  // Duplicate stamp: nothing queued at all.
  const n = e.rows('outbox').length;
  assert.equal(e.ingest(snapshot('2026-12-09T20:00:00+0000')).duplicate, true);
  assert.equal(e.rows('outbox').length, n);
});

test('spec 16: no previous day, a failure inside the daily step, and the off switch', () => {
  const e = env();
  e.ingest(snapshot('2026-12-08T20:00:00+0000'));
  e.ctx.Watchlist.add(e.ctx.BotData.index().byId[700001], 'Foil', 'test', CHAT);
  // An index without a previous day posts nothing, even with a watchlist.
  assert.equal(e.ctx.Daily.post({ stamp: '2026-12-08T20:00:00+0000', prevStamp: null, cards: [] }), 0);

  const failed = e.ingest(snapshot('2026-12-09T20:00:00+0000'), { _testFailDaily: true });
  assert.equal(failed.ok, true);
  assert.equal(failed.dailyQueued, 0);
  assert.equal(e.props.LAST_STAMP, '2026-12-09T20:00:00+0000', 'commit point still reached');
  assert.ok(e.rows('log').some((row) => /daily post failed, ingest continues/.test(row[3])));

  e.ctx.Config.DAILY_POST_ENABLED = false;
  const off = e.ingest(snapshot('2026-12-10T20:00:00+0000'));
  assert.equal(off.dailyQueued, 0);
  assert.ok(!e.rows('outbox').some((row) => /Daily change/.test(row[3])));
  e.ctx.Config.DAILY_POST_ENABLED = true;
  assert.equal(e.ingest(snapshot('2026-12-11T20:00:00+0000')).dailyQueued, 1);
});
