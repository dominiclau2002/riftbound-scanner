# STATUS

Update this file at the end of every stage. A stage is `done` only when every acceptance check passed.

| # | Stage | Status | Date | Notes |
|---|---|---|---|---|
| 01 | Repo setup | done | 2026-12-10 | All 4 checks pass. `npm test` exits 0 with 0 tests; push uploaded only `appsscript.json` and the remote shows `Asia/Singapore` (checked by pulling it back); no secrets in `git status`; `drive.file` scope. Spec changes: test script uses globs (Node 21+), `engines` `>=22`, `.claspignore` added. |
| 02 | TCGCSV client | done | 2026-12-10 | 14 unit tests pass (UA on every call, gaps >= minGapMs even for concurrent calls, 401/403/429 throttled with 1 call, 503 retries once after 5 s, 101st request = budget, generic UAs rejected). Live smoke: stamp `2026-12-09T20:06:35+0000`, 15 groups in category 89, 2 requests. Also treats a missing `results` array as `bad_payload`. |
| 03 | Snapshot builder | done | 2026-12-10 | 15 unit tests pass (fixture built from live TCGCSV records 724654/724655, real prices). Live survey (stamp `2026-12-09T20:06:35+0000`, 32 requests): 1,899 products, 1,812 cards, 15 sets; parse warnings 0 (0.00%); unpriced cards 47 (2.59%, OPP Best Of/Prize Wall + 2 serial-numbered T1); validation problems 0. Variant counts: BASE 1247, PR 244, AA 136, ON 107, SON 65, SP 11, ULT 2. Spec changed (agreed in session): number `prefix` + runes/tokens/T1/SP forms, display = `setCode · raw`, ULT/SP rules, suffix rules need a total, unpriced cards are a warning (problem only above 10%), all trailing name tags stripped. Non-standard number formats listed below. `glossary.md`: every (unverified) value settled from the survey. |
| 04 | Apps Script foundation | todo | | |
| 05 | Ingest endpoint | todo | | |
| 06 | Sync workflow | todo | | |
| 07 | Search engine | todo | | |
| 08 | Telegram and tick | todo | | |
| 09 | Commands and watchlist | todo | | |
| 10 | Alerts | todo | | |
| 11 | End to end and README | todo | | |

## Open questions

Record anything a stage could not settle here, with the stage number.

- (03) Settled: Ultimate = `(Ultimate)` name tag; Special = `SP` number prefix. Both rarity `Showcase`.
- (03) Settled: name tags `A`/`B` are Origins rune variants (`007a/298` → AA, `007b/298` Promo → PR). Rarity `None` is on 12 tokens.
- (03) `Card Type` can be `;`-joined (`Unit;Token`) or `Signature Unit/Spell/Gear`. Snapshot keeps the raw string; stage 07 decides how to split it.

## Card number formats (stage 03)

Every format in live data that does not fit `<digits><suffix>/<digits>`, all parsed by the stage 03 rules (0 left as raw):

| Format | Example | Where | Count | Parsed as |
|---|---|---|---|---|
| Rune | `R04`, `R04a`, `R04b`, `R04c` | GRFT, RAD, VEN, UNL, SFD | 84 | prefix `R`, base, suffix, no total |
| Token | `T01` | SFD | 3 | prefix `T`, base, no total |
| Double-sided token | `T02 // T05` | RAD, VEN, UNL, SFD, OPP, PR | 26 | first side only, `raw` keeps both |
| Special | `SP4/005` | RAD, VEN | 11 | prefix `SP`, base, total |
| T1 bundle | `T1A 001/005`, `T1S 001/005` | T12025 | 15 | prefix `T1A`/`T1S`, base, total |
