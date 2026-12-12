import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import {
  loadGs, fakeProperties, fakeSpreadsheet, fakeScriptApp, fakeDrive, fakeUrlFetch, fakeLock,
} from './harness.js';
import { buildSnapshot, validateSnapshot } from '../../sync/snapshot.js';

const FILES = ['Config.gs', 'Log.gs', 'Lock.gs', 'Setup.gs', 'Tick.gs', 'Views.gs', 'Ingest.gs', 'Search.gs', 'Telegram.gs', 'Watchlist.gs', 'Commands.gs', 'Alerts.gs', 'Images.gs', 'Daily.gs'];
const SECRET = 'f'.repeat(64);
const SECRETS = { INGEST_SECRET: SECRET, TELEGRAM_BOT_TOKEN: '1:tok', TELEGRAM_CHAT_ID: '-100' };
const fixture = JSON.parse(readFileSync(new URL('../../sync/test/fixtures/riven-seraphine.json', import.meta.url), 'utf8'));

function snapshot(stamp = '2026-12-09T20:06:35+0000', mutate) {
  const products = structuredClone(fixture.products);
  const prices = structuredClone(fixture.prices);
  // A common with both finishes, and a sealed product.
  products.push({ productId: 700001, name: 'Brawl', cleanName: 'Brawl', groupId: 24819,
    extendedData: [{ name: 'Number', value: '010/167' }, { name: 'Rarity', value: 'Common' }] });
  prices.push({ productId: 700001, subTypeName: 'Normal', marketPrice: 0.1, lowPrice: 0.05 },
    { productId: 700001, subTypeName: 'Foil', marketPrice: null, lowPrice: 0.3 });
  products.push({ productId: 700002, name: 'Radiance - Booster Pack', cleanName: 'Radiance Booster Pack', groupId: 24819, extendedData: [] });
  prices.push({ productId: 700002, subTypeName: 'Normal', marketPrice: 5.5 });
  const snap = buildSnapshot({
    stamp, fetchedAt: '2026-12-09T20:23:40.120Z', categoryId: 89, groups: fixture.groups,
    productsByGroup: { 24819: products }, pricesByGroup: { 24819: prices },
  });
  if (mutate) mutate(snap);
  return snap;
}

const gz = (snap) => gzipSync(Buffer.from(JSON.stringify(snap))).toString('base64');

function env() {
  const p = fakeProperties(SECRETS);
  const s = fakeSpreadsheet(['Sheet1']);
  const sa = fakeScriptApp();
  const d = fakeDrive([]);
  const l = fakeLock();
  const ctx = loadGs(FILES, { ...p, ...s, ...sa, ...d, ...fakeUrlFetch(), ...l });
  ctx.install();
  const post = (body) => {
    const out = ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } });
    assert.equal(out.mime, 'application/json');
    return JSON.parse(out.text);
  };
  const ingest = (snap, extra = {}) => post({ secret: SECRET, action: 'ingest', stamp: snap.stamp, gzipBase64: gz(snap), ...extra });
  const tab = (n) => s.ss.getSheetByName(n);
  const dataRows = (n) => tab(n).rows.slice(1).filter((r) => r && r.some((v) => v !== '' && v !== undefined));
  return { ctx, props: p.store, drive: d.Drive, lock: l.state, post, ingest, tab, dataRows };
}

test('doGet is a health check with the code version', () => {
  const e = env();
  const out = JSON.parse(e.ctx.doGet().text);
  assert.deepEqual(out, { ok: true, service: 'riftbound', codeVersion: e.ctx.Config.CODE_VERSION });
});

