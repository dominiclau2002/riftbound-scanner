// Search: pure functions (no Apps Script globals). Index built at ingest, queried by the bot.
// Query grammar and scoring: specs/07-search-engine.md. Terms: specs/glossary.md.

var SEARCH_INDEX_VERSION = 1;

function Search_normalize(text) {
  return String(text == null ? '' : text)
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function Search_tokens_(text) {
  var n = Search_normalize(text);
  return n ? n.split(' ') : [];
}

// "Unit;Token" -> ["unit", "token"]; "Signature Spell" -> ["spell", "signature spell"].
function Search_types_(cardType) {
  var out = [];
  String(cardType || '').split(';').forEach(function (t) {
    var n = Search_normalize(t);
    if (!n) return;
    out.push(n);
    if (n.indexOf('signature ') === 0) out.push(n.slice('signature '.length));
  });
  return out;
}

// prevIndex (optional, spec 15): the index that was live before this ingest. Its px becomes this
// index's pp (previous day's market price). A leftover index with this same stamp (retry after a
// failed ingest) passes its own pp and prevStamp on, so a day is never compared with itself.
function Search_buildIndex(snapshot, prevIndex) {
  var sameDay = !!(prevIndex && prevIndex.stamp === snapshot.stamp);
  var prevById = {};
  ((prevIndex && prevIndex.cards) || []).forEach(function (c) { prevById[c.id] = sameDay ? (c.pp || {}) : (c.px || {}); });
  var prevStamp = !prevIndex ? null : sameDay ? (prevIndex.prevStamp || null) : (prevIndex.stamp || null);
  var sets = {};
  var cards = [];
  (snapshot.products || []).forEach(function (p) {
    if (!p.isCard) return;
    if (p.setCode) sets[p.setCode] = true;
    var n = p.number || {};
    var toks = {};
    [p.cleanName, p.baseName, p.champion, p.archetype].concat(p.tags || []).forEach(function (s) {
      Search_tokens_(s).forEach(function (t) { toks[t] = true; });
    });
    var px = {};
    var fin = Object.keys(p.finishes || {}).filter(function (f) {
      var m = p.finishes[f] && p.finishes[f].market;
      if (m === null || m === undefined) return false;
      px[f] = m;
      return true;
    }).sort(function (a, b) { return (a === 'Normal' ? 0 : 1) - (b === 'Normal' ? 0 : 1); });
    var pp = {};
    var old = prevById[p.productId] || {};
    Object.keys(old).forEach(function (f) { if (typeof old[f] === 'number' && isFinite(old[f])) pp[f] = old[f]; });
    cards.push({
      id: p.productId,
      name: p.name,
      base: Search_normalize(p.baseName),
      clean: Search_normalize(p.cleanName),
      champ: Search_normalize(p.champion),
      arch: Search_normalize(p.archetype),
      tag: (p.tags || []).map(Search_normalize),
      set: p.setCode || null,
      pre: n.prefix || null,
      num: n.base === null || n.base === undefined ? null : Number(n.base),
      sfx: n.suffix || '',
      tot: n.total === null || n.total === undefined ? null : Number(n.total),
      disp: n.display || null,
      rar: Search_normalize(p.rarity),
      rarity: p.rarity || null,
      type: Search_types_(p.cardType),
      dom: (p.domains || []).map(Search_normalize),
      vc: p.variantClass,
      fin: fin,
      px: px,
      pp: pp,
      toks: Object.keys(toks),
    });
  });
  return { v: SEARCH_INDEX_VERSION, stamp: snapshot.stamp, prevStamp: prevStamp, sets: Object.keys(sets).sort(), cards: cards };
}

// --- Vocabulary (glossary). Every filter is { key, value } with value normalized.
var SEARCH_VALUES_ = {
  type: {
    leg: 'legend', legend: 'legend', l: 'legend',
    cu: 'champion unit', champ: 'champion unit', champion: 'champion unit', 'champion unit': 'champion unit',
    unit: 'unit', u: 'unit',
    spell: 'spell', s: 'spell',
    gear: 'gear', equip: 'gear', equipment: 'gear',
    bf: 'battlefield', battlefield: 'battlefield',
    rune: 'rune', r: 'rune',
    token: 'token', t: 'token',
  },
  rarity: {
    common: 'common', c: 'common',
    uc: 'uncommon', uncommon: 'uncommon', u: 'uncommon',
    rare: 'rare', r: 'rare',
    ep: 'epic', epic: 'epic', e: 'epic',
    sc: 'showcase', showcase: 'showcase',
    promo: 'promo', p: 'promo',
  },
  variant: {
    base: 'BASE', aa: 'AA', alt: 'AA', on: 'ON', son: 'SON', sig: 'SON', signature: 'SON',
    ult: 'ULT', ultimate: 'ULT', sp: 'SP', special: 'SP', pr: 'PR', promo: 'PR', p: 'PR',
  },
  finish: { f: 'Foil', foil: 'Foil', normal: 'Normal', nf: 'Normal' },
  domain: {
    fury: 'fury', red: 'fury', calm: 'calm', green: 'calm', mind: 'mind', blue: 'mind',
    body: 'body', orange: 'body', chaos: 'chaos', purple: 'chaos', order: 'order', yellow: 'order',
  },
};
var SEARCH_KEYS_ = { set: 'set', type: 'type', t: 'type', rarity: 'rarity', r: 'rarity', domain: 'domain', d: 'domain',
  finish: 'finish', f: 'finish', variant: 'variant', v: 'variant' };

// Bare words that need no key. Ambiguous single letters are not here.
var SEARCH_BARE_ = (function () {
  var m = {};
  var add = function (words, filters) { words.forEach(function (w) { m[w] = filters; }); };
  add(['leg', 'legend'], [{ key: 'type', value: 'legend' }]);
  add(['cu', 'champ', 'champion'], [{ key: 'type', value: 'champion unit' }]);
  add(['unit'], [{ key: 'type', value: 'unit' }]);
  add(['spell'], [{ key: 'type', value: 'spell' }]);
  add(['gear', 'equip', 'equipment'], [{ key: 'type', value: 'gear' }]);
  add(['bf', 'battlefield'], [{ key: 'type', value: 'battlefield' }]);
  add(['rune'], [{ key: 'type', value: 'rune' }]);
  add(['token'], [{ key: 'type', value: 'token' }]);
  add(['common'], [{ key: 'rarity', value: 'common' }]);
  add(['uc', 'uncommon'], [{ key: 'rarity', value: 'uncommon' }]);
  add(['rare'], [{ key: 'rarity', value: 'rare' }]);
  add(['ep', 'epic'], [{ key: 'rarity', value: 'epic' }]);
  add(['sc', 'showcase'], [{ key: 'rarity', value: 'showcase' }]);
  add(['aa', 'alt'], [{ key: 'variant', value: 'AA' }]);
  add(['on'], [{ key: 'variant', value: 'ON' }]);
  add(['son', 'sig', 'signature'], [{ key: 'variant', value: 'SON' }]);
  add(['ult', 'ultimate'], [{ key: 'variant', value: 'ULT' }]);
  add(['sp', 'special'], [{ key: 'variant', value: 'SP' }]);
  add(['pr', 'promo'], [{ key: 'variant', value: 'PR' }]);
  add(['f', 'foil'], [{ key: 'finish', value: 'Foil' }]);
  add(['normal', 'nf'], [{ key: 'finish', value: 'Normal' }]);
  add(['cf'], [{ key: 'rarity', value: 'common' }, { key: 'finish', value: 'Foil' }]);
  add(['uf'], [{ key: 'rarity', value: 'uncommon' }, { key: 'finish', value: 'Foil' }]);
  ['fury', 'red', 'calm', 'green', 'mind', 'blue', 'body', 'orange', 'chaos', 'purple', 'order', 'yellow'].forEach(function (w) {
    m[w] = [{ key: 'domain', value: SEARCH_VALUES_.domain[w] }];
  });
  return m;
}());
var SEARCH_AMBIGUOUS_ = {
  u: 'type:U (Unit) or rarity:U (Uncommon)', r: 'rarity:R (Rare) or type:R (Rune)', c: 'rarity:C (Common)',
  e: 'rarity:E (Epic)', s: 'type:S (Spell)', t: 'type:T (Token)', p: 'variant:P (Promo)', l: 'type:L (Legend)',
};

var SEARCH_NUMBER_RE_ = /^(?:([A-Z]{2,5})\s*[·\-\s]?\s*)?(\d{1,3})([a-z*]?)(?:\s*\/\s*(\d{1,3}))?$/i;

// knownSets (optional): set codes in the snapshot, so "jinx 173" is not read as set JINX.
function Search_parseQuery(text, knownSets) {
  var sets = {};
  (knownSets || []).forEach(function (s) { sets[String(s).toLowerCase()] = s; });
  var setOk = function (code) { return !knownSets || sets.hasOwnProperty(code.toLowerCase()); };
  var raw = String(text == null ? '' : text).trim().split(/\s+/).filter(Boolean);
  var used = raw.map(function () { return false; });
  var out = { terms: [], number: null, filters: [], errors: [] };

  // 2. Card number: the longest run of up to 4 tokens that matches.
  for (var len = Math.min(4, raw.length); len >= 1 && !out.number; len--) {
    for (var i = 0; i + len <= raw.length && !out.number; i++) {
      var chunk = raw.slice(i, i + len).join(' ');
      var m = SEARCH_NUMBER_RE_.exec(chunk);
      if (!m || (m[1] && !setOk(m[1]))) continue;
      out.number = { set: m[1] ? (sets[m[1].toLowerCase()] || m[1].toUpperCase()) : null, base: Number(m[2]),
        sfx: (m[3] || '').toLowerCase() || null, tot: m[4] ? Number(m[4]) : null };
      for (var k = i; k < i + len; k++) used[k] = true;
    }
  }

  raw.forEach(function (tok, idx) {
    if (used[idx]) return;
    // 1. key:value
    var kv = /^([a-z]+):(.+)$/i.exec(tok);
    if (kv && SEARCH_KEYS_[kv[1].toLowerCase()]) {
      var key = SEARCH_KEYS_[kv[1].toLowerCase()];
      var val = Search_normalize(kv[2]);
      if (key === 'set') {
        if (setOk(kv[2])) out.filters.push({ key: 'set', value: sets[kv[2].toLowerCase()] || kv[2].toUpperCase() });
        else out.errors.push('Unknown set ' + kv[2] + '.');
      } else if (SEARCH_VALUES_[key][val]) {
        out.filters.push({ key: key, value: SEARCH_VALUES_[key][val] });
      } else {
        out.errors.push('Unknown ' + key + ' "' + kv[2] + '".');
      }
      return;
    }
    var n = Search_normalize(tok);
    if (!n) return;
    // 3. Unambiguous shorthand, then set codes.
    if (SEARCH_BARE_[n]) { out.filters = out.filters.concat(SEARCH_BARE_[n]); return; }
    if (knownSets && sets.hasOwnProperty(n)) { out.filters.push({ key: 'set', value: sets[n] }); return; }
    // Ambiguous single letters: show a hint and leave them out of the name terms,
    // so "irelia U" still lists Irelia cards.
    if (SEARCH_AMBIGUOUS_[n]) { out.errors.push('Did you mean ' + SEARCH_AMBIGUOUS_[n] + '?'); return; }
    // 4. Name terms.
    n.split(' ').forEach(function (t) { out.terms.push(t); });
  });
  return out;
}

function Search_passes_(card, f) {
  switch (f.key) {
    case 'set': return card.set === f.value;
    case 'type': return card.type.indexOf(f.value) !== -1;
    case 'rarity': return card.rar === f.value;
    case 'variant': return card.vc === f.value;
    case 'finish': return card.fin.indexOf(f.value) !== -1;
    case 'domain': return card.dom.indexOf(f.value) !== -1;
    default: return false;
  }
}

// Damerau-Levenshtein (optimal string alignment), stops early above max.
function Search_distance_(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  var prev2 = null;
  var prev = [];
  for (var j = 0; j <= b.length; j++) prev[j] = j;
  for (var i = 1; i <= a.length; i++) {
    var cur = [i];
    var rowMin = i;
    for (var k = 1; k <= b.length; k++) {
      var cost = a[i - 1] === b[k - 1] ? 0 : 1;
      var v = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + cost);
      if (prev2 && i > 1 && k > 1 && a[i - 1] === b[k - 2] && a[i - 2] === b[k - 1]) v = Math.min(v, prev2[k - 2] + 1);
      cur[k] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

function Search_termMatches_(term, toks) {
  var max = term.length >= 7 ? 2 : term.length >= 4 ? 1 : 0;
  for (var i = 0; i < toks.length; i++) {
    var t = toks[i];
    if (t.indexOf(term) === 0) return true;
    if (max && Search_distance_(term, t, max) <= max) return true;
    // a typo in a prefix: compare with the token cut to the term's length
    if (max && t.length > term.length && Search_distance_(term, t.slice(0, term.length), max) <= max) return true;
  }
  return false;
}

function Search_nameScore_(card, terms) {
  var q = terms.join(' ');
  if (q === card.base || q === card.clean) return { score: 100, why: 'exact name' };
  var allPrefix = terms.every(function (t) {
    return card.toks.some(function (k) { return k.indexOf(t) === 0; });
  });
  if (allPrefix) return { score: 80, why: 'all terms are prefixes' };
  var champOrTag = terms.every(function (t) { return t === card.champ || card.tag.indexOf(t) !== -1; });
  if (champOrTag) return { score: 60, why: 'champion or tag' };
  var matched = terms.filter(function (t) { return Search_termMatches_(t, card.toks); }).length;
  return { score: 50 * matched / terms.length, why: 'fuzzy ' + matched + '/' + terms.length };
}

var SEARCH_VARIANT_RANK_ = { BASE: 1, AA: 2, ON: 3, SON: 4, ULT: 5, SP: 6, PR: 7 };

function Search_run(index, text, limit) {
  var max = limit === undefined ? 8 : limit;
  var parsed = Search_parseQuery(text, index.sets);
  var hits = [];
  index.cards.forEach(function (card) {
    for (var i = 0; i < parsed.filters.length; i++) if (!Search_passes_(card, parsed.filters[i])) return;
    var score = 5 * parsed.filters.length;
    var why = parsed.filters.length ? [parsed.filters.length + ' filters'] : [];
    var num = parsed.number;
    if (num) {
      if (card.num !== num.base) return;
      if (num.set && card.set !== num.set) return;
      if (num.tot !== null && card.tot !== num.tot) return;
      if (num.sfx) {
        if (card.sfx !== num.sfx) return;
        score += 90; why.push('number+suffix');
      } else {
        score += 70; why.push('number');
      }
    }
    if (parsed.terms.length) {
      var ns = Search_nameScore_(card, parsed.terms);
      if (ns.score === 0) return;
      score += ns.score;
      why.push(ns.why);
      if (score < 30) return;
    } else if (!num && !parsed.filters.length) {
      return;
    }
    hits.push({ card: card, score: score, why: why.join(', ') });
  });
  hits.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    // Ties: the plain printing before its variants, priced cards before unpriced ones.
    var va = SEARCH_VARIANT_RANK_[a.card.vc] || 9;
    var vb = SEARCH_VARIANT_RANK_[b.card.vc] || 9;
    if (va !== vb) return va - vb;
    var pa = a.card.fin.length ? 0 : 1;
    var pb = b.card.fin.length ? 0 : 1;
    if (pa !== pb) return pa - pb;
    var sa = a.card.set || '~';
    var sb = b.card.set || '~';
    if (sa !== sb) return sa < sb ? -1 : 1;
    var na = a.card.num === null ? Infinity : a.card.num;
    var nb = b.card.num === null ? Infinity : b.card.num;
    if (na !== nb) return na - nb;
    return a.card.sfx < b.card.sfx ? -1 : a.card.sfx > b.card.sfx ? 1 : a.card.id - b.card.id;
  });
  return {
    total: hits.length,
    results: hits.slice(0, max).map(function (h) { return { productId: h.card.id, score: h.score, why: h.why, card: h.card }; }),
    parsed: parsed,
  };
}
