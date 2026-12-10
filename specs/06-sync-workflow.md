# 06 Sync workflow

## Goal

`sync/index.js`, `sync/webapp.js` and `.github/workflows/sync.yml`: the daily job that fetches TCGCSV and hands one snapshot to the ingest endpoint.

## Depends on

02, 03, 05.

## Scope

### `sync/webapp.js`

- `callWebapp(url, body)`: POST JSON, `redirect: "follow"`, 120 s timeout, parse JSON body. Throws if the final status is not 200 or the body is not JSON.
- Retry once after 30 s on a network error or 5xx. Never retry `unauthorized` or `invalid`.

### `sync/index.js` flow

1. Read env: `WEBAPP_URL`, `INGEST_SECRET`, `TCGCSV_USER_AGENT`. Exit 2 with a message naming any that are missing.
2. `status` call. Keep `lastStamp`.
3. `getStamp()` from TCGCSV. If it equals `lastStamp`, print `no new data` and exit 0. This is the normal result for the backup runs.
4. Fetch groups for category 89, then products and prices for each group, one request at a time.
5. `buildSnapshot`, then `validateSnapshot`. On problems, print them and exit 1 without calling ingest.
6. gzip and base64 the snapshot JSON, call `ingest`.
7. Print the summary and `requestCount()`. Write a short GitHub job summary to `$GITHUB_STEP_SUMMARY` (stamp, products, history rows, alerts queued, TCGCSV requests).

Exit codes: `0` success or nothing new, `1` validation or ingest failure, `2` configuration error, `3` TCGCSV `throttled`. On `throttled`, the next scheduled run retries. The job shows as failed so the person can see it.

`--dry-run` flag: build the snapshot, write it to `snapshot.local.json`, skip ingest.

### `.github/workflows/sync.yml`

```yaml
name: sync
on:
  schedule:
    - cron: "23 20 * * *"   # 04:23 SGT, after the TCGCSV update at about 20:00 UTC
    - cron: "23 21 * * *"   # backup
    - cron: "23 23 * * *"   # backup
  workflow_dispatch:
concurrency:
  group: sync
  cancel-in-progress: false
permissions:
  contents: read
jobs:
  sync:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with: { node-version: "24" }
      - run: node sync/index.js
        env:
          WEBAPP_URL: ${{ secrets.WEBAPP_URL }}
          INGEST_SECRET: ${{ secrets.INGEST_SECRET }}
          TCGCSV_USER_AGENT: ${{ vars.TCGCSV_USER_AGENT }}
```

Check the current major versions of `actions/checkout` and `actions/setup-node` at build time and pin to them. Checked 2026-12-10: `checkout` v7.0.1, `setup-node` v7.2.0. Node 24 (LTS, same as local development; Node 20 is end of life and the repo needs Node 22+).

`--dry-run` needs only `TCGCSV_USER_AGENT`: it never calls the web app, so it skips the `status` check and the stamp comparison.

## Out of scope

Anything inside Apps Script.

## Acceptance checks

- [ ] `node sync/index.js --dry-run` locally writes a snapshot that passes validation, with at most 35 TCGCSV requests.
- [ ] Manual `workflow_dispatch` run on a fresh install ingests successfully, and the job summary shows the counts.
- [ ] A second manual run the same day prints `no new data`, exits 0 and makes exactly 1 TCGCSV request.
- [ ] Temporarily setting a wrong `INGEST_SECRET` makes the run fail with `unauthorized` and no TCGCSV product or price requests (status is checked first).
- [ ] The secret never appears in the job log (GitHub masks it, and the code never prints it).
