# Glossary: Riftbound and its data

Read this file in any stage that parses card data, searches cards or writes text for the group (stages 03, 07, 09, 10). It explains what the terms mean in the game and where each one shows up in the TCGCSV data.

Facts marked **(observed)** were seen in TCGCSV data on 2026-12-10. Facts marked **(unverified)** come from the collector terms the person gave and could not be checked against TCGCSV data. The stage 03 survey (2026-12-10) settled the rest.

## The game in brief

Riftbound is the League of Legends trading card game by Riot Games. Each deck is built around a Legend, a champion card that sets the deck's identity and its domain colors. Players deploy units, including named champions, to fight over Battlefields. TCGplayer sells the cards, and TCGCSV publishes a daily copy of TCGplayer's product and price data under category 89.

## Card names

- Most champion cards are named `<Champion>, <Archetype>`, for example `Irelia, Blade Dancer` or `Riven, The Exile`. The same champion appears on many cards with different archetypes.
- Variant products add a tag in brackets at the end: `Riven, The Exile (Signature)`, `K'Sante, Courageous (Alternate Art)` **(observed)**.
- Non-champion cards have a plain name such as `Brawl` **(observed)**.
- Sealed products are named `<Set> - <Product>`, for example `Radiance - Booster Pack`, and have no card number **(observed)**.
- `cleanName` is TCGplayer's version without punctuation, for example `Riven The Exile Signature` **(observed)**. Collectors often type names without apostrophes (`ksante`), so search must match those.

## Card numbers

- Printed format: `<Set Code> · <Number>/<Set Total>`, for example `RAD · 173*/167`.
- In TCGCSV, `extendedData` `Number` holds only `<Number>/<Set Total>`, for example `173*/167`. The set code comes from the group's `abbreviation` **(observed)**.
- Suffixes on the number **(observed)**:
  - `a`: alternate art, for example `086a/167`
  - `*`: signature overnumbered, for example `173*/167`
  - a number above the set total: overnumbered **(observed)**: all 107 `(Overnumbered)` cards; Signature and Ultimate cards are also above the total
  - `b`: a second variant, usually a promo **(observed)**: 10 cards, 8 with `Rarity` = `Promo`, plus Lee Sin `151b/298` (Rare) and Mel `069b/166` (Epic), both in the OPP promo set. Origins runes use `a`/`b` too: `007a/298` `Fury Rune (A)`, `007b/298` `Fury Rune (B)`.
- Other formats **(observed)**, all parsed in stage 03 (see `STATUS.md`):
  - Runes: `R01` to `R06`, with art variants `R01a`, `R01b`, `R01c` (GRFT, RAD, VEN, UNL, SFD)
  - Tokens: `T01`, and double-sided tokens `T02 // T05`
  - Special cards: `SP4/005`, `SP3/006`
  - T1 bundle cards: `T1A 001/005` (Player Bundle), `T1S 001/005` (Signature Edition Bundle)

## Sets seen in TCGCSV (observed)

| Code | Name |
|---|---|
| OGN | Origins |
| OGS | Origins: Proving Grounds |
| SFD | Spiritforged |
| UNL | Unleashed |
| VEN | Vendetta |
| RAD | Radiance |
| LGC | Legacy |
| JDG | Riftbound Judge Promotional Cards |
| GRFT | Gift of the Rift Bundle |
| RXK/DA | Riftbound x K/DA: Couture Collection |
| T12025 | T1 2025 Worlds Champion Bundles |
| OPP | Riftbound Organized Play Promotional Cards |
| RWB | Riftbound Worlds Bundle 2025 |
| PR | Riftbound Promotional Cards |
| SGN | Secret Garden |

Always read set codes from the groups endpoint. Do not hard-code this list, because new sets appear.

## Card types

| Term | Short forms | Meaning | Data field |
|---|---|---|---|
| Legend | `L`, `Leg` | The central champion card that defines a deck's identity and domains | `Card Type` = `Legend` **(observed)** |
| Champion Unit | `Champ`, `CU` | A named champion permanent deployed to Battlefields. Called a "Side Champ" when the set has no matching Legend | `Card Type` = `Champion Unit` **(observed)** |
| Unit | `U` | A standard creature permanent | `Card Type` = `Unit` **(observed)** |
| Spell | `S` | A one-time effect played from hand, then put in the Trash | `Card Type` = `Spell` **(observed)** |
| Gear / Equipment | `Gear`, `Equip` | Support cards that stay in play or attach to Units | `Card Type` = `Gear` **(observed)** |
| Battlefield | `BF` | A location card in the center that players fight to conquer | `Card Type` = `Battlefield` **(observed)** |
| Rune | `R` | A resource card from the separate 12-card Rune Deck that makes Energy and Power | `Card Type` = `Rune` **(observed)** |
| Token | `T` | A non-deck card created by effects during play | `Card Type` contains `Token` **(observed)** |

