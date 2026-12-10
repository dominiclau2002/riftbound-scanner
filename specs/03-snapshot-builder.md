# 03 Snapshot builder

## Goal

`sync/snapshot.js`: turn raw TCGCSV groups, products and prices into one snapshot object with parsed and derived fields. Pure functions only, no network.

## Depends on

02 (raw object shapes only).

## Scope

### Exports

```js
export const SNAPSHOT_SCHEMA = 1;
export function buildSnapshot({ stamp, fetchedAt, categoryId, groups, productsByGroup, pricesByGroup, onWarning })
// onWarning({ productId, kind: 'number' | 'unpriced', message }) is optional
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
    "number": { "raw": "173*/167", "prefix": null, "base": "173", "suffix": "*", "total": "167", "display": "RAD · 173*/167" },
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
  - `nameTag`: the text of every trailing `( ... )` group, in order, joined with `, `. Examples: `Signature`, `Alternate Art`, `Overnumbered`; `Kai'Sa, Daughter of the Void (Metal) (Best Of)` gives `Metal, Best Of`. Else `null`.
  - `baseName`: name without any trailing parenthetical groups, trimmed.
  - If `baseName` contains a comma: `champion` is the text before the first comma, `archetype` the rest, both trimmed. Example: `Irelia, Blade Dancer` gives `Irelia` and `Blade Dancer`. Else both `null`.
  - Sealed products have names like `Radiance - Booster Pack`. They have no `Number` and get `isCard: false`.
- `parseNumber(raw)` returns `{ raw, prefix, base, suffix, total, display }`. It matches `^(?:([A-Z0-9]+) +)?([A-Z]*)(\d+)([a-z*]*)(?:\/(\d+))?$` (case-insensitive) against the first side of the value (text before ` // `, for double-sided tokens). `prefix` joins the set-style word and the letters before the digits with a space, or is `null`. `total` is `null` when there is no `/total`. Keep leading zeros in `base`. `display` is `raw`. Live forms seen in the stage 03 survey:
  - `001/167`, `086a/167`, `173*/167`: prefix `null`
  - `SP4/005` (Special): prefix `SP`, base `4`, total `005`
  - `T1A 001/005` (T1 bundle): prefix `T1A`
  - `R04`, `R04a` (runes): prefix `R`, total `null`
  - `T01`, `T02 // T05` (tokens): prefix `T`, base from the first side, total `null`
  If nothing matches, return `{ raw, prefix: null, base: null, suffix: null, total: null, display: raw }` and count it as a parse warning.
- `display` on a card: `"<setCode> · <raw>"`, with a middle dot and spaces, matching how collectors write it (`RAD · 173*/167`). Just `raw` when `setCode` is `null`.
- `domains` and `tags`: split the source value on `;`, trim, drop empties.
- `isCard`: true when the product has a `Number` entry.
- `finishes`: one key per `subTypeName` in prices. `market` from `marketPrice`, `low` from `lowPrice`, `mid` from `midPrice`, `high` from `highPrice`, `directLow` from `directLowPrice`.

### Variant class

`deriveVariantClass(p)` returns the first rule that matches:

| Class | Rule |
|---|---|
| `SON` | suffix contains `*`, or a `nameTag` part is `Signature` |
| `AA` | `total` is set and suffix contains `a`, or a `nameTag` part is `Alternate Art` |
| `ULT` | a `nameTag` part is `Ultimate` |
| `SP` | `prefix` is `SP` |
| `PR` | `total` is set and suffix contains `b`, or rarity is `Promo` |
| `ON` | `base` and `total` are numbers and `base > total` |
| `BASE` | any other card |
| `null` | not a card |

A "`nameTag` part" is one of the `, `-joined trailing tags. The letter-suffix rules need a `total`, so rune art variants such as `R04b` stay `BASE` instead of becoming promos.

`ULT` and `SP` were added from the stage 03 survey (2026-12-10). Ultimate cards are marked only by the `(Ultimate)` name tag (rarity `Showcase`, numbers above the set total). Special cards have the `SP` number prefix (rarity `Showcase`). To re-check after new sets, run `node sync/test/survey.js` (live, at most 32 requests) that prints every distinct `rarity`, `nameTag`, number suffix and set code, plus the products whose number failed to parse and the variant class counts. Add rules for any new variant marker to the table above, and record the survey output summary in `STATUS.md`.

### Validation

`validateSnapshot` flags: no products; duplicate `productId`; more than 10% of cards with no finishes (a sign the price fetch broke); a price that is negative or not a number; schema mismatch. A snapshot with problems must not be sent to ingest.

A card with no finishes on its own is normal: TCGplayer has no price for some promos and serial-numbered cards (47 of 1,812 cards in the survey). It stays in the snapshot with `finishes: {}`, and `buildSnapshot` reports it as an `unpriced` warning through `onWarning`, separate from the `number` parse warnings.

## Out of scope

Network calls, search normalization (stage 07).

## Acceptance checks

- [ ] Fixture test with the two products in `sync/test/fixtures/riven-seraphine.json` (copied from the person's example) produces exactly the fields shown above, including `display` `RAD · 173*/167` and `RAD · 174*/167`, `domains` `["Mind","Order"]` for Seraphine and `variantClass` `SON` for both.
- [ ] Unit tests for `splitName` cover: `Irelia, Blade Dancer`; `Riven, The Exile`; `K'Sante, Courageous (Alternate Art)`; `Brawl`; `Radiance - Booster Pack`.
- [ ] Unit tests for `parseNumber` cover `001/167`, `086a/167`, `173*/167` and an unparseable value.
- [ ] Survey run done, `ULT` and `SP` rules added or recorded as not present, summary in `STATUS.md`.
- [ ] Building the full live snapshot gives zero validation problems. Every card number format that does not fit `<digits><suffix>/<digits>` (for example rune numbers like `R01c`, see `glossary.md`) is listed in `STATUS.md` and either parsed by an added rule or kept as `raw` with a stated reason.
- [ ] Every value marked **(unverified)** in `glossary.md` that the survey can settle is updated to **(observed)** or corrected.
