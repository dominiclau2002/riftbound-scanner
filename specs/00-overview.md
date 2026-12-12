# 00 Overview

Read this file in every session. It defines the architecture, the data rules and the configuration that every stage depends on.

## Goal

A price tracker for Riftbound cards for one Telegram group:

- Once a day, fetch every Riftbound price from TCGCSV (a daily copy of TCGplayer data) and store it as one fixed snapshot.
- Show all prices, history and a chart in a Google Sheet.
- Let the group add and remove cards on a watchlist through a Telegram bot, using card names, card numbers, collector terms and fuzzy search.
- Post an alert to the group when a watched card's price moves past a threshold.

## Project facts

| Item | Value |
|---|---|
| Repo | https://github.com/dominiclau2002/riftbound-scanner |
| Local path | `/Users/domin/Developer/GitHub/riftbound-scanner` (macOS) |
| Google Sheet | https://docs.google.com/spreadsheets/d/1TXXIVm1ld8tMurbDRktdAhxvtbApQtO47THDfT4DIAs/edit |
| Telegram bot | `@bilgewatermarket_bot` |
| TCGCSV User-Agent | `RiftboundScanner/1.0 (+https://github.com/dominiclau2002/riftbound-scanner)` |
| clasp | Local dev dependency (`@google/clasp` ^3.4.1), run with `npx clasp`. Already logged in on the person's machine. |

The group chat ID and the bot token are not written in this repo. They live only in Apps Script Script Properties (see Configuration).

## Architecture

```
Cloudflare Worker cron (stage 16) -> workflow_dispatch
GitHub Actions (sync.yml, daily)                    Apps Script (bound to the Google Sheet)
  sync/index.js                                       Web app doPost
   1. POST {action:"status"} ----------------------->   returns lastStamp
   2. GET TCGCSV last-updated.txt
   3. if stamp == lastStamp: exit 0
   4. GET groups, products, prices (all sets)
   5. build snapshot
   6. POST {action:"ingest", snapshot} ------------->   validate, save snapshot + index (Drive),
                                                         rebuild sheet views, append history,
                                                         compute alerts -> outbox,
                                                         daily post -> outbox (stage 16)
                                                      Time trigger tick() every minute
                                                         poll Telegram getUpdates
                                                         run commands (search, add, remove, list)
                                                         send outbox messages
```

Why this split:

- Apps Script cannot set its own `User-Agent` (Google documents a fixed default), and TCGCSV may block generic User-Agents. So all TCGCSV traffic comes from GitHub Actions.
- Telegram webhooks to Apps Script fail with a 302 redirect, so the bot polls `getUpdates` instead.
- GitHub's terms discourage using Actions as part of a serverless application, so the bot does not poll from Actions. The daily sync is a low-burden scheduled job.

## Data stores and ownership

| Store | Location | Written by | Read by |
|---|---|---|---|
| Snapshot | Drive file `riftbound-snapshot.json` | ingest only | views, alerts, index build |
| Previous snapshot | Drive file `riftbound-snapshot.prev.json` | ingest only | alerts (fallback), recovery |
| Search index | Drive file `riftbound-index.json` | ingest only | bot search |
| `latest` tab | Sheet | ingest only | people |
| `history` tab | Sheet | ingest only (append) | chart, people |
| `chart` tab | Sheet | install (layout), people (dropdown) | people |
| `watchlist` tab | Sheet | bot commands (people may fix by hand) | alerts, `/list` |
| `outbox` tab | Sheet | alerts, command replies | tick sender |
| `log` tab | Sheet | all Apps Script stages | people |
| Script Properties | Apps Script | install, ingest, tick | all Apps Script stages |

## Invariants

1. The snapshot is replaced as a whole and only after a complete sync. A failed or partial sync never changes the snapshot, views, history or index.
2. Ingest is idempotent per stamp: sending the same stamp twice changes nothing and returns `{ok:true, duplicate:true}`.
3. Watchlist rows reference `productId` + `finish` only. `/add` accepts only products present in the current snapshot.
4. Bot commands never modify the snapshot, views, history or index.
5. History gets one row per product per finish per stamp, and only from complete syncs.
6. Only one Apps Script execution writes at a time (`LockService.getScriptLock()`).
7. No secret ever appears in code, logs, sheet tabs, commit history or Telegram messages.

## External limits to respect

| Service | Limit | Source |
|---|---|---|
| TCGCSV | Custom `User-Agent` such as `YourApplication/X.Y.Z`; at least 100 ms between requests; too many requests per second leads to a 10-minute throttle; more than 10,000 requests in 24 hours may lead to a ban | https://tcgcsv.com/docs |
| Telegram | About 1 message per second per chat; 20 messages per minute in a group; 4,096 characters per message; `callback_data` up to 64 bytes; 429 responses carry `parameters.retry_after` | https://core.telegram.org/bots/faq, https://core.telegram.org/bots/api |
| Apps Script (free account) | 6 minutes per execution; 90 minutes of trigger runtime per day; 20,000 URL fetches per day | https://developers.google.com/apps-script/guides/services/quotas |
| GitHub Actions | Schedules run in UTC, minimum every 5 minutes, may be delayed or dropped under load (seen: dropped 2026-12-10, 11 h late 2026-12-12); minutes rounded up per job | https://docs.github.com/en/actions |
| Cloudflare Workers (free) | Cron Triggers in UTC; the free plan caps how many an account may have (3 used here) | https://developers.cloudflare.com/workers/configuration/cron-triggers/ |

