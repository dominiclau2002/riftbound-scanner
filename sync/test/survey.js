// Live survey of Riftbound data. Not part of `npm test`. At most 32 requests.
// Prints distinct rarity, nameTag, number suffix and set code values, the products whose
// number failed to parse, the variant class counts, and the snapshot validation result.
// Run: node sync/test/survey.js
//      node sync/test/survey.js --raw <file>   (reuse a raw dump instead of fetching)
//      node sync/test/survey.js --save <file>  (also write the raw dump, for debugging)
import { readFileSync, writeFileSync } from 'node:fs';
import { createClient } from '../tcgcsv.js';
import { buildSnapshot, validateSnapshot } from '../snapshot.js';

const CATEGORY = 89;
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
};

let raw;
let stamp;
if (arg('--raw')) {
  raw = JSON.parse(readFileSync(arg('--raw'), 'utf8'));
  stamp = raw.stamp ?? 'from-file';
} else {
  const userAgent = process.env.TCGCSV_USER_AGENT
    || 'RiftboundScanner/1.0 (+https://github.com/dominiclau2002/riftbound-scanner)';
  const client = createClient({ userAgent });
  stamp = await client.getStamp();
  const groups = await client.getGroups(CATEGORY);
  const products = {};
  const prices = {};
  for (const g of groups) {
    products[g.groupId] = await client.getProducts(CATEGORY, g.groupId);
    prices[g.groupId] = await client.getPrices(CATEGORY, g.groupId);
  }
  raw = { stamp, groups, products, prices };
  console.log(`requests: ${client.requestCount()}`);
  if (arg('--save')) writeFileSync(arg('--save'), JSON.stringify(raw));
}

const warnings = [];
const snap = buildSnapshot({
  stamp,
  fetchedAt: new Date().toISOString(),
  categoryId: CATEGORY,
  groups: raw.groups,
  productsByGroup: raw.products,
  pricesByGroup: raw.prices,
  onWarning: (w) => warnings.push(w),
});

const tally = (values) => {
  const m = new Map();
  for (const v of values) m.set(v, (m.get(v) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `  ${JSON.stringify(k)}: ${n}`).join('\n');
};

const cards = snap.products.filter((p) => p.isCard);
console.log(`stamp: ${stamp}`);
console.log(`products: ${snap.products.length}, cards: ${cards.length}, sealed/other: ${snap.products.length - cards.length}`);
console.log(`\nset codes:\n${tally(snap.groups.map((g) => `${g.setCode} (${g.name})`))}`);
console.log(`\nrarity (cards):\n${tally(cards.map((p) => p.rarity))}`);
console.log(`\nnameTag (cards):\n${tally(cards.map((p) => p.nameTag))}`);
console.log(`\nnumber prefix (parsed cards):\n${tally(cards.filter((p) => p.number.base !== null).map((p) => p.number.prefix))}`);
console.log(`\nnumber suffix (parsed cards):\n${tally(cards.filter((p) => p.number.base !== null).map((p) => p.number.suffix))}`);
console.log(`\nvariantClass:\n${tally(cards.map((p) => p.variantClass))}`);
const numberWarnings = warnings.filter((w) => w.kind === 'number');
const unpriced = warnings.filter((w) => w.kind === 'unpriced');
console.log(`\nULT / SP cards:`);
for (const p of cards.filter((c) => c.variantClass === 'ULT' || c.variantClass === 'SP')) {
  console.log(`  ${p.variantClass} ${p.setCode} ${p.productId} ${JSON.stringify(p.number.raw)} ${p.name}`);
}
console.log(`\nunparsed numbers (${numberWarnings.length}):`);
for (const p of cards.filter((c) => c.number.base === null)) {
  console.log(`  ${p.setCode} ${p.productId} ${JSON.stringify(p.number.raw)} ${p.name} [${p.rarity}]`);
}
const problems = validateSnapshot(snap);
const pct = cards.length ? (100 * numberWarnings.length) / cards.length : 0;
console.log(`\nparse warnings: ${numberWarnings.length} / ${cards.length} cards = ${pct.toFixed(2)}%`);
console.log(`unpriced cards: ${unpriced.length} / ${cards.length} = ${(100 * unpriced.length / (cards.length || 1)).toFixed(2)}%`);
console.log(`validation problems: ${problems.length}`);
for (const p of problems.slice(0, 50)) console.log(`  ${p}`);
if (problems.length > 50) console.log(`  ... ${problems.length - 50} more`);
