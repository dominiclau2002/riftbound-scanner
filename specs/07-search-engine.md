# 07 Search engine

## Goal

`apps-script/Search.gs`: pure functions that build a search index from the snapshot and answer queries by card name, card number, collector terms and fuzzy matching. Plus one ingest step that saves the index.

## Depends on

03 (snapshot fields), 05 (ingest steps).

## Scope

### Purity

`Search.gs` uses no Apps Script globals. Tests in `apps-script/test/search.test.js` load it with `node:vm` and run against `sync/test/fixtures` plus a saved live snapshot (`snapshot.local.json`, from stage 06 dry run, not committed).

### Exports (global functions in the .gs file)

```js
Search_normalize(text)              // see Normalization
Search_buildIndex(snapshot)         // -> index object, cards only
Search_parseQuery(text)             // -> { terms, number, filters, errors }
Search_run(index, text, limit = 8)  // -> { results: [{ productId, score, why }], parsed }
```

### Index

One entry per card (`isCard: true`):

```js
{ id, name, base, champ, arch, tag, set, num, sfx, tot, disp, rar, type, dom, vc, fin, toks }
```

`toks` holds normalized tokens of `cleanName`, `baseName`, `champion`, `archetype` and `tags`. `fin` is the list of finishes with a market price. Ingest saves the index JSON as Drive file `riftbound-index.json` right after the snapshot file (insert as step 4.4 in stage 05) and stores `INDEX_FILE_ID`. The bot caches it in `CacheService` in chunks under 90 KB, keyed by `LAST_STAMP`, for 6 hours.

### Normalization

Lower case, remove accents (`NFD` then drop combining marks), turn `'` and `’` into nothing (so `K'Sante` becomes `ksante`), turn any other non-alphanumeric character into a space, collapse spaces.

### Query grammar

A query is a list of tokens. Each token is classified in this order:

1. **Explicit filter** `key:value`. Keys: `set`, `type` (`t`), `rarity` (`r`), `domain` (`d`), `finish` (`f`), `variant` (`v`). Values accept full names or the abbreviations in the glossary.
2. **Card number**, case-insensitive. The whole query or a run of tokens matching:
   `^(?:([A-Z]{2,5})\s*[·\-\s]?\s*)?(\d{1,3})([a-z*]?)(?:\s*\/\s*(\d{1,3}))?$`
   Accepts `RAD · 173*/167`, `RAD 173*`, `RAD-173`, `rad173a` and `173*`. With no set code, it matches that number in every set. Compare `base` as integers, so `1` matches `001`.
3. **Unambiguous shorthand** (bare word, no key needed), from the glossary below.
4. **Name term**: everything else, normalized.

Ambiguous shorthand needs a key: `U` (Unit or Uncommon), `R` (Rare or Rune), `C` (Common), `E` (Epic), `S` (Spell), `T` (Token), `P` (Promo), `L` (Legend). Used bare, they are left out of the name terms (so `irelia U` still lists Irelia cards) and the reply shows a hint such as `Did you mean type:U or rarity:U?`.

### Glossary for filters

| Bare word or key value | Filter |
|---|---|
| `Leg`, `Legend` | type Legend |
| `CU`, `Champ`, `Champion` | type Champion Unit |
| `Unit` | type Unit |
| `Spell` | type Spell |
| `Gear`, `Equip`, `Equipment` | type Gear |
| `BF`, `Battlefield` | type Battlefield |
| `Rune` | type Rune |
| `Token` | type Token |
| `Common`, `UC`, `Uncommon`, `Rare`, `EP`, `Epic`, `Showcase` | that rarity |
| `SC` | rarity Showcase |
| `AA`, `Alt` | variant AA |
| `ON` | variant ON |
| `SON`, `Sig`, `Signature` | variant SON |
| `ULT`, `Ultimate` | variant ULT (if stage 03 found it) |
| `SP`, `Special` | variant SP (if stage 03 found it) |
| `PR`, `Promo` | variant PR |
| `F`, `Foil` | finish Foil |
| `Normal`, `NF` | finish Normal |
| `CF` | rarity Common and finish Foil |
| `UF` | rarity Uncommon and finish Foil |
| `Fury`, `Red` | domain Fury |
| `Calm`, `Green` | domain Calm |
| `Mind`, `Blue` | domain Mind |
| `Body`, `Orange` | domain Body |
| `Chaos`, `Purple` | domain Chaos |
| `Order`, `Yellow` | domain Order |
| any set code in the snapshot (`OGN`, `RAD`...) | that set |

Values in the data are matched case-insensitively. Check the exact `cardType` strings in the live snapshot and map the glossary to them (for example `Champion Unit`).

### Matching and scoring

1. Apply filters first. A card that fails any filter is out.
2. If a card number was given, keep only cards with that number (and set, if given). Score 90 for an exact suffix match, 70 when the query had no suffix.
3. Name terms, scored per card (keep the best rule):
   - 100: the normalized query equals the normalized `base` or `cleanName`.
   - 80: every query term is a prefix of some card token.
   - 60: every query term matches the champion or a tag (`Irelia` finds every Irelia card).
   - 0 to 50: fuzzy. For each query term, best token similarity using Damerau-Levenshtein. A term counts as matched when distance is at most 1 for words of 4 to 6 letters and at most 2 for 7 or more. Words under 4 letters need an exact or prefix match. Score = 50 × matched terms / total terms.
4. Final score = name score + number score + 5 per matched filter. Drop cards scoring below 30 when name terms were given.
5. Sort by score, then variant (BASE, AA, ON, SON, ULT, SP, PR), then cards with a price before unpriced ones, then set, then number. (Added in stage 07: with the spec's set-first tie-break, `irelai blade dancer` put an unpriced OPP promo first.) Return the top `limit` with a `why` string for debugging.

### Results shape for the bot

The bot shows each result as `<name> · <disp> · <rar>` with one button per finish in `fin`. Stage 09 owns the buttons.

## Out of scope

Telegram, the watchlist.

## Acceptance checks

Run against the live snapshot. Each query must put the expected card first unless noted:

- [ ] `riven exile sig` gives Riven, The Exile (Signature), RAD · 173*/167.
- [ ] `RAD 173*`, `rad173*` and `RAD · 173*/167` give the same card.
- [ ] `irelai blade dancer` (typo) gives Irelia, Blade Dancer.
- [ ] `ksante` and `K'Sante` return K'Sante cards first.
- [ ] `seraphine leg` returns only Legend cards.
- [ ] `irelia AA` returns only alternate art Irelia cards.
- [ ] `jinx foil red` returns only Fury cards with a Foil price.
- [ ] `irelia U` returns the hint about `type:U` or `rarity:U`.
- [ ] `173` with no set returns every card numbered 173 across sets.
- [ ] Index file for the live snapshot is under 1 MB, and `Search_run` on it takes under 300 ms in Node.
