# STATUS

Update this file at the end of every stage. A stage is `done` only when every acceptance check passed.

| # | Stage | Status | Date | Notes |
|---|---|---|---|---|
| 01 | Repo setup | done | 2026-12-10 | All 4 checks pass. `npm test` exits 0 with 0 tests; push uploaded only `appsscript.json` and the remote shows `Asia/Singapore` (checked by pulling it back); no secrets in `git status`; `drive.file` scope. Spec changes: test script uses globs (Node 21+), `engines` `>=22`, `.claspignore` added. |
| 02 | TCGCSV client | todo | | |
| 03 | Snapshot builder | todo | | |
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

- (03) How TCGplayer marks Ultimate and Special cards. Settle from live data in stage 03.
