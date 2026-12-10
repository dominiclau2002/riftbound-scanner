# 05 Ingest endpoint

## Goal

`doPost` in Apps Script: the only writer of the snapshot, the `latest` and `history` tabs and the chart layout.

## Depends on

03 (snapshot format), 04 (Config, Log, withLock).

## Scope

### Request and response

All requests are `POST` with `Content-Type: application/json`:

```json
{ "secret": "<INGEST_SECRET>", "action": "status" }
{ "secret": "<INGEST_SECRET>", "action": "ingest", "stamp": "...", "gzipBase64": "<gzip of snapshot JSON, base64>" }
```

Responses are JSON from `ContentService` with MIME type JSON:

| Case | Body |
|---|---|
| status | `{ ok: true, lastStamp, schema }` |
| ingest done | `{ ok: true, stamp, products, historyRows, alertsQueued }` |
| same stamp again | `{ ok: true, duplicate: true, stamp }` |
| wrong or missing secret | `{ ok: false, error: "unauthorized" }` |
| bad payload or validation failure | `{ ok: false, error: "invalid", problems: [...] }` |
| lock busy | `{ ok: false, error: "busy" }` |
| unexpected error during ingest | `{ ok: false, error: "failed", message }` (message redacted; nothing committed, see step 7) |

Apps Script web apps answer a POST with a 302 redirect to the result. The script still runs on the POST. The caller follows the redirect to read the body (stage 06).

- Compare the secret in constant time. Never log the request body.
- `doGet` returns `{ ok: true, service: "riftbound", codeVersion: "<CODE_VERSION constant>" }` and nothing else, for a health check. Bump `CODE_VERSION` in `Config.gs` with every deployment, so a stale deployment is easy to spot. The `status` response also includes `codeVersion`.

### Ingest steps (inside `withLock`)

1. Decode base64, gunzip with `Utilities.ungzip`, parse JSON.
2. Check `schema` matches `SCHEMA_VERSION` and `stamp` equals the request `stamp`. Run the same checks as `validateSnapshot` in stage 03 (port the rules, do not import Node code).
3. If `stamp === LAST_STAMP`, return duplicate.
4. Drive, in this order so a failure never leaves the store half-written:
   1. Create a new file `riftbound-snapshot.json` (new file ID) with the JSON.
   2. Trash the file at `PREV_SNAPSHOT_FILE_ID`, rename the current snapshot file to `riftbound-snapshot.prev.json` and store its ID as `PREV_SNAPSHOT_FILE_ID`.
   3. Store the new file ID as `SNAPSHOT_FILE_ID`.

   Each snapshot file stores its stamp in the Drive `description`. If the current snapshot file already has the request's stamp, it was left by an attempt that failed after step 4: trash it instead of rotating it, so `riftbound-snapshot.prev.json` keeps the real previous snapshot. All Drive calls use the Advanced Drive service (stage 04).
5. Rebuild the `latest` tab from the snapshot: one row per product per finish. `key` = `<productId>|<finish>`, `label` = `<name> - <number.display> - <finish>`, cards before sealed products, then by set, number and finish. Recreate the filter.
6. Append to `history`: one row per product per finish with a non-null market price. `date` is the stamp converted to an `Asia/Singapore` date. Rows with that same date already at the end of the tab come from an attempt that failed before step 7: delete them first, so a retry never doubles rows. History therefore holds one row per product per finish per date (TCGCSV updates once a day).
7. Set `LAST_STAMP` last. If any earlier step throws, `LAST_STAMP` keeps its old value, so the next sync retries the whole ingest.
8. Return the summary. `alertsQueued` is `0` until stage 10.

Test hook: a request field `_testFailAfter` (`drive`, `latest` or `history`) throws after that step. It is only reachable with the correct secret and exists for the forced-exception acceptance check.

### `Views.gs`

- `buildChartTab()`: card picker in B1 (data validation from a hidden helper column listing only cards from `latest`), key in B2, a `FILTER` over `history` from A4 and a line chart. Called by `install()` (add the call to stage 04's `install`) and safe to call again.

### Deployment

Person deploys: Deploy > New deployment > Web app, execute as Me, access Anyone. The `/exec` URL becomes the GitHub secret `WEBAPP_URL`. Code changes later need Deploy > Manage deployments > edit > New version, or the URL keeps serving the old code.

## Out of scope

Search index file (stage 07 adds one step after step 4). Alerts (stage 10 adds one step after step 6). The Node side.

## Acceptance checks

- [ ] `curl -L` POST with a wrong secret returns `unauthorized` and changes nothing.
- [ ] POST `status` returns `lastStamp: null` on a fresh install.
- [ ] POST `ingest` with a snapshot built in stage 03 (saved locally) returns `ok`, creates the Drive file, fills `latest` and `history`, and sets `LAST_STAMP`.
- [ ] The same POST again returns `duplicate: true` and the `history` row count does not change.
- [ ] A snapshot with a forced validation problem returns `invalid` and nothing changes, including `LAST_STAMP`.
- [ ] A forced exception between Drive step 4.3 and step 7 leaves `LAST_STAMP` unchanged, and a retry succeeds.
- [ ] Ingest of the full live snapshot finishes in under 60 s (check the execution log).
