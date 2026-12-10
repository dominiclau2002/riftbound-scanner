// Snapshot builder: raw TCGCSV groups, products and prices -> one snapshot object.
// Pure functions only. No network, no clock (fetchedAt is passed in).

export const SNAPSHOT_SCHEMA = 1;

// Optional set-style word ("T1A "), letters before the digits (SP, R, T), digits, suffix, optional /total.
const NUMBER_RE = /^(?:([A-Z0-9]+) +)?([A-Z]*)(\d+)([a-z*]*)(?:\/(\d+))?$/i;
const UNPRICED_LIMIT = 0.10;
const PRICE_FIELDS = [
  ['market', 'marketPrice'],
  ['low', 'lowPrice'],
  ['mid', 'midPrice'],
  ['high', 'highPrice'],
  ['directLow', 'directLowPrice'],
];
// extendedData names mapped to top-level product fields. Everything else goes to `extra`.
const MAPPED_EXTENDED = new Set(['Number', 'Rarity', 'Card Type', 'Domain', 'Tag', 'Description']);

export function parseNumber(raw) {
  const text = raw == null ? '' : String(raw).trim();
  const firstSide = text.split(' // ')[0].trim(); // double-sided tokens: "T02 // T05"
  const m = NUMBER_RE.exec(firstSide);
  if (!m) return { raw: text, prefix: null, base: null, suffix: null, total: null, display: text };
  const [, word, letters, base, suffix, total] = m;
  const prefix = [word, letters].filter(Boolean).map((x) => x.toUpperCase()).join(' ') || null;
  return { raw: text, prefix, base, suffix: suffix.toLowerCase(), total: total ?? null, display: text };
}

export function splitName(name) {
  const full = String(name ?? '').trim();
  // Peel every trailing "( ... )" group: "X (Metal) (Best Of)" -> base "X", tags ["Metal", "Best Of"].
  let baseName = full;
  const parts = [];
  for (let m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(baseName); m && m[1].trim(); m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(baseName)) {
    if (m[2].trim()) parts.unshift(m[2].trim());
    baseName = m[1].trim();
  }
  const nameTag = parts.length ? parts.join(', ') : null;
  const comma = baseName.indexOf(',');
  const champion = comma > 0 ? baseName.slice(0, comma).trim() || null : null;
  const archetype = comma > 0 ? baseName.slice(comma + 1).trim() || null : null;
  return { baseName, nameTag, champion, archetype };
}

export function deriveVariantClass(p) {
  if (!p || !p.isCard) return null;
  const n = p.number || {};
  const suffix = n.suffix || '';
  const hasTotal = n.total !== null && n.total !== undefined;
  const tags = p.nameTag ? p.nameTag.split(', ') : [];
  if (suffix.includes('*') || tags.includes('Signature')) return 'SON';
  if ((hasTotal && suffix.includes('a')) || tags.includes('Alternate Art')) return 'AA';
  if (tags.includes('Ultimate')) return 'ULT';
  if (n.prefix === 'SP') return 'SP';
  if ((hasTotal && suffix.includes('b')) || p.rarity === 'Promo') return 'PR';
  if (n.base !== null && n.base !== undefined && n.total !== null && n.total !== undefined
      && Number(n.base) > Number(n.total)) return 'ON';
  return 'BASE';
}

function splitList(value) {
  if (value == null) return [];
  return String(value).split(';').map((s) => s.trim()).filter(Boolean);
}

function priceValue(v) {
  return v === undefined ? null : v;
}

/**
 * @param {object} args
 * @param {(w: {productId:number, kind:'number'|'unpriced', message:string}) => void} [args.onWarning]
 *   Called for a card whose Number did not parse ('number') or that has no prices ('unpriced').
 */