test('wrong, missing or non-string secret is unauthorized and changes nothing', () => {
  const e = env();
  const before = { ...e.props };
  for (const secret of ['nope', '', undefined, 123, SECRET + 'x']) {
    assert.deepEqual(e.post({ secret, action: 'status' }), { ok: false, error: 'unauthorized' });
    assert.deepEqual(e.post({ secret, action: 'ingest', stamp: 's', gzipBase64: gz(snapshot()) }), { ok: false, error: 'unauthorized' });
  }
  assert.deepEqual(e.props, before);
  assert.equal(e.drive.files.length, 0);
  assert.equal(e.dataRows('latest').length, 0);
});

test('non-JSON body and unknown action are invalid', () => {
  const e = env();
  assert.equal(e.post('not json').error, 'invalid');
  assert.equal(e.post({ secret: SECRET, action: 'drop' }).error, 'invalid');
});

test('status on a fresh install', () => {
  const e = env();
  const s = e.post({ secret: SECRET, action: 'status' });
  assert.deepEqual(s, { ok: true, lastStamp: null, schema: 1, codeVersion: e.ctx.Config.CODE_VERSION });
});

test('ingest writes the Drive file, latest, history and LAST_STAMP', () => {
  const e = env();
  const snap = snapshot();
  const res = e.ingest(snap);
  assert.deepEqual(res, { ok: true, stamp: snap.stamp, products: 4, historyRows: 4, alertsQueued: 0, dailyQueued: 0 });

  assert.equal(e.props.LAST_STAMP, snap.stamp);
  const file = e.drive.files.find((f) => f.id === e.props.SNAPSHOT_FILE_ID);
  assert.equal(file.name, 'riftbound-snapshot.json');
  assert.equal(file.description, snap.stamp);
  assert.deepEqual(JSON.parse(file.content), snap);
  assert.equal(e.props.PREV_SNAPSHOT_FILE_ID, undefined);
  const index = JSON.parse(e.drive.files.find((f) => f.id === e.props.INDEX_FILE_ID).content);
  assert.deepEqual(index.cards.map((c) => c.id).sort(), [700001, 724654, 724655]);

  const latest = e.dataRows('latest');
  assert.deepEqual(latest.map((r) => r[0]), ['700001|Normal', '700001|Foil', '724654|Foil', '724655|Foil', '700002|Normal']);
  assert.deepEqual(latest[2], ['724654|Foil', 'Riven, The Exile (Signature) - RAD · 173*/167 - Foil', 'RAD', '173*/167',
    'Riven, The Exile (Signature)', 'Showcase', 'Legend', 'SON', 'Foil', 997.51, 631.01, 957.61, 1190, 724654,
    snap.products.find((p) => p.productId === 724654).url, snap.stamp]);
  assert.equal(latest[4][1], 'Radiance - Booster Pack - Normal');
  assert.equal(latest[4][7], '');
  assert.equal(latest[1][9], '', 'null market is a blank cell, not 0');
  assert.ok(e.tab('latest').filter, 'filter recreated');

  // Foil Brawl has no market price, so no history row for it.
  assert.deepEqual(e.dataRows('history'), [
    ['2026-12-10', '700001|Normal', 0.1],
    ['2026-12-10', '724654|Foil', 997.51],
    ['2026-12-10', '724655|Foil', 836.39],
    ['2026-12-10', '700002|Normal', 5.5],
  ]);
});

test('same stamp again is a duplicate and history does not grow', () => {
  const e = env();
  const snap = snapshot();
  e.ingest(snap);
  const files = e.drive.files.length;
  assert.deepEqual(e.ingest(snap), { ok: true, duplicate: true, stamp: snap.stamp });
  assert.equal(e.dataRows('history').length, 4);
  assert.equal(e.drive.files.length, files);
});

test('validation problem is invalid and nothing changes', () => {
  const e = env();
  const good = snapshot();
  e.ingest(good);
  const before = { props: { ...e.props }, files: e.drive.files.length, history: e.dataRows('history').length, latest: JSON.stringify(e.dataRows('latest')) };
  const bad = snapshot('2026-12-10T20:00:00+0000', (s) => { s.products[0].finishes.Foil.low = -1; });
  const res = e.ingest(bad);
  assert.equal(res.ok, false);
  assert.equal(res.error, 'invalid');
  assert.match(res.problems.join('\n'), /negative/);
  assert.deepEqual({ props: { ...e.props }, files: e.drive.files.length, history: e.dataRows('history').length, latest: JSON.stringify(e.dataRows('latest')) }, before);
});

