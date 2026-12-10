# 04 Apps Script foundation

## Goal

Shared Apps Script pieces every later stage uses, plus a clean reset and install, so nothing from earlier runs remains.

## Depends on

01.

## Scope

### `Config.gs`

- `Config.get(name)` and `Config.set(name, value)` wrap Script Properties.
- `Config.require(name)` throws a clear error naming the missing property (never its value).
- `Config.SECRET_KEYS = ['INGEST_SECRET', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']`.
- Constants: `SCHEMA_VERSION = 1`, tab names (`latest`, `history`, `chart`, `watchlist`, `outbox`, `log`), Drive file names from `00-overview.md`.

### `Log.gs`

- `Log.info(stage, msg)`, `Log.warn(...)`, `Log.error(...)` append to the `log` tab and to `console`.
- Before writing, the message passes through `Log.redact`, which replaces any current secret value with `[redacted]`.
- When the tab passes 2,000 rows, delete the oldest 500.

### `Lock.gs`

- `withLock(name, fn, waitMs)`: take `LockService.getScriptLock()`, wait up to `waitMs` (default 20 s), run `fn`, always release. If the lock is not acquired, log a warning and return `{ ok: false, reason: 'busy' }`.

### `Setup.gs`

- `resetAll()`:
  1. Delete every project trigger.
  2. Delete every Script Property except `Config.SECRET_KEYS`.
  3. Trash the Drive files this script created (IDs from properties, plus any file in Drive named as in `00-overview.md` that this script can see).
     All Drive access uses the Advanced Drive service (`Drive`, v3, enabled in `appsscript.json`). `DriveApp` search needs the full `drive` or `drive.readonly` scope; the Drive API with `drive.file` lists exactly the files this script created.
  4. Delete the tabs listed in `Config` if present. If that would leave zero tabs, insert a blank tab named `_` first.
  5. If `TELEGRAM_BOT_TOKEN` is set, call `deleteWebhook` with `drop_pending_updates=true`, so no old update is replayed.
  6. Log what was removed.
- `install()`:
  1. Check `INGEST_SECRET`, `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` exist. Stop with a clear message if not.
  2. Call `resetAll()`.
  3. Create the tabs with frozen header rows:
     - `latest`: key, label, set, number, name, rarity, type, variant, finish, market, low, mid, high, productId, url, stamp
     - `history`: date, key, market
     - `watchlist`: productId, finish, addedBy, addedAt, baselinePrice, lastAlertPrice, status
     - `outbox`: id, createdAt, chatId, text, replyMarkup, notBefore, attempts, status, lastError
     - `log`: time, stage, level, message
     - `chart`: layout only (filled in stage 05)
  4. Set `SCHEMA_VERSION`, `ALERT_PCT` = `5`.
  5. Create exactly one time trigger: `tick` every minute.
  6. Delete the `_` tab if it exists.
- `tick()` exists as a stub that only logs, until stage 08.
- Running `install()` twice gives the same end state.

## Out of scope

`doPost`, Drive file writing, Telegram calls other than `deleteWebhook`.

## Acceptance checks

- [ ] After `install()`: exactly one trigger, the six tabs with the headers above, `SCHEMA_VERSION` = `1`, `ALERT_PCT` = `5`, and the three secret properties untouched.
- [ ] Running `install()` again leaves the same trigger count, tabs and properties.
- [ ] `Log.info('test', <bot token>)` writes `[redacted]` in the `log` tab.
- [ ] `withLock` returns `busy` when a second execution holds the lock (test by running two functions from two editor tabs).
- [ ] Removing `TELEGRAM_CHAT_ID` makes `install()` stop with a message naming the property and no other change.
