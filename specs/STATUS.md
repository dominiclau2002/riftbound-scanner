# STATUS

Update this file at the end of every stage. A stage is `done` only when every acceptance check passed.

| # | Stage | Status | Date | Notes |
|---|---|---|---|---|
| 01 | Repo setup | done | 2026-12-10 | All 4 checks pass. `npm test` exits 0 with 0 tests; push uploaded only `appsscript.json` and the remote shows `Asia/Singapore` (checked by pulling it back); no secrets in `git status`; `drive.file` scope. Spec changes: test script uses globs (Node 21+), `engines` `>=22`, `.claspignore` added. 2026-12-10 fix during stage 04: the first Script ID (`1bKNiQ…`) was a standalone project, not bound to the sheet, so `getActiveSpreadsheet()` returned null. `.clasp.json` now uses the sheet's bound project `17CAOQ…`, renamed `riftbound-scanner`. The standalone project and its web app deployment are no longer used. |
| 02 | TCGCSV client | done | 2026-12-10 | 14 unit tests pass (UA on every call, gaps >= minGapMs even for concurrent calls, 401/403/429 throttled with 1 call, 503 retries once after 5 s, 101st request = budget, generic UAs rejected). Live smoke: stamp `2026-12-09T20:06:35+0000`, 15 groups in category 89, 2 requests. Also treats a missing `results` array as `bad_payload`. |
| 03 | Snapshot builder | done | 2026-12-10 | 15 unit tests pass (fixture built from live TCGCSV records 724654/724655, real prices). Live survey (stamp `2026-12-09T20:06:35+0000`, 32 requests): 1,899 products, 1,812 cards, 15 sets; parse warnings 0 (0.00%); unpriced cards 47 (2.59%, OPP Best Of/Prize Wall + 2 serial-numbered T1); validation problems 0. Variant counts: BASE 1247, PR 244, AA 136, ON 107, SON 65, SP 11, ULT 2. Spec changed (agreed in session): number `prefix` + runes/tokens/T1/SP forms, display = `setCode · raw`, ULT/SP rules, suffix rules need a total, unpriced cards are a warning (problem only above 10%), all trailing name tags stripped. Non-standard number formats listed below. `glossary.md`: every (unverified) value settled from the survey. |
| 04 | Apps Script foundation | done | 2026-12-10 | All 5 checks pass in the bound project: (1) 6 tabs with frozen headers, 1 `tick` trigger, `SCHEMA_VERSION`=1, `ALERT_PCT`=5, secrets kept, `deleteWebhook` ok; (2) second `install` removed 1 trigger + 6 tabs and rebuilt the same state; (3) `checkRedact` logged `token is [redacted]`; (4) `checkLockTry` returned `busy` while `checkLockHold` held the lock; (5) without `TELEGRAM_CHAT_ID`, `install` stopped naming it, nothing changed (run by the person). 11 Node tests with fake Apps Script services. Spec change: Drive access via the Advanced Drive service (v3), because `DriveApp.getFilesByName` needs full `drive`. `resetAll` summary goes to the execution log (log tab is gone at that point); `install` repeats it in the new log tab. `tick` stub logs to console only. |
| 05 | Ingest endpoint | done | 2026-12-10 | All 7 checks pass live (`sync/test/ingest-check.js`, code version `2026-12-10.2`, deployment @3, same `/exec` URL): wrong secret → `unauthorized`; fresh `status` → `lastStamp: null`; negative price → `invalid`, `LAST_STAMP` unchanged; `_testFailAfter: history` → `failed`, `LAST_STAMP` unchanged; retry → ok, 1,899 products, 2,424 history rows, 11.8 s round trip; same stamp → `duplicate`, history still 2,424 rows (checked in the sheet); `LAST_STAMP` set. Chart picker shows key and price. 19 Node tests against fakes. Bug found live and fixed: Sheets refuses to delete all non-frozen rows, so leftover history rows are cleared, not deleted. Spec additions: stamp in Drive description protects prev on retry; leftover same-date history rows replaced; `error: "failed"`; `_testFailAfter` test hook. |
| 06 | Sync workflow | done | 2026-12-10 | All 5 checks pass. (1) Local `--dry-run`: 32 TCGCSV requests, 1,899 products, 0 validation problems. (2) After a fresh `install`, manual run 48508790440 on `main` ingested 1,899 products, 2,424 history rows in 25 s; job summary shows the table. (3) Second run 48508917640: `no new data`, exit 0, 1 TCGCSV request. (4) With a dummy `INGEST_SECRET` (restored from `.env` right after), run 48509021981 failed with `status failed: unauthorized` and 0 TCGCSV requests; run 48509120709 confirmed the restore. (5) No run log contains the secret, the dummy secret or the web app URL. 13 Node tests. Workflow pinned to `actions/checkout@v7`, `actions/setup-node@v7`, Node 24. `sync.yml` and the code are on `main` (default branch), which GitHub needs for schedules and manual runs. Fix found while testing: `resetAll` now calls `SpreadsheetApp.flush()` after deleting tabs; without it `install` failed in `insertSheet` once the tabs held real data. |
| 07 | Search engine | done | 2026-12-10 | All 10 checks pass in `apps-script/test/search.test.js` against the live snapshot (1,812 cards): every acceptance query puts the expected card first; index 639 KB; slowest query 32 ms. Spec changes: ties sort by variant (BASE first) and priced cards first, so `irelai blade dancer` gives the regular card, not an unpriced OPP promo; ambiguous single letters are left out of name terms (hint still shown). Index saved as step 4.4 at ingest (`INDEX_FILE_ID`); live Drive check runs with stage 08–10 deployment. |
| 08 | Telegram and tick | todo | | |
| 09 | Commands and watchlist | todo | | |
| 10 | Alerts | todo | | |
| 11 | End to end and README | todo | | |

## Open questions

Record anything a stage could not settle here, with the stage number.

- (03) Settled: Ultimate = `(Ultimate)` name tag; Special = `SP` number prefix. Both rarity `Showcase`.
- (03) Settled: name tags `A`/`B` are Origins rune variants (`007a/298` → AA, `007b/298` Promo → PR). Rarity `None` is on 12 tokens.
- (03) `Card Type` can be `;`-joined (`Unit;Token`) or `Signature Unit/Spell/Gear`. Snapshot keeps the raw string; stage 07 decides how to split it.

- (05) An Apps Script editor tab opened before a `clasp push` saves its old copy over the pushed files (happened twice). Close or reload every editor tab before and after `npm run push`. Redeploy with `npx clasp deploy --deploymentId <id>` to keep the `/exec` URL.

## Card number formats (stage 03)

Every format in live data that does not fit `<digits><suffix>/<digits>`, all parsed by the stage 03 rules (0 left as raw):

| Format | Example | Where | Count | Parsed as |
|---|---|---|---|---|
| Rune | `R04`, `R04a`, `R04b`, `R04c` | GRFT, RAD, VEN, UNL, SFD | 84 | prefix `R`, base, suffix, no total |
| Token | `T01` | SFD | 3 | prefix `T`, base, no total |
| Double-sided token | `T02 // T05` | RAD, VEN, UNL, SFD, OPP, PR | 26 | first side only, `raw` keeps both |
| Special | `SP4/005` | RAD, VEN | 11 | prefix `SP`, base, total |
| T1 bundle | `T1A 001/005`, `T1S 001/005` | T12025 | 15 | prefix `T1A`/`T1S`, base, total |