test('stamp mismatch, schema mismatch and bad gzip are invalid', () => {
  const e = env();
  const snap = snapshot();
  assert.match(e.post({ secret: SECRET, action: 'ingest', stamp: 'other', gzipBase64: gz(snap) }).problems.join(), /stamp mismatch/);
  assert.match(e.ingest(snapshot(undefined, (s) => { s.schema = 2; })).problems.join(), /schema mismatch/);
  assert.match(e.post({ secret: SECRET, action: 'ingest', stamp: 's', gzipBase64: 'AAAA' }).problems.join(), /could not be decoded/);
  assert.match(e.post({ secret: SECRET, action: 'ingest' }).problems.join(), /missing stamp/);
  assert.equal(e.props.LAST_STAMP, undefined);
});

for (const step of ['drive', 'latest', 'history']) {
  test(`forced failure after ${step}: LAST_STAMP unchanged, retry succeeds, nothing doubled, prev kept`, () => {
    const e = env();
    // Like the real sheet after a big ingest: no spare rows below the data.
    e.tab('history').maxRows = 1;
    e.tab('latest').maxRows = 1;
    const a = snapshot('2026-12-08T20:00:00+0000');
    e.ingest(a);
    const aFile = e.props.SNAPSHOT_FILE_ID;

    const b = snapshot('2026-12-09T20:06:35+0000');
    const failed = e.ingest(b, { _testFailAfter: step });
    assert.equal(failed.ok, false);
    assert.equal(failed.error, 'failed');
    assert.match(failed.message, new RegExp(`after step ${step}`));
    assert.equal(e.props.LAST_STAMP, a.stamp);

    const ok = e.ingest(b);
    assert.equal(ok.ok, true);
    assert.equal(e.props.LAST_STAMP, b.stamp);
    // prev is still A's snapshot, not the leftover from the failed attempt.
    assert.equal(e.props.PREV_SNAPSHOT_FILE_ID, aFile);
    const prev = e.drive.files.find((f) => f.id === aFile);
    assert.equal(prev.name, 'riftbound-snapshot.prev.json');
    assert.equal(prev.trashed, false);
    const live = e.drive.files.filter((f) => !f.trashed && f.name !== 'riftbound-index.json').map((f) => [f.name, f.description]).sort();
    assert.deepEqual(e.drive.files.filter((f) => !f.trashed && f.name === 'riftbound-index.json').map((f) => f.id), [e.props.INDEX_FILE_ID]);
    assert.deepEqual(live, [['riftbound-snapshot.json', b.stamp], ['riftbound-snapshot.prev.json', a.stamp]]);
    // history: 4 rows for A's date and 4 for B's date, never 8 for B.
    const dates = e.dataRows('history').map((r) => r[0]);
    assert.deepEqual(dates, ['2026-12-09', '2026-12-09', '2026-12-09', '2026-12-09', '2026-12-10', '2026-12-10', '2026-12-10', '2026-12-10']);
  });
}

test('retry when the failed attempt was the first ever ingest (every history row is a leftover)', () => {
  const e = env();
  e.tab('history').maxRows = 1;
  const b = snapshot();
  assert.equal(e.ingest(b, { _testFailAfter: 'history' }).error, 'failed');
  assert.equal(e.dataRows('history').length, 4);
  assert.equal(e.ingest(b).ok, true);
  assert.equal(e.dataRows('history').length, 4);
  assert.equal(e.props.LAST_STAMP, b.stamp);
});

