# 16 Worker sync trigger and daily post

## Goal

- The daily sync starts on time. GitHub's own `schedule` was dropped three times on 2026-12-10 and ran 11+ hours late on 2026-12-12 (run 48964072534 at 10:36 UTC for a 20:23 UTC slot). A Cloudflare Worker Cron Trigger starts the workflow instead.
- After every successful ingest, each chat with a watchlist gets the `/daily` view on its own, so nobody has to ask for it.

## Depends on

06 (sync workflow), 10 (alerts at ingest), 12 (relay Worker), 14 (allowlist), 15 (`/daily`).

## Scope

### Worker Cron Trigger (`worker/`)

- `wrangler.toml` gets `[triggers] crons = ["23 20 * * *", "23 21 * * *", "23 23 * * *"]`, the same UTC slots as `sync.yml` (04:23, 05:23, 07:23 SGT). The later two are backups for a late TCGCSV update. They cost 1 TCGCSV request each when there is nothing new (stage 06 rule).
- `relay.js` gets a `scheduled(event, env, ctx)` handler. It sends one request:
  `POST https://api.github.com/repos/dominiclau2002/riftbound-scanner/actions/workflows/sync.yml/dispatches` with body `{"ref":"main"}` and headers `Authorization: Bearer <GH_DISPATCH_TOKEN>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: riftbound-relay`.
- GitHub answers `204` on success. On any other answer, or a network error, the Worker retries once after 60 s. Then it logs one line with the cron, the status and at most 200 characters of the response body (never the token). It throws, so the Cloudflare dashboard marks the invocation as failed.
- No new behaviour for `fetch` (the Telegram relay is unchanged).
- New Worker secret `GH_DISPATCH_TOKEN`: a **fine-grained** GitHub personal access token scoped to **only** this repository, with **Actions: Read and write** (no other permission). Expires after 1 year at most. The person creates it in GitHub settings and puts it in `.env`. `deploy.sh` sets it with `wrangler secret put`, like the others. It is never written in `wrangler.toml`, code, logs or commits.
- The Worker never calls TCGCSV (`CLAUDE.md` hard rule). It only asks GitHub to start the workflow. The TCGCSV requests still come from Actions.

### `sync.yml`

- Keep the `schedule` block as a fallback, and add a comment saying the Worker is the main trigger. The `sync` concurrency group already queues a second run. A late GitHub run then prints `no new data` and costs 1 TCGCSV request. `workflow_dispatch` is already there and is what the Worker calls.

### Daily post at ingest (`Ingest.gs`, `Daily.gs`)

- New ingest step 6.6, after alerts (6.5) and before the commit point. For each chat that is on the allowlist and has at least one watchlist row, queue one outbox message with the `/daily` text for that chat (`Daily_format(Daily_rank(rows, newIndex), ...)` plus the source line). It uses the index built in step 4 and the watchlist as alerts left it (statuses updated).
- Skipped when the new index has no `prevStamp` (first ingest: there is nothing to compare yet).
- Order in the chat: the alert message (if any) comes first, then the daily post (both go through the outbox, in queue order).
- Never blocks a data update: an error is logged (`daily`, level error) and the ingest continues, like 6.5.
- A duplicate stamp returns at step 3, so it posts nothing. A failed ingest stops before 6.5, so a retry posts once.
- `Config.DAILY_POST_ENABLED` (code constant, default `true`) turns it off without removing code, like `IMAGES_ENABLED`.
- The ingest response gets `dailyQueued` (number of messages). `sync/index.js` adds it to the `ingested …` line and the job summary.
- The header of the posted message reads `<b>Daily change</b> · <date> vs <prev date>`, the same as `/daily`. The last line before the source line adds `/daily any time · /alerts for alert prices`.

## Out of scope

- Moving the sync off GitHub Actions. TCGCSV traffic stays in Actions.
- A per-chat on/off command for the daily post (later stage if wanted).
- Changing what `/daily` shows.

## Acceptance checks

- [ ] Node test: `scheduled()` with a fake `fetch` sends exactly one POST to the dispatches URL with `{"ref":"main"}`, the bearer token and the four headers. On `204` it makes no second call.
- [ ] Node test: on a `500` it retries once, then throws, and the logged line contains the status but not the token.
- [ ] Node test: the relay `fetch` handler still answers 403 without the secret header (no regression).
- [ ] Node test: an ingest with a previous day queues one daily message per allowed chat with a watchlist, after the alert message, and none for a chat with an empty watchlist or a chat not on the allowlist.
- [ ] Node test: first ingest (`prevStamp` null) queues no daily post. A duplicate stamp queues nothing. An error inside the daily step still sets `LAST_STAMP`.
- [ ] Node test: `DAILY_POST_ENABLED = false` queues no daily post.
- [ ] `npm test` passes (worker tests included in the `test` script).
- [ ] Live: `wrangler deploy` shows the 3 crons. Running the trigger once (`wrangler dev --test-scheduled`, or the dashboard's "Trigger" button) starts a `workflow_dispatch` run on `main`.
- [ ] Live: at the next 20:23 UTC slot, a run starts within 5 minutes, and the group gets the daily post after the ingest (person checks).
- [ ] No token in code, logs, commits or the job log.
