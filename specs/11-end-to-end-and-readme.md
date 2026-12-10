# 11 End to end and README

## Goal

Prove the whole system works on a clean install, drill the failure cases and write the README.

## Depends on

All earlier stages.

## Scope

### Clean install run

1. Run `install()` in Apps Script. Confirm one trigger, the tabs and the properties from stage 04.
2. Deploy a new web app version. Confirm `WEBAPP_URL` in GitHub points at it.
3. Run the `sync` workflow by hand. Confirm `latest`, `history`, the Drive files and the job summary.
4. In the group: `/search`, `/add` two cards, `/list`, `/alert 1`.
5. Edit a copy of the snapshot to move one watched price by 3%, ingest it with a new fake stamp through a test helper, and confirm the alert reaches the group. Then run `install()` again to return to a clean state, and run the workflow once more.

### Failure drills

| Drill | Expected |
|---|---|
| Wrong `INGEST_SECRET` in GitHub | Run fails with `unauthorized`. Zero TCGCSV requests. Sheet unchanged. |
| Web app URL points at an old deployment | Status call still works, so record the deployment version in the `doGet` health reply and compare it in the job log. |
| TCGCSV returns 401 (simulate with a fake client in a test) | Exit 3, snapshot unchanged, next backup run retries. |
| Ingest throws midway (temporary forced error) | `LAST_STAMP` unchanged, retry succeeds, no duplicate history rows. |
| Bot removed from the group | `BOT_BLOCKED=1` set, no send loop, clear log entry. |
| Two triggers running at once | Second one returns `busy`, no double writes. |

### README

Short and practical:

1. What it does, with the architecture diagram from `00-overview.md`.
2. Setup steps in order: Telegram bot, group chat ID, Google Sheet and clasp, Script Properties, `install()`, web app deployment, GitHub secrets and variable, first manual run.
3. Bot commands and filter words.
4. Operations: how to redeploy the web app after code changes, how to reset, where logs are, what each workflow exit code means.
5. Data source credit: prices from TCGplayer through TCGCSV, with links to both and a note that the sheet and alerts are for personal use by the group.

## Out of scope

New features.

## Acceptance checks

- [ ] Every step of the clean install run passes and is recorded in `STATUS.md`.
- [ ] Every failure drill behaves as listed.
- [ ] A person following only the README can set up a second copy from scratch (have the person check this).
- [ ] `npm test` passes. No secret in the repo history (`git log -p | grep` for the token prefix and the ingest secret returns nothing).