test('a third stamp rotates: oldest trashed, prev = second', () => {
  const e = env();
  const stamps = ['2026-12-07T20:00:00+0000', '2026-12-08T20:00:00+0000', '2026-12-09T20:00:00+0000'];
  const ids = stamps.map((st) => { e.ingest(snapshot(st)); return e.props.SNAPSHOT_FILE_ID; });
  assert.equal(e.props.PREV_SNAPSHOT_FILE_ID, ids[1]);
  assert.equal(e.drive.files.find((f) => f.id === ids[0]).trashed, true);
  assert.equal(e.drive.files.filter((f) => !f.trashed && f.name.startsWith('riftbound-snapshot')).length, 2);
  assert.equal(e.drive.files.filter((f) => !f.trashed && f.name === 'riftbound-index.json').length, 1);
  assert.equal(e.dataRows('history').length, 12);
});

test('Drive failure leaves everything as it was', () => {
  const e = env();
  e.drive.failCreate = true;
  const res = e.ingest(snapshot());
  assert.equal(res.error, 'failed');
  assert.equal(e.props.LAST_STAMP, undefined);
  assert.equal(e.props.SNAPSHOT_FILE_ID, undefined);
  assert.equal(e.dataRows('latest').length, 0);
});

test('busy lock returns busy', () => {
  const e = env();
  e.lock.held = true;
  assert.deepEqual(e.ingest(snapshot()), { ok: false, error: 'busy' });
});

test('stampDate converts to the Asia/Singapore date', () => {
  const e = env();
  assert.equal(e.ctx.Views.stampDate('2026-12-09T20:06:35+0000'), '2026-12-10');
  assert.equal(e.ctx.Views.stampDate('2026-12-09T10:00:00+0000'), '2026-12-09');
  assert.throws(() => e.ctx.Views.stampDate('garbage'), /bad stamp/);
});

test('Apps Script validation matches the Node validateSnapshot', () => {
  const e = env();
  const cases = [
    snapshot(),
    snapshot(undefined, (s) => { s.schema = 3; }),
    snapshot(undefined, (s) => { s.products = []; }),
    snapshot(undefined, (s) => { s.products.push(structuredClone(s.products[0])); }),
    snapshot(undefined, (s) => { s.products[1].finishes.Foil.market = '1'; }),
    snapshot(undefined, (s) => { s.products[2].finishes.Foil.high = -3; }),
    snapshot(undefined, (s) => { s.products[0].finishes = {}; }),
  ];
  for (const c of cases) {
    assert.deepEqual([...e.ctx.Ingest.validate(c)], validateSnapshot(c));
  }
});

test('secretEquals', () => {
  const e = env();
  assert.equal(e.ctx.Ingest.secretEquals(SECRET, SECRET), true);
  assert.equal(e.ctx.Ingest.secretEquals(SECRET.slice(1), SECRET), false);
  assert.equal(e.ctx.Ingest.secretEquals('', SECRET), false);
});

test('install builds the chart tab: picker, key, query and line chart', () => {
  const e = env();
  const chart = e.tab('chart');
  assert.match(chart.formulas.Z1, /FILTER\('latest'!B2:B, 'latest'!H2:H<>""\)/);
  assert.match(chart.formulas.B2, /MATCH\(B1, 'latest'!B2:B, 0\)/);
  assert.match(chart.formulas.A4, /QUERY\('history'!A2:C, "select A, C where B = '"&\$B\$2&"' order by A"/);
  assert.deepEqual({ ...chart.validations.B1 }, { range: 'Z1:Z', show: true, allowInvalid: false });
  assert.deepEqual(chart.hidden, [26]);
  assert.equal(chart.charts.length, 1);
  assert.equal(chart.charts[0].type, 'LINE');
  assert.deepEqual(chart.charts[0].ranges, ['A3:B']);
  e.ctx.buildChartTab();
  assert.equal(chart.charts.length, 1, 'calling again does not add a second chart');
});
