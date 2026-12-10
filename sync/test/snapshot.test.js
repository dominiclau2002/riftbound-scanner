import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SNAPSHOT_SCHEMA, buildSnapshot, parseNumber, splitName, deriveVariantClass, validateSnapshot,
} from '../snapshot.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/riven-seraphine.json', import.meta.url), 'utf8'));
const build = (fx = fixture, extra = {}) => buildSnapshot({
  stamp: fx.stamp,
  fetchedAt: '2026-12-09T20:23:40.120Z',
  categoryId: fx.categoryId,
  groups: fx.groups,
  productsByGroup: { 24819: fx.products },
  pricesByGroup: { 24819: fx.prices },
  ...extra,
});

test('fixture: Riven produces exactly the documented fields', () => {
  const snap = build();
  assert.equal(snap.schema, SNAPSHOT_SCHEMA);
  assert.equal(snap.stamp, '2026-12-09T20:06:35+0000');
  assert.equal(snap.fetchedAt, '2026-12-09T20:23:40.120Z');
  assert.equal(snap.categoryId, 89);
  assert.deepEqual(snap.groups, [{ groupId: 24819, name: 'Radiance', setCode: 'RAD', modifiedOn: '2026-12-01T16:11:38.327' }]);

  const riven = snap.products.find((p) => p.productId === 724654);
  assert.deepEqual(riven, {
    productId: 724654,
    groupId: 24819,
    setCode: 'RAD',
    name: 'Riven, The Exile (Signature)',
    cleanName: 'Riven The Exile Signature',
    baseName: 'Riven, The Exile',
    nameTag: 'Signature',
    champion: 'Riven',
    archetype: 'The Exile',
    isCard: true,
    number: { raw: '173*/167', prefix: null, base: '173', suffix: '*', total: '167', display: 'RAD · 173*/167' },
    rarity: 'Showcase',
    cardType: 'Legend',
    domains: ['Calm', 'Chaos'],
    tags: ['Riven'],
    description: 'Units you play to battlefields you control enter ready.',
    variantClass: 'SON',
    url: 'https://www.tcgplayer.com/product/724654/riftbound-league-of-legends-trading-card-game-radiance-riven-the-exile-signature',
    imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/724654_200w.jpg',
    finishes: { Foil: { market: 997.51, low: 631.01, mid: 957.61, high: 1190, directLow: null } },
    extra: {},
  });
});

test('fixture: Seraphine display, domains and variant class', () => {
  const sera = build().products.find((p) => p.productId === 724655);
  assert.equal(sera.number.display, 'RAD · 174*/167');
  assert.deepEqual(sera.domains, ['Mind', 'Order']);
  assert.equal(sera.variantClass, 'SON');
  assert.equal(sera.champion, 'Seraphine');
  assert.equal(sera.archetype, 'Starry-Eyed Songstress');
});

test('fixture snapshot validates with no problems and no warnings', () => {
  const warnings = [];
  const snap = build(fixture, { onWarning: (w) => warnings.push(w) });
  assert.deepEqual(validateSnapshot(snap), []);
  assert.deepEqual(warnings, []);
});

test('unmapped extendedData goes to extra; missing fields are null', () => {
  const p = structuredClone(fixture.products[0]);
  p.extendedData = [
    { name: 'Number', value: '001/167' },
    { name: 'Energy Cost', value: '3' },
    { name: 'Might', value: '4' },
    { name: 'Flavor Text', value: 'Hi' },
  ];
  const out = build({ ...fixture, products: [p] }).products[0];
  assert.deepEqual(out.extra, { 'Energy Cost': '3', Might: '4', 'Flavor Text': 'Hi' });
  assert.equal(out.rarity, null);
  assert.equal(out.cardType, null);
  assert.equal(out.description, null);
  assert.deepEqual(out.domains, []);
  assert.deepEqual(out.tags, []);
});

