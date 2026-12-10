# 08 Telegram and tick

## Goal

`Telegram.gs` and `Tick.gs`: a Telegram client that respects Telegram limits, the polling loop and the outbox sender.

## Depends on

04 (Config, Log, withLock, tabs).

## Scope

### `Telegram.gs`

- `tg(method, params)`: POST JSON to `https://api.telegram.org/bot<token>/<method>`, `muteHttpExceptions: true`, returns `{ ok, result, errorCode, description, retryAfter }`. Never logs the URL (it contains the token).
- Error handling:
  - `429`: read `parameters.retry_after` into `retryAfter`. Do not retry inside `tg`.
  - `400` with `parameters.migrate_to_chat_id`: the group was upgraded to a supergroup and its ID changed (the current ID is a basic group ID). Set `TELEGRAM_CHAT_ID` to the new ID, log a warning, and retry the send once with the new ID.
  - `400` otherwise: bad request, do not retry, log `description`.
  - `403`: the bot was removed from the group or blocked. Log an error, set `BOT_BLOCKED=1`, stop sending until `install()` runs again.
  - `5xx` or network error: report as retryable.
- `Telegram_escapeHtml(text)` escapes `&`, `<`, `>`. All messages use `parse_mode: "HTML"`.
- `Telegram_split(text, max = 4000)` splits on line breaks so no part exceeds Telegram's 4,096 limit.

### Outbox

- `Outbox.enqueue(chatId, text, replyMarkup)` appends one row per part with `status: queued`, `notBefore` = now.
- `Outbox.flush(budgetMs)` sends queued rows whose `notBefore` has passed, oldest first:
  - At least 3.1 s between messages to the group (Telegram allows 20 per minute in a group).
  - On `retryAfter`: set `notBefore` = now + `retryAfter` and stop this flush.
  - On a retryable error: `attempts + 1` and `notBefore` = now + 1 minute. After 5 attempts set `status: failed`.
  - On success: `status: sent`. Rows marked `sent` or `failed` for over 7 days are deleted.
  - Stop when `budgetMs` is used up. Leftovers go out on the next tick.

### `tick()` (replaces the stage 04 stub)

Runs every minute inside `withLock('tick', ..., 5000)`. If the lock is busy (an ingest is running), return at once.

1. `getUpdates` with `offset = TG_OFFSET`, `timeout = 0`, `limit = 20`, `allowed_updates = ["message", "callback_query"]`.
2. For each update in order:
   1. Skip it unless the chat ID equals `TELEGRAM_CHAT_ID`. For a callback query use `callback_query.message.chat.id`.
   2. Pass it to `Commands.handle(update)` (stage 09; until then, reply `Not ready yet` to any `/` command).
   3. Save `TG_OFFSET = update_id + 1` after each update, so a crash never repeats a handled update.
3. `Outbox.flush(20000)`.
4. Total tick runtime target: under 3 s when there are no updates. Log a warning when a tick takes over 30 s.

### Group setup facts the code relies on

- With privacy mode on (the BotFather default), a bot in a group receives only `/` commands and replies to its own messages. Commands may arrive as `/add@BotName`. Strip the `@BotName` part.
- `getUpdates` does not work while a webhook is set. `resetAll()` already deletes the webhook.

## Out of scope

Command logic (stage 09), alert content (stage 10).

## Acceptance checks

- [ ] Sending `/help` in the group gets the `Not ready yet` reply within about 1 minute.
- [ ] A message from a different chat gets no reply and is logged as ignored.
- [ ] Enqueueing 30 messages sends them all over several ticks with no 429 in the log.
- [ ] A forced `retryAfter` of 40 s delays the row and it is sent on a later tick.
- [ ] A 9,000-character message is sent as 3 parts, each under 4,096 characters.
- [ ] A tick with no updates and an empty outbox finishes in under 3 s (execution log).
- [ ] After 24 hours, total trigger runtime in the Apps Script dashboard is under 60 minutes.
