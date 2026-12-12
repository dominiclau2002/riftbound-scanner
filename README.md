# riftbound-scanner

Daily Riftbound card prices for one Telegram group: a Google Sheet with every price, history and a chart, plus a Telegram bot that watches cards and posts an alert when a watched price moves.

Prices come from [TCGplayer](https://www.tcgplayer.com/) through [TCGCSV](https://tcgcsv.com/), a free daily copy of TCGplayer's data. The sheet and the alerts are for personal use by the group. They are not affiliated with or endorsed by TCGplayer, TCGCSV or Riot Games.

## How it works

```
GitHub Actions (sync.yml, daily)                    Apps Script (bound to the Google Sheet)
  sync/index.js                                       Web app doPost
   1. POST {action:"status"} ----------------------->   returns lastStamp
   2. GET TCGCSV last-updated.txt
   3. if stamp == lastStamp: exit 0
   4. GET groups, products, prices (all sets)
   5. build snapshot
   6. POST {action:"ingest", snapshot} ------------->   validate, save snapshot + index (Drive),
                                                         rebuild sheet views, append history,
                                                         compute alerts -> outbox
                                                      Time trigger tick() every minute
                                                         poll Telegram getUpdates
                                                         run commands (search, add, remove, list)
                                                         send outbox messages
```

- All TCGCSV traffic comes from GitHub Actions, with a custom User-Agent and at least 100 ms between requests (about 32 requests a day).
- Apps Script owns the data: snapshot and search index in Drive, the `latest`, `history`, `chart`, `watchlist`, `outbox` and `log` tabs.
- Telegram sends each command to a Cloudflare Worker relay, which passes it to the web app at once (Telegram webhooks cannot call Apps Script directly). Without the relay the bot polls every minute.
- The design and every rule are in [`specs/`](specs/00-overview.md). Card terms are in [`specs/glossary.md`](specs/glossary.md). Progress and decisions are in [`specs/STATUS.md`](specs/STATUS.md).

## Setup

You need Node 22+, a Google account, a Telegram account and a GitHub account.

1. **Telegram bot.** Talk to [@BotFather](https://t.me/BotFather): `/newbot`, keep the token. Leave privacy mode on (the default): the bot only needs `/` commands.
2. **Group chat ID.** Add the bot to the group. Send any `/` command in the group, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy `message.chat.id` (a negative number, `-100…` for supergroups).
3. **Sheet and clasp.**
   - Create a Google Sheet. Open **Extensions > Apps Script** from the sheet (this makes the bound project; a project made at script.google.com will not work). Copy its Script ID from Project Settings.
   - Turn on the Apps Script API at <https://script.google.com/home/usersettings>.
   - Clone this repo, `npm install`, `npx clasp login`, put the Script ID in `.clasp.json`, then `npm run push`.
4. **Script Properties** (Apps Script > Project Settings > Script Properties):
   - `INGEST_SECRET`: `openssl rand -hex 32`
   - `TELEGRAM_BOT_TOKEN`: from step 1
   - `TELEGRAM_CHAT_ID`: from step 2
5. **install().** In the editor open `Setup.gs`, pick `install`, click Run and allow access. It creates the six tabs, the chart and one `tick` trigger (every minute).
6. **Web app.** Deploy > New deployment > Web app, Execute as **Me**, Who has access **Anyone**. Copy the `/exec` URL.
7. **GitHub.** Settings > Secrets and variables > Actions:
   - Secrets: `WEBAPP_URL` (step 6), `INGEST_SECRET` (step 4)
   - Variable: `TCGCSV_USER_AGENT` = `RiftboundScanner/1.0 (+https://github.com/<you>/riftbound-scanner)`
   - `sync.yml` must be on the default branch: GitHub runs schedules and manual runs only from there.
8. **Instant replies (relay).** Without this the bot answers once a minute.
   - Add `RELAY_SECRET=` (`openssl rand -hex 32`) and `WEBAPP_URL=` to `.env` (see `.env.example`).
   - `./worker/deploy.sh` logs in to Cloudflare (free account), deploys `worker/relay.js` and sets its two secrets from `.env`. It prints the `https://…workers.dev` URL.
   - Script Properties: `RELAY_SECRET` (same value) and `TELEGRAM_WEBHOOK_URL` (the Worker URL). Within a minute `tick` registers the webhook and stops polling. Remove `TELEGRAM_WEBHOOK_URL` to go back to polling.
9. **On-time daily sync (Worker cron).** GitHub's own schedule is often hours late or skipped, so the Worker starts the sync.
   - Create a fine-grained token at GitHub > Settings > Developer settings > Fine-grained tokens: **Only select repositories** = this repo, **Repository permissions > Actions: Read and write**, nothing else, expiry 1 year at most.
   - Add `GH_DISPATCH_TOKEN=` (the token) to `.env` and run `./worker/deploy.sh` again. The deploy output lists the three crons.
   - Renew the token before it expires (the Worker logs `failed, status 401` and the dashboard shows failed cron runs once it has expired).
10. **First run.** Actions > sync > Run workflow. The job summary shows products and history rows. In the group, send `/help`.

## Bot commands

| Command | What it does |
|---|---|
| `/search <query>` | Up to 8 cards with prices. Tap `+ Foil` / `+ Normal` to watch that finish. |
| `/add <query>` | Same as `/search` |
| `/remove [query]` | Watched cards with a `−` button each |
| `/list` | Watched cards, current price, change since added |
| `/price <query>` | Prices of the top 3 matches |
| `/daily` | Watched cards ranked by price change since the previous daily sync, highest first |
| `/alerts` | Alert prices for each watched card: reference, trigger prices, on or off |
| `/alert [percent]` | Show or set the alert threshold (1 to 100, default 5) |
| `/help` | Commands and filter words |

Queries take names (typos are fine, `ksante` finds K'Sante), card numbers (`RAD 173*`, `rad173a`, `173`) and filter words:

- type: `leg`, `cu`/`champ`, `unit`, `spell`, `gear`, `bf`, `rune`, `token`
- rarity: `common`, `uc`, `rare`, `ep`, `sc`
- variant: `aa`/`alt`, `on`, `son`/`sig`, `ult`, `sp`, `pr`/`promo`
- finish: `foil`/`f`, `normal`/`nf`, `cf` (common foil), `uf` (uncommon foil)
- domain: `fury`/`red`, `calm`/`green`, `mind`/`blue`, `body`/`orange`, `chaos`/`purple`, `order`/`yellow`
- set: any set code (`ogn`, `sfd`, `unl`, `ven`, `rad`, …) or `set:ogn`
- single letters are ambiguous and need a key: `type:U` (Unit), `rarity:U` (Uncommon), `rarity:R`, `type:R` (Rune), …

Example: `/add jinx foil red`.

## Operations

- **Daily sync** runs at 04:23 SGT (20:23 UTC) with backups at 05:23 and 07:23. The Worker's Cron Trigger starts it; GitHub's own schedule stays as a fallback. Backups and late GitHub runs print `no new data` when the first run worked. Cron runs and their log lines are in Cloudflare > Workers > riftbound-relay > Logs (or `npx wrangler tail` in `worker/`).
- **Daily post:** after each sync that brings new data, every chat with a watchlist gets the `/daily` view (after any alert message). Turn it off with `DAILY_POST_ENABLED: false` in `Config.gs`.
- **After changing Apps Script code:** `npm run push`, then update the existing deployment so the URL stays the same:
  `npx clasp deploy --deploymentId <id>` (find the id with `npx clasp list-deployments`). Bump `CODE_VERSION` in `Config.gs`; `doGet` and the job log show it.
- **Close Apps Script editor tabs before `npm run push`.** An editor tab opened earlier saves its old copy over the pushed files.
- **Reset:** run `install()` again. It deletes the trigger, non-secret properties, the Drive files and all six tabs (including the watchlist and history), then builds a clean state.
- **Logs:** the `log` tab (last 2,000 rows), Apps Script > Executions, and the GitHub Actions job log.
- **Bot removed from the group:** sending stops and `BOT_BLOCKED=1` is set. Add the bot back and run `install()`.
- **Workflow exit codes:**

  | Code | Meaning |
  |---|---|
  | 0 | Ingested, or no new data |
  | 1 | Snapshot invalid, web app answered `unauthorized`/`invalid`/`busy`/`failed`, or a TCGCSV error |
  | 2 | Missing `WEBAPP_URL`, `INGEST_SECRET` or `TCGCSV_USER_AGENT`, or a generic User-Agent |
  | 3 | TCGCSV throttled us (HTTP 401/403/429). Not retried; the next scheduled run tries again |

## Development

- `npm test` runs the Node tests (`sync/test`, `apps-script/test`). Apps Script files are loaded with `node:vm` and fake services.
- `node sync/index.js --dry-run` (needs `TCGCSV_USER_AGENT`) builds `snapshot.local.json` from live data without calling the web app.
- `node --env-file=.env sync/test/ingest-check.js --raw <dump>` and `sync/test/alert-check.js` run live checks against the deployed web app (copy `.env.example` to `.env` and fill in `WEBAPP_URL` and `INGEST_SECRET`; `.env` is git-ignored).
