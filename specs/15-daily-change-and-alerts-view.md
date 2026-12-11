# 15 Daily change and alerts view

## Goal

Two read-only bot views for a chat's watchlist:

- `/daily`: each watched card's market price change since the previous daily snapshot, ranked from the highest change to the lowest.
- `/alerts`: the alerts set up on the watchlist, which means the reference price and trigger prices for each watched card and whether each alert is on.

## Depends on

05 (ingest steps), 07 (search index), 09 (commands, watchlist), 10 (alert rules), 12 (reply format), 14 (per-chat data).

## Scope

### Where the previous price comes from

The bot never loads the snapshot or the `history` tab (stage 09 rule). The search index carries the previous day's price instead:

- Each index card gets `pp`, a map of finish to the market price in the **previous ingested snapshot**, for finishes where that price is a number. The index also gets `prevStamp`, the stamp of that snapshot, or `null`.
- Ingest fills these from the index that is live before step 4 (the one for `LAST_STAMP`): its `px` is the previous day's market price. That index is already read for alert names. No extra Drive file or TCGCSV request is needed.
- Retry after a failed ingest: if the index loaded before step 4 already has `stamp` equal to the request stamp (left over from the failed attempt), use its `pp` and `prevStamp` instead. A retry must never compare a day with itself.
- First ingest, or the old index cannot be read: every `pp` is empty and `prevStamp` is `null`. The ingest continues (a failure here logs a warning only).
- `SEARCH_INDEX_VERSION` stays the same. Old indexes without `pp` read as "no previous price".

`Search_buildIndex(snapshot, prevIndex)` stays pure: `prevIndex` is optional.

### Daily change

For a watched row (`productId` + `finish`) and its index card `c`:

- `now = c.px[finish]`, `prev = c.pp[finish]`.
- `change = (now − prev) / prev × 100` when both are numbers and `prev > 0`.
- No card in the index, or `status` `missing`, or no `now`: **not in current data**.
- `now` but no usable `prev`: **new today** (no change shown).

Ranking (pure function `Daily_rank(rows, index)`):

1. Rows with a change, by `change` descending (highest rise first, biggest fall last). Ties: by name, then finish.
2. Then rows marked new today, by name.
3. Then rows not in current data, by name.

### `/daily`

```
<b>Daily change</b> · 10 Dec 2026 vs 9 Dec 2026
------------------------------
1. 📈 <b>Riven, The Exile (Signature)</b> · <code>RAD · 173*/167</code> · Foil
    $41.20 → $45.90 (+11.4%)
------------------------------
2. ➖ <b>Jinx</b> · <code>OGN · 0xx/298</code> · Normal
    $1.00 → $1.00 (0.0%)
------------------------------
3. 📉 <b>Irelia, Blade Dancer</b> · <code>OGN · 195/221</code> · Normal
    $3.10 → $2.70 (−12.9%)
------------------------------
New today: <name> · <finish> <price>; ...
Not in current data: <name> · <finish>; ...
------------------------------
Prices from TCGplayer
```

- Dates from the index `stamp` and `prevStamp`, formatted `d MMM yyyy` in `Asia/Singapore`. Without `prevStamp`: header `Daily change · <date>` and the line `No previous day yet. Changes show after the next daily sync.` The new-today line is then labelled `Today:`.
- Empty watchlist: `The watchlist is empty. Use /add to watch a card.` No index: the stage 09 `NO_DATA` reply.
- Split into parts by `Telegram_split` when long, like `/list`.

### `/alerts`

Alerts are not set per card. Every watched row in a chat is checked at each ingest against the chat's threshold `pct` (stage 10 rules, stage 14 per chat). `/alerts` shows what that means for each row:

- Reference price `ref = lastAlertPrice` (the price at the last alert, or when added).
- Trigger prices: `ref × (1 + pct/100)` and up, `ref × (1 − pct/100)` and down.
- Current price and its change from `ref`.
- State: **on** for `status` `active` with a current price; **off · not in current data** for `status` `missing` or no current price; **off · no reference price** when `ref` is empty (the next ingest sets it).

Order: on rows first, by how close the current price is to a trigger (absolute change from `ref`, largest first); then off rows by name.

```
<b>Active alerts</b> · threshold 5%
------------------------------
1. 🔔 <b>Riven, The Exile (Signature)</b> · <code>RAD · 173*/167</code> · Foil
    Alerts at ≥ $43.26 or ≤ $39.14 · ref $41.20
    Now $42.00 (+1.9%)
------------------------------
2. 🔕 <b>Irelia, Blade Dancer</b> · <code>OGN · 195/221</code> · Normal
    Off · not in current data
------------------------------
<n> on, <m> off. Checked once a day after the sync. Change the threshold with /alert 10.
Prices from TCGplayer
```

### Other changes

- `/alert` with no value: unchanged text plus ` /alerts shows each card.`
- `/help`: add `/daily` (`today's price change, highest first`) and `/alerts` (`alert prices for each watched card`).
- Bot menu (`setMyCommands`, if `Setup.gs` sets it): add both commands.
- Neither command writes anything (invariant 4): no watchlist, snapshot, view or history change.
- Pure logic (`Daily_rank`, `Daily_format`, `AlertsView_rows`, `AlertsView_format`) touches no Apps Script globals, so Node tests can call it directly.

## Out of scope

- Per-card thresholds or turning one card's alert off (would need a new watchlist column and stage 10 changes).
- Changes over more than one day, or reading the `history` tab from the bot.
- Changing `/list` ordering.

## Acceptance checks

- [ ] Ingest two snapshots with edited prices: the second index has `pp` equal to the first day's `px` and `prevStamp` equal to the first stamp.
- [ ] A retry of a failed ingest (forced failure after `drive`) still has `pp` from the real previous day, not the same day.
- [ ] First ingest: `pp` empty, `prevStamp` null; `/daily` says no previous day yet.
- [ ] `/daily` ranks +11%, 0%, −13% in that order, lists a card without a previous price as new today and a missing card as not in current data.
- [ ] `/alerts` with threshold 5 and ref $40 shows `≥ $42.00 or ≤ $38.00`, marks a missing row off, and uses each chat's own threshold.
- [ ] `/daily` and `/alerts` leave the watchlist, `latest`, `history` and Drive files unchanged.
- [ ] `/help` lists both commands; every reply part stays under 4,096 characters.
- [ ] `npm test` passes.
- [ ] Live: after the next daily sync, `/daily` and `/alerts` answer in the group (person checks).
