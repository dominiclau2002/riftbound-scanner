# 13 Card images

**Status: disabled** (`Config.IMAGES_ENABLED = false` in `apps-script/Config.gs`) until the source allows requests from Apps Script. The code stays.

## Goal

Show the card art in the bot (and the sheet's chart tab), using the free Nine-Tailed Fox card API, without loading that site.

## Depends on

07 (index), 09 (commands, buttons), 12 (relay, immediate replies), 05 (`buildChartTab`).

## What the source offers (checked 2026-12-10)

Docs: https://ninetailedfox.gg/api-docs. Terms: https://ninetailedfox.gg/bot/terms.

| Item | Fact |
|---|---|
| Endpoint | `GET https://api.ninetailedfox.gg/card/{name}`, no key, JSON |
| Lookup | Exact full name without the comma: `Ahri Alluring` works, `Ahri` and `ahri-alluring-ogn-066` give 404. `K'Sante Courageous` and `KSante Courageous` both work |
| Result | Every printing of that name: `set`, `number`, `rarity`, `slug`, `url`, `image_path`, text fields. No TCGplayer ID, no price, no finish |
| Variants | Alternate art `030a`, Special `SP4`, overnumbered `168`. Signature keeps `*` for some sets (OGN `301*`) and is missing for others (RAD lists `173` only), so a signature card matches only a row with `*` |
| Legends | Listed under the archetype alone: `The Exile`, `Loose Cannon`, `Blade Dancer` (`Riven The Exile` is 404) |
| Image URL | **Docs are wrong**: `https://images.ninetailedfox.gg/{image_path}` is 404; the working URL is `https://images.ninetailedfox.gg/images/{image_path}` (as on the site's own card pages) |
| Image | WebP, 1030×1438, about 90 KB, `cache-control: max-age=14400`, Cloudflare |
| Limits | No rate limit or caching rule published. Terms: lawful card-lookup use only, no bypassing rate limits, no abuse of the API or its infrastructure; may change or stop without notice |
| Rights | Unofficial fan site; card art and names are Riot Games IP |

The TCGplayer image already in the snapshot (`imageUrl`, `…/product/<id>_200w.jpg`) answers 403 to plain requests, so it is a fallback at best.

Numbers: 1,812 cards, 1,120 distinct names (115 runes and tokens, 65 signature cards).

## Scope

### Mapping (lazy, cached, polite)

- `Images.gs` (pure parts tested in Node): `Images_lookupNames(card)` = archetype then full name for Legends, full name then archetype otherwise (normalized, lowercase works); `Images_pick(card, rows)` needs an exact match on set, prefix, number and suffix including `*`, else no image.
- A card's image is looked up the first time the bot needs it, never in bulk: at most one API request per name, at least 1 s apart. (`UrlFetchApp` has no timeout setting; an unreachable API returns at once and nothing is recorded.) The result (image URL or "none") is stored in a Drive file `riftbound-images.json` keyed by `productId`, plus `CacheService`. "None" is retried after 7 days.
- Apps Script makes these requests (the TCGCSV rule does not apply to this site). User-Agent cannot be set from Apps Script; requests are rare and cached.

### Bot

- `/price <query>`: the top result is sent with `sendPhoto` (URL) and the prices as caption; the other results as text.
- `/search` and `/add`: each result row gets a `🖼` button (`i:<productId>`). Pressing it sends that card's image with its name and number as caption. No image: answer "No image for this card".
- After the first send, keep Telegram's `file_id` per image and reuse it, so Telegram never fetches the same URL twice.
- Alerts stay text only.

### Sheet

- `chart` tab: the picked card's image next to the chart (`=IMAGE(url)` from a helper cell filled at ingest for cards already mapped).

## Out of scope

Bulk download or re-hosting of images. Images for sealed products.

## Live finding (2026-12-10)

From Apps Script every API request gets HTTP 403 with Cloudflare's "Just a moment..." bot challenge (requests from a home connection get 200). Images therefore do not work from the bot. The bot does not route around the challenge (their terms forbid bypassing access controls); it logs the refusal and pauses lookups for 6 hours. Options: the site owner allowlists or offers an API key, or another image source.

## Open questions

Settled while building: 4 (signature `*` kept for some sets; exact match only), 5 (Legends use the archetype). Settled live: 2 (Telegram `sendPhoto` shows the WebP URL as a photo). Still open: 1, 3.

### List

1. Ask the site owner (https://ninetailedfox.gg/contact) whether a small private group bot may use the API and images, and at what rate.
2. Telegram `sendPhoto` with a WebP URL: confirm it renders as a photo (else send as document, or convert).
3. Google Sheets `=IMAGE()` with WebP: confirm it renders.
4. Signature cards: find whether the API has any marker for `*` cards (or ask the owner); otherwise they show no image.
5. Why `Riven The Exile` is 404 (name spelling on the site).

## Acceptance checks

- [ ] Unit tests: name building, matching for base, `a`, `SP`, overnumbered, and the signature ambiguity (no image, never a wrong one).
- [ ] `/price riven exile sig` and `/price jinx demolitionist` reply with the right card image or no image, never another printing's image.
- [ ] Pressing `🖼` twice for the same card makes one API request and one image fetch by Telegram (second send uses `file_id`).
- [ ] With the API down, replies still arrive as text within 5 s.
- [ ] Over a day of normal use, the log shows fewer than 50 API requests.