`Card Type` can hold more than one type joined with `;`, mostly on tokens: `Unit;Token`, `Gear;Token`, `Unit;Gear;Token`, `Battlefield;Token` **(observed)**. There are also `Signature Unit`, `Signature Spell` and `Signature Gear` (64 cards) **(observed)**. The snapshot keeps `cardType` as the raw string; stage 07 decides how to split it for search.

## Rarities and finishes

| Term | Short forms | Meaning | Data |
|---|---|---|---|
| Common | `C` | Circle gem, bronze border | `Rarity` = `Common` **(observed)** |
| Uncommon | `U`, `UC` | Triangle gem, silver border. Includes standard Battlefields | `Rarity` = `Uncommon` **(observed)**; 78 of 86 Battlefields are Uncommon |
| Rare | `R` | Square or diamond gem, gold frame, foil. Includes standard Legends | `Rarity` = `Rare` **(observed)**; standard Legends are Rare (78), others are Showcase or Promo |
| Epic | `E`, `EP` | Pentagon gem, minimal gold frame, foil | `Rarity` = `Epic` **(observed)** |
| Foil | `F` | Shiny metallic finish. Used as a suffix: `CF` Common Foil, `UF` Uncommon Foil. Rares and Epics are foil by default | Price `subTypeName` = `Foil`, otherwise `Normal` **(observed)**. Most Rares (295) and Epics (173) are priced only as Foil; a few (15 Rare, 8 Epic) only as Normal |
| None | | Rarity on some tokens | `Rarity` = `None` (12 cards) **(observed)** |

## Collector and showcase terms

| Term | Short forms | Meaning | How to detect in data |
|---|---|---|---|
| Showcase | `SC` | Riot's label covering Alternate Art and Overnumbered collector variants | `Rarity` = `Showcase` **(observed)** |
| Alternate Art | `AA`, `Alt` | Different artwork, often a League of Legends skin, inside the base numbering. `a` suffix and hexagon gem | `a` suffix or `(Alternate Art)` tag **(observed)** |
| Overnumbered | `ON` | Ultra-rare full-art chase cards numbered past the set total, with cold foil and spot UV | number above set total, `(Overnumbered)` tag **(observed)** |
| Signature Overnumbered | `SON`, `Sig` | Rarest overnumbered tier, about 1 in 10 of them, gold-foil artist signature and `*` in the number | `*` suffix or `(Signature)` tag **(observed)** |
| Ultimate | `ULT` | Pack chase tier rarer than 1 in 1,000 packs, starting with Baron Nashor in Unleashed | `(Ultimate)` tag only; `Rarity` = `Showcase`, number above set total **(observed)**: Baron Nashor `UNL 238/219`, Packed Amphitheater `RAD 184/167` |
| Special | `SP` | Crossover or skin-line collector cards with their own `SP` sub-code, such as Crystal Rose cards in Vendetta | `SP` number prefix, `Rarity` = `Showcase` **(observed)**: VEN `SP1/006` to `SP6/006`, RAD K/DA `SP1/005` to `SP5/005`. TCGplayer names do not mention Crystal Rose. |
| Promo | `P`, `PR` | Event cards stamped `PROMO`, or marked with a `b` suffix or `P` code | `Rarity` = `Promo` **(observed)**; `b` suffix mostly promo **(observed)**; no `P` number code in TCGCSV **(observed)** |
| Champion Card | `Champ Promo` | Prize cards for regional tournament winners | `(Champion)` tag in OPP, `Rarity` = `Promo` (7 cards) **(observed)** |

## Domains (colors)

A card can have more than one domain. TCGCSV joins them with `;`, for example `Calm;Chaos` **(observed)**.

| Domain | Color | Play style |
|---|---|---|
| Fury | Red | Aggressive, damage |
| Calm | Green | Defense, healing, board control |
| Mind | Blue | Card draw, spells, tactics |
| Body | Orange | Stat boosts, combat, ramp |
| Chaos | Purple | Disruption, tricks, unpredictable effects |
| Order | Yellow | Tokens, swarm, synergy |

## Other extendedData fields (observed)

`Description` (rules text), `Flavor Text`, `Energy Cost`, `Power Cost`, `Might`, `Tag` (champion or keyword tags, `;`-separated). Keep them all in the snapshot, as stage 03 says.

## Ambiguous short forms

Several letters mean two things, so bare use in search must not guess (stage 07):

- `U`: Unit or Uncommon
- `R`: Rare, Rune, or Red when someone means Fury
- `C`: Common, also not to be confused with `CU`
- `P`: Promo
- `S`: Spell
- `T`: Token
- `L`: Legend
- `E`: Epic
