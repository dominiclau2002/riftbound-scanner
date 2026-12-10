# 10 Alerts

## Goal

`Alerts.gs`: after each successful ingest, find watched cards whose price moved by at least `ALERT_PCT` and queue one message for the group.

## Depends on

05 (ingest steps), 08 (Outbox), 09 (watchlist rows).

## Scope

### When

Add as ingest step 6.5 in stage 05, after `history` is written and before `LAST_STAMP` is set. If alert building throws, log the error and continue the ingest. Alerts must never block a data update.

### Rules

For each watchlist row with `status` `active` or `missing`:

1. Look up `productId` + `finish` in the new snapshot.
2. Not found: set `status` = `missing` and list it once under "Not in today's data". Do not repeat that line on later days while it stays missing.
3. Found but `market` is `null`: skip, no change.
4. Found again after being missing: set `status` = `active` and list it under "Back in the data".
5. Change = `(market − lastAlertPrice) / lastAlertPrice × 100`. If `lastAlertPrice` is `0` or `null`, set it to `market` and skip.
6. If `abs(change) >= ALERT_PCT`: add a line and set `lastAlertPrice` = `market`.

### Message

One message for the run, split by `Telegram_split` if long. Sorted by absolute change, largest first.

```
<b>Riftbound price alerts</b> · 10 Dec 2026
▲ <b>Riven, The Exile (Signature)</b> · RAD · 173*/167 · Foil
   $41.20 → $45.90 (+11.4%)
▼ <b>Irelia, Blade Dancer</b> · OGN · 0xx/298 · Normal
   $3.10 → $2.70 (−12.9%)

Not in today's data: ...
Threshold 5%. /list for all watched cards.
```

No message when there are no lines. Return the number of messages queued as `alertsQueued` in the ingest response.

## Out of scope

Changing how often the sync runs.

## Acceptance checks

- [ ] Using two saved snapshots with edited prices: a 6% move with `ALERT_PCT` 5 gives one line, a 4% move gives none.
- [ ] After an alert, `lastAlertPrice` equals the new price, so the same price the next day gives no line.
- [ ] A watched product removed from the second snapshot is listed once as not in today's data, and `status` becomes `missing`.
- [ ] An exception inside alerts still completes the ingest and sets `LAST_STAMP`.
- [ ] Ingesting the same stamp twice queues alerts only once (duplicate ingest returns early).
