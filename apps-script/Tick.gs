// tick: every minute from the time trigger. Polls Telegram, runs commands, sends the outbox.

function tick() {
  var started = Date.now();
  var result = withLock('tick', function () { return Tick.run_(); }, 5000);
  var ms = Date.now() - started;
  if (ms > 30000) Log.warn('tick', 'tick took ' + (ms / 1000).toFixed(1) + ' s');
  else console.log('tick: ' + JSON.stringify(result) + ' in ' + ms + ' ms');
  return result;
}

var Tick = {
  run_: function () {
    var chatId = Config.get('TELEGRAM_CHAT_ID');
    var offset = Number(Config.get('TG_OFFSET') || 0);
    var handled = 0;
    var ignored = 0;

    var res = tg('getUpdates', {
      offset: offset,
      timeout: 0,
      limit: 20,
      allowed_updates: ['message', 'callback_query'],
    });
    if (res.ok) {
      (res.result || []).forEach(function (update) {
        var chat = Tick.chatOf(update);
        if (chat === null || String(chat) !== String(chatId)) {
          ignored += 1;
          Log.info('tick', 'ignored update ' + update.update_id + ' from another chat');
        } else {
          try {
            if (typeof Commands !== 'undefined') Commands.handle(update);
            else Tick.notReady_(update);
            handled += 1;
          } catch (e) {
            Log.error('tick', 'update ' + update.update_id + ' failed: ' + (e && e.message));
          }
        }
        // Saved after each update, so a crash never repeats a handled one.
        Config.set('TG_OFFSET', update.update_id + 1);
      });
    }

    var flush = Outbox.flush(20000);
    return { handled: handled, ignored: ignored, sent: flush.sent, stoppedFor: flush.stoppedFor };
  },

  chatOf: function (update) {
    if (update.message && update.message.chat) return update.message.chat.id;
    if (update.callback_query && update.callback_query.message && update.callback_query.message.chat) {
      return update.callback_query.message.chat.id;
    }
    return null;
  },

  notReady_: function (update) {
    var text = update.message && update.message.text;
    if (text && text.charAt(0) === '/') Outbox.enqueue(update.message.chat.id, 'Not ready yet');
  },
};