test('sealed product is not a card', () => {
  const p = { productId: 1, name: 'Radiance - Booster Pack', cleanName: 'Radiance Booster Pack', extendedData: [] };
  const out = build({ ...fixture, products: [p], prices: [] }).products[0];
  assert.equal(out.isCard, false);
  assert.equal(out.number, null);
  assert.equal(out.variantClass, null);
  assert.deepEqual(out.finishes, {});
});

test('splitName', () => {
  assert.deepEqual(splitName('Irelia, Blade Dancer'),
    { baseName: 'Irelia, Blade Dancer', nameTag: null, champion: 'Irelia', archetype: 'Blade Dancer' });
  assert.deepEqual(splitName('Riven, The Exile'),
    { baseName: 'Riven, The Exile', nameTag: null, champion: 'Riven', archetype: 'The Exile' });
  assert.deepEqual(splitName("K'Sante, Courageous (Alternate Art)"),
    { baseName: "K'Sante, Courageous", nameTag: 'Alternate Art', champion: "K'Sante", archetype: 'Courageous' });
  assert.deepEqual(splitName('Brawl'), { baseName: 'Brawl', nameTag: null, champion: null, archetype: null });
  assert.deepEqual(splitName('Radiance - Booster Pack'),
    { baseName: 'Radiance - Booster Pack', nameTag: null, champion: null, archetype: null });
});

test('parseNumber: spec examples and unparseable', () => {
  assert.deepEqual(parseNumber('001/167'), { raw: '001/167', prefix: null, base: '001', suffix: '', total: '167', display: '001/167' });
  assert.deepEqual(parseNumber('086a/167'), { raw: '086a/167', prefix: null, base: '086', suffix: 'a', total: '167', display: '086a/167' });
  assert.deepEqual(parseNumber('173*/167'), { raw: '173*/167', prefix: null, base: '173', suffix: '*', total: '167', display: '173*/167' });
  assert.deepEqual(parseNumber('not a number'),
    { raw: 'not a number', prefix: null, base: null, suffix: null, total: null, display: 'not a number' });
  assert.equal(parseNumber('').base, null);
});

test('parseNumber: live forms from the survey', () => {
  const pick = (n) => { const r = parseNumber(n); return [r.prefix, r.base, r.suffix, r.total]; };
  assert.deepEqual(pick('SP4/005'), ['SP', '4', '', '005']);
  assert.deepEqual(pick('T1A 001/005'), ['T1A', '001', '', '005']);
  assert.deepEqual(pick('T1S 005/005'), ['T1S', '005', '', '005']);
  assert.deepEqual(pick('R04'), ['R', '04', '', null]);
  assert.deepEqual(pick('R04b'), ['R', '04', 'b', null]);
  assert.deepEqual(pick('T01'), ['T', '01', '', null]);
  assert.deepEqual(pick('T02 // T05'), ['T', '02', '', null]);
  assert.equal(parseNumber('T02 // T05').raw, 'T02 // T05');
});

test('splitName: several trailing tags', () => {
  assert.deepEqual(splitName("Kai'Sa, Daughter of the Void (Metal) (Best Of)"),
    { baseName: "Kai'Sa, Daughter of the Void", nameTag: 'Metal, Best Of', champion: "Kai'Sa", archetype: 'Daughter of the Void' });
  assert.equal(splitName('Seraphine, Not Alone (T1 Worlds Champion Signature Edition Bundle) (Serial Numbered)').nameTag,
    'T1 Worlds Champion Signature Edition Bundle, Serial Numbered');
  assert.deepEqual(splitName('(Weird)'), { baseName: '(Weird)', nameTag: null, champion: null, archetype: null });
});

