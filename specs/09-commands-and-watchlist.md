# 09 Commands and watchlist

## Goal

`Commands.gs` and `Watchlist.gs`: the bot commands. They read the search index and snapshot and write only the `watchlist` tab and the outbox.

## Depends on

07 (Search), 08 (Telegram, Outbox, tick).

## Scope

### Commands

| Command | Behavior |
|---|---|
| `/search <query>` | Up to 8 results. Each result line: `<name> · <disp> · <rar>` and current price per finish. Buttons: one `+ <finish>` per finish not yet watched, `✓ <finish>` for watched ones. |
| `/add <query>` | Same as `/search`. Never adds without a button press, even for one result. |
| `/remove [query]` | Without a query: the watchlist with a `− <finish>` button per row. With a query: only matching watched rows. |
| `/list` | Watched cards with current market price, change since added, and status. Split into parts if long. |
| `/price <query>` | Top 3 results with all finish prices. No buttons. |
| `/alert <percent>` | Set `ALERT_PCT`, from 1 to 100. Without a value, show the current one. |
| `/help` | Commands and the filter words from stage 07's glossary, in short form. |

Unknown commands get a one-line pointer to `/help`. Empty queries get a usage example.

### Buttons

`callback_data` formats, all under 64 bytes:

- `a:<productId>:<N|F>` add
- `r:<productId>:<N|F>` remove

On a button press:

1. Call `answerCallbackQuery` with a short text (`Added`, `Removed`, `Already on the list`, `Not in the current data`). Answer even on error, so the button stops spinning.
2. Apply the change in the watchlist.
3. Edit the original message's buttons (`editMessageReplyMarkup`) to show the new state.

Replies go through the outbox, except `answerCallbackQuery`, which must be sent at once.

### Watchlist rules (`Watchlist.gs`)

- A row is unique by `productId` + `finish`. Adding an existing row does nothing and says so.
- `/add` checks the product and finish exist in the current snapshot with a market price. If not, refuse with `Not in the current data`.
- On add: `addedBy` = Telegram user's name and ID, `addedAt` = now, `baselinePrice` = current market, `lastAlertPrice` = current market, `status` = `active`.
- On remove: delete the row.
- Maximum 100 rows. Refuse more with a clear message.
- When a new snapshot no longer contains a watched product or finish, stage 10 sets `status` = `missing`. `/list` shows it as `not in current data`. It is never deleted automatically.

### Reading data

- Index: from `CacheService` (chunked, keyed by `LAST_STAMP`), else from the Drive file, then cached.
- Prices for replies: from the search index, which carries `px` (market price per finish) for every card since stage 09. The bot never loads the 2.6 MB snapshot. (Changed in stage 09: one small file per tick instead of two.)
- If there is no snapshot yet: reply `No price data yet. The first sync runs at 04:23 SGT.`

### Message format

HTML, names escaped. Example line:

`<b>Riven, The Exile (Signature)</b> · RAD · 173*/167 · Showcase`
`Foil $41.20`

## Out of scope

Price alerts (stage 10).

## Acceptance checks

- [ ] `/search irelia blade` shows results with working `+ Normal` and `+ Foil` buttons.
- [ ] Pressing `+ Foil` adds one row, the button changes to `✓ Foil`, and pressing again says `Already on the list`.
- [ ] `/add RAD 173*` then the button adds Riven Signature Foil.
- [ ] `/remove` lists both rows and `− Foil` removes one.
- [ ] `/list` shows prices and change since added.
- [ ] `/alert 12` sets `ALERT_PCT` to 12, `/alert 0` and `/alert abc` are refused.
- [ ] A forged callback with a product ID not in the snapshot is refused and nothing changes.
- [ ] No command changes the snapshot files, `latest` or `history` (compare file IDs and row counts before and after).
- [ ] Every reply stays under 4,096 characters per part.
