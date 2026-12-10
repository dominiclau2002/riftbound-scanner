# 03 Snapshot builder

## Goal

`sync/snapshot.js`: turn raw TCGCSV groups, products and prices into one snapshot object with parsed and derived fields. Pure functions only, no network.

## Depends on

02 (raw object shapes only).

## Scope

### Exports

```js
export const SNAPSHOT_SCHEMA = 1;
export function buildSnapshot({ stamp, fetchedAt, categoryId, groups, productsByGroup, pricesByGroup })
export function parseNumber(raw)          // see below
export function splitName(name)           // see below
export function deriveVariantClass(p)     // see below
export function validateSnapshot(snap)    // returns array of problems, empty when valid
```

### Snapshot format

```json
{
  "schema": 1,
  "stamp": "2026-12-09T20:06:35+0000",
  "fetchedAt": "2026-12-09T20:23:40.120Z",
  "categoryId": 89,
  "groups": [{ "groupId": 24819, "name": "Radiance", "setCode": "RAD", "modifiedOn": "..." }],
  "products": [{
    "productId": 724654,
    "groupId": 24819,
    "setCode": "RAD",
    "name": "Riven, The Exile (Signature)",
    "cleanName": "Riven The Exile Signature",
    "baseName": "Riven, The Exile",
    "nameTag": "Signature",
    "champion": "Riven",
    "archetype": "The Exile",
    "isCard": true,
    "number": { "raw": "173*/167", "base": "173", "suffix": "*", "total": "167", "display": "RAD · 173*/167" },
    "rarity": "Showcase",
    "cardType": "Legend",
    "domains": ["Calm", "Chaos"],
    "tags": ["Riven"],
    "description": "Units you play to battlefields you control enter ready.",
    "variantClass": "SON",
    "url": "https://www.tcgplayer.com/product/724654/...",
    "imageUrl": "https://tcgplayer-cdn.tcgplayer.com/product/724654_200w.jpg",
    "finishes": {
      "Foil": { "market": 41.2, "low": 38.0, "mid": 44.0, "high": 60.0, "directLow": null }
    }
  }]
}
```

Fields that TCGCSV does not supply are `null`, never omitted. Keep every `extendedData` entry that is not mapped above in `extra: { "<name>": "<value>" }` so no source data is lost (for example `Energy Cost`, `Might`, `Power Cost`, `Flavor Text`).

### Parsing rules

- `setCode`: group `abbreviation`. If empty, `null`.
- `splitName(name)`:
  - `nameTag`: text inside a trailing `( ... )`, for example `Signature`, `Alternate Art`, `Overnumbered`. Else `null`.
  - `baseName`: name without the trailing parenthetical, trimmed.
  - If `baseName` contains a comma: `champion` is the text before the first comma, `archetype` the rest, both trimmed. Example: `Irelia, Blade Dancer` gives `Irelia` and `Blade Dancer`. Else both `null`.
  - Sealed products have names like `Radiance - Booster Pack`. They have no `Number` and get `isCard: false`.
- `parseNumber(raw)`: match `^(\d+)([a-z*]*)\/(\d+)$` (case-insensitive). Examples: `001/167`, `086a/167`, `173*/167`. Keep leading zeros in `base`. If no match, return `{ raw, base: null, suffix: null, total: null, display: raw }` and count it as a parse warning.
- `display`: `"<setCode> · <base><suffix>/<total>"`, with a middle dot and spaces, matching how collectors write it.
- `domains` and `tags`: split the source value on `;`, trim, drop empties.
- `isCard`: true when the product has a `Number` entry.
- `finishes`: one key per `subTypeName` in prices. `market` from `marketPrice`, `low` from `lowPrice`, `mid` from `midPrice`, `high` from `highPrice`, `directLow` from `directLowPrice`.

### Variant class

`deriveVariantClass(p)` returns the first rule that matches:

| Class | Rule |
|---|---|
| `SON` | suffix contains `*`, or `nameTag` is `Signature` |
| `AA` | suffix contains `a`, or `nameTag` is `Alternate Art` |
| `PR` | suffix contains `b`, or rarity is `Promo` |
| `ON` | `base` and `total` are numbers and `base > total` |
| `BASE` | any other card |
| `null` | not a card |

Ultimate (`ULT`) and Special (`SP`) are not yet mapped. Before closing this stage, run `node sync/test/survey.js` (live, at most 32 requests) that prints every distinct `rarity`, `nameTag`, number suffix and set code, plus the products whose number failed to parse. Add rules for `ULT` and `SP` to the table above from what the survey shows, and record the survey output summary in `STATUS.md`.

### Validation

`validateSnapshot` flags: no products; duplicate `productId`; a card with no finishes; a price that is negative or not a number; schema mismatch. A snapshot with problems must not be sent to ingest.

## Out of scope

Network calls, search normalization (stage 07).

## Acceptance checks

- [ ] Fixture test with the two products in `sync/test/fixtures/riven-seraphine.json` (copied from the person's example) produces exactly the fields shown above, including `display` `RAD · 173*/167` and `RAD · 174*/167`, `domains` `["Mind","Order"]` for Seraphine and `variantClass` `SON` for both.
- [ ] Unit tests for `splitName` cover: `Irelia, Blade Dancer`; `Riven, The Exile`; `K'Sante, Courageous (Alternate Art)`; `Brawl`; `Radiance - Booster Pack`.
- [ ] Unit tests for `parseNumber` cover `001/167`, `086a/167`, `173*/167` and an unparseable value.
- [ ] Survey run done, `ULT` and `SP` rules added or recorded as not present, summary in `STATUS.md`.
- [ ] Building the full live snapshot gives zero validation problems and fewer than 1% parse warnings among cards.
