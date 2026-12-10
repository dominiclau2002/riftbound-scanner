import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { buildSnapshot } from '../../sync/snapshot.js';

const ctx = vm.createContext({});
vm.runInContext(readFileSync(new URL('../Search.gs', import.meta.url), 'utf8'), ctx, { filename: 'Search.gs' });
const { Search_normalize, Search_buildIndex, Search_parseQuery, Search_run } = ctx;

const fixture = JSON.parse(readFileSync(new URL('../../sync/test/fixtures/riven-seraphine.json', import.meta.url), 'utf8'));
const fixtureSnap = buildSnapshot({ stamp: fixture.stamp, fetchedAt: 'x', categoryId: 89, groups: fixture.groups,
  productsByGroup: { 24819: fixture.products }, pricesByGroup: { 24819: fixture.prices } });

test('normalize', () => {
  assert.equal(Search_normalize("K'Sante, Courageous"), 'ksante courageous');
  assert.equal(Search_normalize('K’Sante'), 'ksante');
  assert.equal(Search_normalize('Pokémon  -- Fury!'), 'pokemon fury');
});

test('parseQuery: numbers, filters, shorthand, hints', () => {
  const sets = ['RAD', 'OGN'];
  const p = (q) => JSON.parse(JSON.stringify(Search_parseQuery(q, sets)));
  assert.deepEqual(p('RAD · 173*/167').number, { set: 'RAD', base: 173, sfx: '*', tot: 167 });
  assert.deepEqual(p('rad173a').number, { set: 'RAD', base: 173, sfx: 'a', tot: null });
  assert.deepEqual(p('RAD-173').number, { set: 'RAD', base: 173, sfx: null, tot: null });
  assert.deepEqual(p('173').number, { set: null, base: 173, sfx: null, tot: null });
  assert.equal(p('jinx 173').number.set, null, 'jinx is not a set');
  assert.deepEqual(p('jinx 173').terms, ['jinx']);
  assert.deepEqual(p('t:legend r:u d:red f:foil v:aa set:ogn').filters, [
    { key: 'type', value: 'legend' }, { key: 'rarity', value: 'uncommon' }, { key: 'domain', value: 'fury' },
    { key: 'finish', value: 'Foil' }, { key: 'variant', value: 'AA' }, { key: 'set', value: 'OGN' }]);
  assert.deepEqual(p('cf').filters, [{ key: 'rarity', value: 'common' }, { key: 'finish', value: 'Foil' }]);
  assert.deepEqual(p('ogn').filters, [{ key: 'set', value: 'OGN' }]);
  const u = p('irelia U');
  assert.deepEqual(u.terms, ['irelia']);
  assert.match(u.errors[0], /type:U .* rarity:U/);
  assert.match(p('type:zzz').errors[0], /Unknown type/);
});

test('fixture: number, name and filters', () => {
  const idx = Search_buildIndex(fixtureSnap);
  assert.equal(idx.cards.length, 2);
  assert.equal(Search_run(idx, 'riven exile sig').results[0].productId, 724654);
  assert.equal(Search_run(idx, 'RAD 174*').results[0].productId, 724655);
  assert.equal(Search_run(idx, 'seraphin starry').results[0].productId, 724655);
  assert.equal(Search_run(idx, 'riven mind').results.length, 0);
  assert.equal(Search_run(idx, '').results.length, 0);
});

const LIVE = new URL('../../snapshot.local.json', import.meta.url);
test('live snapshot acceptance queries', { skip: !existsSync(LIVE) && 'no snapshot.local.json (run node sync/index.js --dry-run)' }, () => {
  const idx = Search_buildIndex(JSON.parse(readFileSync(LIVE, 'utf8')));
  assert.ok(JSON.stringify(idx).length < 1024 * 1024, 'index under 1 MB');
  const first = (q) => Search_run(idx, q).results[0]?.card;
  assert.equal(first('riven exile sig').name, 'Riven, The Exile (Signature)');
  assert.equal(first('riven exile sig').disp, 'RAD · 173*/167');
  for (const q of ['RAD 173*', 'rad173*', 'RAD · 173*/167']) assert.equal(first(q).name, 'Riven, The Exile (Signature)', q);
  assert.equal(first('irelai blade dancer').name, 'Irelia, Blade Dancer');
  for (const q of ['ksante', "K'Sante"]) assert.match(first(q).name, /^K'Sante/, q);
  const all = (q) => Search_run(idx, q, 500).results.map((r) => r.card);
  assert.ok(all('seraphine leg').length && all('seraphine leg').every((c) => c.type.includes('legend')));
  assert.ok(all('irelia AA').length && all('irelia AA').every((c) => c.vc === 'AA' && c.champ === 'irelia'));
  assert.ok(all('jinx foil red').length && all('jinx foil red').every((c) => c.dom.includes('fury') && c.fin.includes('Foil')));
  assert.match(Search_run(idx, 'irelia U').parsed.errors.join(), /type:U/);
  const n173 = all('173');
  assert.ok(n173.length >= 5 && n173.every((c) => c.num === 173));
  assert.ok(new Set(n173.map((c) => c.set)).size >= 5, 'across sets');
  const t0 = performance.now();
  for (const q of ['riven exile sig', 'irelai blade dancer', 'jinx foil red', 'ksante', '173']) Search_run(idx, q);
  assert.ok((performance.now() - t0) / 5 < 300, 'under 300 ms per query');
});
