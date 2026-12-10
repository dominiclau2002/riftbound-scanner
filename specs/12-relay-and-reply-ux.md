# 12 Relay and reply UX

## Goal

Bot replies in a few seconds instead of up to a minute, clearer reply formatting, and an honest name for the listing-price column.

## Depends on

05 (doPost), 08 (Telegram, tick), 09 (commands), 10 (alerts).

## Why

`tick()` runs at most once a minute (Apps Script's fastest timer), so a command waited up to 60 s. Polling continuously would use the 90 minutes a day of free trigger runtime. Telegram webhooks to Apps Script fail (302), so a small relay receives the webhook and calls the web app.

## Scope

### Relay (`worker/`, Cloudflare Workers free plan)

- Telegram calls the Worker (`setWebhook` with `secret_token`). The Worker rejects requests whose `X-Telegram-Bot-Api-Secret-Token` is not `RELAY_SECRET`, answers `200` at once and, in `ctx.waitUntil`, POSTs `{ secret: RELAY_SECRET, action: "telegram", update }` to `WEBAPP_URL`.
- Worker secrets: `WEBAPP_URL`, `RELAY_SECRET` (set with `wrangler secret put`, never in `wrangler.toml`).

### Apps Script

- New Script Properties, kept by `resetAll()` like the secrets: `RELAY_SECRET` (random 64-hex, redacted in logs), `TELEGRAM_WEBHOOK_URL` (the Worker URL).
- `doPost` action `telegram`: authenticated with `RELAY_SECRET` only (the ingest secret is not accepted, and `RELAY_SECRET` cannot ingest). Inside `withLock` (wait 25 s): skip updates from other chats and updates with `update_id < TG_OFFSET`, run `Commands.handle`, set `TG_OFFSET = update_id + 1`.
- `tick()`: when `TELEGRAM_WEBHOOK_URL` and `RELAY_SECRET` are set and not yet registered, call `setWebhook` (`secret_token`, `allowed_updates` message and callback_query) and store `WEBHOOK_REGISTERED`. While registered, skip `getUpdates` (Telegram refuses it with a webhook). When `TELEGRAM_WEBHOOK_URL` is removed, `deleteWebhook` and go back to polling. `tick` keeps flushing the outbox (alerts) every minute.
- Command replies are sent at once (`sendMessage`). Only when Telegram answers 429 or a retryable error does the rest go to the outbox. Alerts still go through the outbox.

### Reply format

- Card number in a code box: `<code>RAD · 173*/167</code>` (also stops `/167` becoming a command link).
- A dashed divider line under every header (`Search · <query>`, `Add · <query>`, `Prices · <query>`, `Remove`, `Watchlist (n)`, the alert title, `/help` sections), between items, and above the closing lines and the limit footer.
- Price moves: 📈 for a rise, 📉 for a fall (Telegram cannot color text and Unicode has no green up arrow), in alerts and `/list`.
- Replies that show prices (`/search`, `/add`, `/price`, `/list`) and alerts carry one source line just above the limit line: `Prices from TCGplayer`, linked to a TCGplayer search for the top result's root name (champion, else card name) or, for `/list` and alerts, to the Riftbound product line.
- Every command reply ends with the group limit: `Group limit 20 messages/min · <n> sent in the last minute`.

### Sheet

- `latest` header `high` becomes `highest listing`: it is TCGplayer's highest current listing (TCGCSV `highPrice`), often an outlier, not a sale price. Bot and alerts use only `market`.

## Acceptance checks

- [ ] `/help` in the group gets a reply within 5 s.
- [ ] A request to the Worker without the secret header gets 403 and reaches nothing.
- [ ] `action: "telegram"` with the ingest secret is refused; `action: "ingest"` with `RELAY_SECRET` is refused.
- [ ] A repeated `update_id` is handled once.
- [ ] Alerts still arrive through the outbox.
- [ ] Replies show the code box, dividers, 🟢/🔴 and the limit footer; every part stays under 4,096 characters.
- [ ] After the next ingest, `latest` shows `highest listing`.
- [ ] `npm test` passes; no secret in code, logs or history.
