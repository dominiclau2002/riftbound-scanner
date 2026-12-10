# 14 Multi-chat allowlist

## Goal

The bot works in more than one chat (private chats and other groups), each with its own watchlist, alert threshold and alerts. Only chats on an allowlist get answers.

## Depends on

08 (tick, Telegram), 09 (commands, watchlist), 10 (alerts), 12 (relay).

## Scope

### Allowlist

- `TELEGRAM_CHAT_ID` stays the home chat and is always allowed.
- New Script Property `TELEGRAM_CHAT_IDS`: more allowed chat IDs, comma-separated (`-1001234,98765`). Kept by `resetAll()`; every ID in it is redacted in logs.
- An update from any other chat gets no reply. The log line names its chat ID, type and title (`ignored update 123 from chat 98765 (private, "Dom")`), so the person can copy the ID into `TELEGRAM_CHAT_IDS`.
- Supergroup migration (`migrate_to_chat_id`) replaces the old ID in whichever property held it, and in the watchlist rows.

### Per-chat data

- `watchlist` gets an eighth column `chatId`. Rows without one (from before this stage) belong to the home chat.
- Every command reads and writes only its own chat's rows. The limit is 100 rows per chat.
- Thresholds: Script Property `ALERT_PCTS` (JSON `{ chatId: pct }`). A chat without an entry uses `ALERT_PCT` if it is the home chat, else 5. `/alert` sets its own chat's entry.
- Alerts: computed per chat with that chat's threshold, one message per chat, queued in the outbox to that chat.

### Footer

- The limit line counts sends per chat. Groups: `Group limit 20 messages/min · <n> sent in the last minute`. Private chats: `Chat limit about 1 message/sec`.

## Out of scope

Admin commands to change the allowlist from Telegram.

## Acceptance checks

- [ ] A chat not on the list gets no reply, and the log shows its ID, type and title.
- [ ] After adding the private chat and the new group to `TELEGRAM_CHAT_IDS`, both answer `/help`.
- [ ] `/add` in the private chat does not appear in the group's `/list`, and the reverse.
- [ ] `/alert 10` in one chat leaves the other chat's threshold unchanged.
- [ ] An ingest with moved prices sends each chat an alert for its own cards only.
- [ ] Existing rows (no `chatId`) still show in the home group's `/list`.
- [ ] `npm test` passes.