test('deriveVariantClass base rules', () => {
  const card = (base, suffix, total, extra = {}) => ({ isCard: true, number: { base, suffix, total }, nameTag: null, rarity: 'Common', ...extra });
  assert.equal(deriveVariantClass(card('173', '*', '167')), 'SON');
  assert.equal(deriveVariantClass(card('001', '', '167', { nameTag: 'Signature' })), 'SON');
  assert.equal(deriveVariantClass(card('086', 'a', '167')), 'AA');
  assert.equal(deriveVariantClass(card('086', '', '167', { nameTag: 'Alternate Art' })), 'AA');
  assert.equal(deriveVariantClass(card('086', 'b', '167')), 'PR');
  assert.equal(deriveVariantClass(card('010', '', '167', { rarity: 'Promo' })), 'PR');
  assert.equal(deriveVariantClass(card('171', '', '166')), 'ON');
  assert.equal(deriveVariantClass(card('001', '', '167')), 'BASE');
  assert.equal(deriveVariantClass({ isCard: false }), null);
});

test('deriveVariantClass: ULT, SP, runes and tags', () => {
  const card = (number, extra = {}) => ({ isCard: true, number: parseNumber(number), nameTag: null, rarity: 'Showcase', ...extra });
  assert.equal(deriveVariantClass(card('184/167', { nameTag: 'Ultimate' })), 'ULT');
  assert.equal(deriveVariantClass(card('SP4/005', { nameTag: 'K/DA Special Art Card' })), 'SP');
  assert.equal(deriveVariantClass(card('SP3/006')), 'SP');
  assert.equal(deriveVariantClass(card('R04a', { nameTag: 'R04a' })), 'BASE');
  assert.equal(deriveVariantClass(card('R04b', { nameTag: 'R04b', rarity: 'Common' })), 'BASE');
  assert.equal(deriveVariantClass(card('R04b', { rarity: 'Promo' })), 'PR');
  assert.equal(deriveVariantClass(card('T1A 001/005')), 'BASE');
  assert.equal(deriveVariantClass(card('247/298', { nameTag: 'Metal, Best Of', rarity: 'Rare' })), 'BASE');
  assert.equal(deriveVariantClass(card('100/167', { nameTag: 'Heartsteel, Signature' })), 'SON');
});

test('build: display uses raw, unpriced cards warn', () => {
  const p = structuredClone(fixture.products[0]);
  p.productId = 9;
  p.extendedData = [{ name: 'Number', value: 'SP4/005' }];
  const warnings = [];
  const snap = build({ ...fixture, products: [...fixture.products, p] }, { onWarning: (w) => warnings.push(w) });
  const sp = snap.products.find((x) => x.productId === 9);
  assert.equal(sp.number.display, 'RAD · SP4/005');
  assert.deepEqual(sp.finishes, {});
  assert.deepEqual(warnings.map((w) => [w.productId, w.kind]), [[9, 'unpriced']]);
});

test('validateSnapshot flags each problem', () => {
  const good = build();
  assert.deepEqual(validateSnapshot(good), []);
  assert.match(validateSnapshot({ ...good, schema: 2 }).join('\n'), /schema/);
  assert.match(validateSnapshot({ ...good, products: [] }).join('\n'), /no products/);
  assert.match(validateSnapshot({ ...good, products: [good.products[0], good.products[0]] }).join('\n'), /duplicate/);
  const noFin = structuredClone(good);
  noFin.products[0].finishes = {};
  assert.match(validateSnapshot(noFin).join('\n'), /1 of 2 cards have no finishes/);
  // Up to 10% unpriced cards is fine.
  const many = structuredClone(good);
  for (let i = 0; i < 18; i++) many.products.push({ ...structuredClone(good.products[0]), productId: 1000 + i });
  many.products[0].finishes = {};
  many.products[1].finishes = {};
  assert.deepEqual(validateSnapshot(many), []);
  many.products[2].finishes = {};
  assert.match(validateSnapshot(many).join('\n'), /3 of 20 cards/);
  const neg = structuredClone(good);
  neg.products[0].finishes.Foil.low = -1;
  assert.match(validateSnapshot(neg).join('\n'), /negative/);
  const nan = structuredClone(good);
  nan.products[0].finishes.Foil.market = '41.2';
  assert.match(validateSnapshot(nan).join('\n'), /not a number/);
});
