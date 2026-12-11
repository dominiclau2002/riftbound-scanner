import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadGs, fakeProperties, fakeSpreadsheet, fakeScriptApp, fakeDrive, fakeUrlFetch, fakeLock,
} from './harness.js';

const FILES = ['Config.gs', 'Log.gs', 'Lock.gs', 'Setup.gs', 'Tick.gs', 'Views.gs', 'Ingest.gs', 'Search.gs', 'Telegram.gs', 'Watchlist.gs', 'Commands.gs', 'Alerts.gs', 'Images.gs', 'Daily.gs'];
const TOKEN = '123456:AAFakeTokenForTests_xyz';
const SECRETS = { INGEST_SECRET: 'a'.repeat(64), TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '-1001234567890' };

function env({ props = SECRETS, tabs = ['Sheet1'], files = [], fetchReply } = {}) {
  const p = fakeProperties(props);
  const s = fakeSpreadsheet(tabs);
  const sa = fakeScriptApp();
  const d = fakeDrive(files);
  const u = fakeUrlFetch(fetchReply);
  const l = fakeLock();
  const ctx = loadGs(FILES, { ...p, ...s, ...sa, ...d, ...u, ...l });
  return { ctx, props: p.store, ss: s.ss, triggers: sa.ScriptApp.triggers, drive: d.Drive, fetch: u.UrlFetchApp, lock: l.state };
}

const tabState = (ss) => ss.sheets.map((s) => ({ name: s.name, header: s.rows[0] || null, frozen: s.frozen }));

test('install: six tabs with headers, one trigger, properties, secrets untouched', () => {
  const e = env();
  const res = e.ctx.install();
  assert.equal(res.ok, true);
  const names = e.ss.sheets.map((s) => s.name);
  assert.deepEqual(names, ['latest', 'history', 'chart', 'watchlist', 'outbox', 'log', 'Sheet1']);
  const h = Object.fromEntries(e.ss.sheets.map((s) => [s.name, s.rows[0]]));
  assert.deepEqual(h.latest, ['key', 'label', 'set', 'number', 'name', 'rarity', 'type', 'variant', 'finish',
    'market', 'low', 'mid', 'highest listing', 'productId', 'url', 'stamp']);
  assert.deepEqual(h.history, ['date', 'key', 'market']);
  assert.deepEqual(h.watchlist, ['productId', 'finish', 'addedBy', 'addedAt', 'baselinePrice', 'lastAlertPrice', 'status', 'chatId']);
  assert.deepEqual(h.outbox, ['id', 'createdAt', 'chatId', 'text', 'replyMarkup', 'notBefore', 'attempts', 'status', 'lastError']);
  assert.deepEqual(h.log, ['time', 'stage', 'level', 'message']);
  assert.equal(e.ss.getSheetByName('latest').frozen, 1);
  assert.equal(e.triggers.length, 1);
  assert.deepEqual({ ...e.triggers[0] }, { fn: 'tick', kind: 'clock', minutes: 1 });
  assert.equal(e.props.SCHEMA_VERSION, '1');
  assert.equal(e.props.ALERT_PCT, '5');
  for (const [k, v] of Object.entries(SECRETS)) assert.equal(e.props[k], v);
  assert.equal(e.ss.getSheetByName('_'), null);
});

test('install twice gives the same tabs, trigger count and properties', () => {
  const e = env();
  e.ctx.install();
  const first = { tabs: tabState(e.ss), triggers: e.triggers.length, props: { ...e.props } };
  e.ctx.install();
  // The second install logged into a fresh log tab, so compare log headers only.
  const second = { tabs: tabState(e.ss), triggers: e.triggers.length, props: { ...e.props } };
  assert.deepEqual(second, first);
});

test('install over a sheet that only has our tabs works (placeholder tab)', () => {
  const e = env({ tabs: ['latest', 'log'] });
  e.ctx.install();
  assert.deepEqual(e.ss.sheets.map((s) => s.name), ['latest', 'history', 'chart', 'watchlist', 'outbox', 'log']);
});

test('install stops on a missing secret, names it, and changes nothing', () => {
  const props = { ...SECRETS, ALERT_PCT: '9', LAST_STAMP: 'x' };
  delete props.TELEGRAM_CHAT_ID;
  const e = env({ props, tabs: ['Sheet1', 'log'] });
  e.triggers.push({ fn: 'old' });
  const before = { props: { ...e.props }, tabs: tabState(e.ss), triggers: e.triggers.length };
  assert.throws(() => e.ctx.install(), (err) => /TELEGRAM_CHAT_ID/.test(err.message) && !err.message.includes(TOKEN));
  assert.deepEqual({ props: { ...e.props }, tabs: tabState(e.ss), triggers: e.triggers.length }, before);
  assert.equal(e.fetch.calls.length, 0);
});