export function buildSnapshot({ stamp, fetchedAt, categoryId, groups, productsByGroup, pricesByGroup, onWarning }) {
  const warn = typeof onWarning === 'function' ? onWarning : () => {};
  const outGroups = [];
  const products = [];

  for (const g of groups) {
    const setCode = g.abbreviation && String(g.abbreviation).trim() ? String(g.abbreviation).trim() : null;
    outGroups.push({ groupId: g.groupId, name: g.name ?? null, setCode, modifiedOn: g.modifiedOn ?? null });

    const finishesById = new Map();
    for (const pr of pricesByGroup[g.groupId] || []) {
      const fin = {};
      for (const [key, src] of PRICE_FIELDS) fin[key] = priceValue(pr[src]);
      if (!finishesById.has(pr.productId)) finishesById.set(pr.productId, {});
      finishesById.get(pr.productId)[pr.subTypeName] = fin;
    }

    for (const raw of productsByGroup[g.groupId] || []) {
      const ext = new Map();
      const extra = {};
      for (const e of raw.extendedData || []) {
        if (MAPPED_EXTENDED.has(e.name)) ext.set(e.name, e.value);
        else extra[e.name] = e.value;
      }
      const isCard = ext.has('Number');
      const { baseName, nameTag, champion, archetype } = splitName(raw.name);
      let number = null;
      if (isCard) {
        number = parseNumber(ext.get('Number'));
        number.display = setCode ? `${setCode} · ${number.raw}` : number.raw;
        if (number.base === null) {
          warn({ productId: raw.productId, kind: 'number', message: `unparsed number "${number.raw}" for ${raw.name}` });
        }
      }

      const product = {
        productId: raw.productId,
        groupId: g.groupId,
        setCode,
        name: raw.name ?? null,
        cleanName: raw.cleanName ?? null,
        baseName,
        nameTag,
        champion,
        archetype,
        isCard,
        number,
        rarity: ext.get('Rarity') ?? null,
        cardType: ext.get('Card Type') ?? null,
        domains: splitList(ext.get('Domain')),
        tags: splitList(ext.get('Tag')),
        description: ext.get('Description') ?? null,
        variantClass: null,
        url: raw.url ?? null,
        imageUrl: raw.imageUrl ?? null,
        finishes: finishesById.get(raw.productId) || {},
        extra,
      };
      product.variantClass = deriveVariantClass(product);
      if (isCard && Object.keys(product.finishes).length === 0) {
        warn({ productId: raw.productId, kind: 'unpriced', message: `no prices for ${raw.name}` });
      }
      products.push(product);
    }
  }

  return { schema: SNAPSHOT_SCHEMA, stamp, fetchedAt, categoryId, groups: outGroups, products };
}

export function validateSnapshot(snap) {
  const problems = [];
  if (!snap || typeof snap !== 'object') return ['snapshot is not an object'];
  if (snap.schema !== SNAPSHOT_SCHEMA) problems.push(`schema mismatch: ${snap.schema} !== ${SNAPSHOT_SCHEMA}`);
  const products = Array.isArray(snap.products) ? snap.products : [];
  if (products.length === 0) problems.push('no products');

  const seen = new Set();
  let cards = 0;
  let unpriced = 0;
  for (const p of products) {
    if (seen.has(p.productId)) problems.push(`duplicate productId ${p.productId}`);
    seen.add(p.productId);
    const finishes = p.finishes || {};
    if (p.isCard) {
      cards += 1;
      if (Object.keys(finishes).length === 0) unpriced += 1;
    }
    for (const [finish, prices] of Object.entries(finishes)) {
      for (const [key] of PRICE_FIELDS) {
        const v = prices[key];
        if (v === null) continue;
        if (typeof v !== 'number' || !Number.isFinite(v)) problems.push(`product ${p.productId} ${finish} ${key} is not a number`);
        else if (v < 0) problems.push(`product ${p.productId} ${finish} ${key} is negative`);
      }
    }
  }
  if (cards > 0 && unpriced / cards > UNPRICED_LIMIT) {
    problems.push(`${unpriced} of ${cards} cards have no finishes (over ${UNPRICED_LIMIT * 100}%)`);
  }
  return problems;
}