## Configuration

### GitHub Actions secrets

| Name | Value |
|---|---|
| `WEBAPP_URL` | The Apps Script web app `/exec` URL |
| `INGEST_SECRET` | Random 64-character hex string, same as in Apps Script |

### GitHub Actions variables (not secret)

| Name | Value |
|---|---|
| `TCGCSV_USER_AGENT` | `RiftboundScanner/1.0 (+https://github.com/dominiclau2002/riftbound-scanner)` |

### Apps Script Script Properties

| Name | Set by | Value |
|---|---|---|
| `INGEST_SECRET` | person | Same as the GitHub secret |
| `TELEGRAM_BOT_TOKEN` | person | From @BotFather |
| `TELEGRAM_CHAT_ID` | person | The group's chat ID (negative number) |
| `ALERT_PCT` | install (default `5`), `/alert` command | Alert threshold in percent |
| `SCHEMA_VERSION` | install | Integer, currently `1` |
| `SNAPSHOT_FILE_ID`, `PREV_SNAPSHOT_FILE_ID`, `INDEX_FILE_ID` | ingest | Drive file IDs |
| `LAST_STAMP` | ingest | Stamp of the current snapshot |
| `TG_OFFSET` | tick | Next Telegram `update_id` to request |
| `BOT_BLOCKED` | tick (on Telegram 403) | `1` when the bot was removed from the group; cleared by `install()` |

`resetAll()` deletes every property except `INGEST_SECRET`, `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.

## Repository layout

```
CLAUDE.md
README.md
package.json
specs/
  00-overview.md
  01-...md to 11-...md
  STATUS.md
sync/
  index.js        orchestrator (stage 06)
  tcgcsv.js       TCGCSV client (stage 02)
  snapshot.js     snapshot builder (stage 03)
  webapp.js       web app client (stage 06)
  test/           node --test files and fixtures
apps-script/
  appsscript.json
  Config.gs  Setup.gs  Log.gs  Lock.gs   (stage 04)
  Ingest.gs  Views.gs                (stage 05)
  Search.gs                          (stage 07, pure)
  Telegram.gs  Tick.gs               (stage 08)
  Commands.gs  Watchlist.gs          (stage 09)
  Alerts.gs                          (stage 10)
  Daily.gs                           (stage 15: /daily, /alerts; stage 16: daily post)
worker/
  relay.js        Telegram relay (stage 12), sync cron trigger (stage 16)
  wrangler.toml   Worker config and crons
  deploy.sh       deploy and set Worker secrets from .env
  test/           Node tests that load pure .gs files with node:vm
.github/workflows/sync.yml           (stage 06)
```

## Game and data terms

`specs/glossary.md` explains Riftbound card names, card numbers, sets, card types, rarities, collector terms and domains, and where each appears in TCGCSV data. Read it in stages 03, 07, 09 and 10.

## Stage order

| # | Spec | Builds |
|---|---|---|
| 01 | `01-repo-setup.md` | Repo, tooling, clasp link |
| 02 | `02-tcgcsv-client.md` | TCGCSV client with User-Agent, pacing, error classes |
| 03 | `03-snapshot-builder.md` | Snapshot format, parsing, derived fields |
| 04 | `04-apps-script-foundation.md` | Config, logging, lock, `resetAll`, `install` |
| 05 | `05-ingest-endpoint.md` | `doPost` status and ingest, Drive files, sheet views, history |
| 06 | `06-sync-workflow.md` | Orchestrator, web app client, `sync.yml` |
| 07 | `07-search-engine.md` | Query parser, filters, fuzzy scoring (pure) |
| 08 | `08-telegram-and-tick.md` | Telegram client, polling, outbox sender |
| 09 | `09-commands-and-watchlist.md` | `/search` `/add` `/remove` `/list` `/price` `/alert` `/help` |
| 10 | `10-alerts.md` | Price alerts computed at ingest |
| 11 | `11-end-to-end-and-readme.md` | Full run, failure drills, README |
| 12 | `12-relay-and-reply-ux.md` | Cloudflare relay for instant replies, reply formatting |
| 13 | `13-card-images.md` | Card art in the bot and chart tab |
| 14 | `14-multi-chat.md` | Chat allowlist with per-chat watchlists and alerts |
| 15 | `15-daily-change-and-alerts-view.md` | `/daily` change since the previous sync, `/alerts` view |
| 16 | `16-worker-trigger-and-daily-post.md` | Worker Cron Trigger starts the sync; `/daily` posted after each ingest |

## Conventions

- Time zone for dates shown to people: `Asia/Singapore`. Stamps from TCGCSV stay in UTC as given.
- Money: USD numbers, shown as `$0.00`. A missing price is `null`, never `0`.
- Finish values: exactly `Normal` or `Foil`, as TCGCSV `subTypeName` gives them.
- Logging: Apps Script writes to the `log` tab (time, stage, level, message), capped at 2,000 rows. Node logs to stdout.