test('resetAll removes triggers, non-secret properties, our Drive files and tabs; drops Telegram updates', () => {
  const files = [
    { id: 'f1', name: 'riftbound-snapshot.json', trashed: false },
    { id: 'f2', name: 'something-else.json', trashed: false },
    { id: 'f3', name: 'riftbound-index.json', trashed: false },
  ];
  const e = env({
    props: { ...SECRETS, SNAPSHOT_FILE_ID: 'f1', LAST_STAMP: 's', TG_OFFSET: '5', BOT_BLOCKED: '1' },
    tabs: ['Sheet1', 'latest', 'watchlist'],
    files,
  });
  e.triggers.push({ fn: 'tick' }, { fn: 'other' });
  const removed = e.ctx.resetAll();
  assert.equal(e.triggers.length, 0);
  assert.deepEqual(Object.keys(e.props).sort(), Object.keys(SECRETS).sort());
  assert.deepEqual(files.map((f) => f.trashed), [true, false, true]);
  assert.deepEqual(e.ss.sheets.map((s) => s.name), ['Sheet1']);
  assert.equal(e.fetch.calls.length, 1);
  assert.match(e.fetch.calls[0].url, /\/deleteWebhook$/);
  assert.equal(e.fetch.calls[0].opts.payload.drop_pending_updates, 'true');
  assert.equal(removed.triggers, 2);
  assert.equal(removed.webhook, 'deleted, pending updates dropped');
  // The summary went to console, and it holds no secret.
  const lines = e.ctx.consoleLines.map((l) => String(l[1])).join('\n');
  assert.match(lines, /resetAll removed/);
  assert.ok(!lines.includes(TOKEN));
});

test('resetAll skips deleteWebhook when there is no token', () => {
  const e = env({ props: { INGEST_SECRET: 'x' } });
  assert.equal(e.ctx.resetAll().webhook, 'skipped');
  assert.equal(e.fetch.calls.length, 0);
});

test('Log.info redacts the bot token and other secrets in the log tab', () => {
  const e = env();
  e.ctx.install();
  e.ctx.checkRedact();
  e.ctx.Log.info('test', `chat ${SECRETS.TELEGRAM_CHAT_ID} url https://api.telegram.org/bot${TOKEN}/getUpdates`);
  const rows = e.ss.getSheetByName('log').rows;
  const last2 = rows.slice(-2).map((r) => r[3]);
  assert.equal(last2[0], 'token is [redacted]');
  assert.equal(last2[1], 'chat [redacted] url https://api.telegram.org/bot[redacted]/getUpdates');
  assert.ok(!JSON.stringify(rows).includes(TOKEN));
});

test('Log.redactWith is pure and handles overlaps and objects', () => {
  const e = env();
  const { Log } = e.ctx;
  assert.equal(Log.redactWith('abc abcdef', ['abc', 'abcdef']), '[redacted] [redacted]');
  assert.equal(Log.redactWith({ t: 'k1' }, ['k1']), '{"t":"[redacted]"}');
  assert.equal(Log.redactWith('nothing', []), 'nothing');
  assert.equal(Log.redactWith('x', ['']), 'x');
});

test('Log keeps formulas out of cells and trims at 2,000 rows', () => {
  const e = env();
  e.ctx.install();
  const log = e.ss.getSheetByName('log');
  e.ctx.Log.warn('test', '=HYPERLINK("x")');
  assert.equal(log.rows.at(-1)[3], '\'=HYPERLINK("x")');
  assert.equal(log.rows.at(-1)[2], 'WARN');
  while (log.rows.length - 1 < 2000) e.ctx.Log.info('fill', 'row');
  assert.equal(log.rows.length - 1, 2000);
  e.ctx.Log.info('fill', 'one more');
  assert.equal(log.rows.length - 1, 1501);
  assert.deepEqual(log.rows[0], ['time', 'stage', 'level', 'message']);
  assert.equal(log.rows.at(-1)[3], 'one more');
});

test('Config.require names the property and never the value', () => {
  const e = env({ props: { INGEST_SECRET: '' } });
  assert.throws(() => e.ctx.Config.require('TELEGRAM_BOT_TOKEN'), /Missing Script Property TELEGRAM_BOT_TOKEN/);
  assert.throws(() => e.ctx.Config.require('INGEST_SECRET'), /INGEST_SECRET/);
  e.ctx.Config.set('ALERT_PCT', 7);
  assert.equal(e.ctx.Config.get('ALERT_PCT'), '7');
});

test('withLock runs fn and releases; returns busy when held', () => {
  const e = env();
  assert.equal(e.ctx.withLock('a', () => 42), 42);
  assert.equal(e.lock.releases, 1);
  e.lock.held = true; // another execution holds it
  const res = e.ctx.withLock('b', () => 1, 10);
  assert.deepEqual({ ...res }, { ok: false, reason: 'busy' });
  e.lock.held = false;
  assert.throws(() => e.ctx.withLock('c', () => { throw new Error('boom'); }), /boom/);
  assert.equal(e.lock.held, false);
});
