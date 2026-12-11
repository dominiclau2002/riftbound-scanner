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
    var handled = 0;
    var ignored = 0;

    Tick.registerCommands_();
    var webhook = Tick.ensureWebhook_();

    // With a webhook set, Telegram refuses getUpdates; the relay delivers updates instead.
    if (!webhook) {
      var res = tg('getUpdates', {
        offset: Number(Config.get('TG_OFFSET') || 0),
        timeout: 0,
        limit: 20,
        allowed_updates: ['message', 'callback_query'],
      });
      if (res.ok) {
        (res.result || []).forEach(function (update) {
          var r = Tick.handleUpdate(update);
          if (r === 'handled') handled += 1;
          else if (r === 'ignored') ignored += 1;
        });
      }
    }

    var flush = Outbox.flush(20000);
    return { webhook: webhook, handled: handled, ignored: ignored, sent: flush.sent, stoppedFor: flush.stoppedFor };
  },

  // One update, from getUpdates or the relay. Returns 'handled', 'ignored', 'duplicate' or 'failed'.
  // Call inside the script lock.
  handleUpdate: function (update) {
    if (!update || typeof update.update_id !== 'number') return 'ignored';
    if (update.update_id < Number(Config.get('TG_OFFSET') || 0)) return 'duplicate';
    var result;
    var chat = Tick.chatOf(update);
    if (chat === null || !Config.isAllowedChat(chat)) {
      // Spec 14: name the chat, so its ID can be added to TELEGRAM_CHAT_IDS.
      var c = Tick.chatInfo_(update) || {};
      Log.info('tick', 'ignored update ' + update.update_id + ' from chat ' + chat + ' (' + (c.type || '?') +
        (c.title || c.first_name ? ', "' + String(c.title || c.first_name).slice(0, 40) + '"' : '') + ')');
      result = 'ignored';
    } else {
      try {
        Commands.handle(update);
        result = 'handled';
      } catch (e) {
        Log.error('tick', 'update ' + update.update_id + ' failed: ' + (e && e.message));
        result = 'failed';
      }
    }
    // Saved after each update, so a crash or a Telegram retry never repeats a handled one.
    Config.set('TG_OFFSET', update.update_id + 1);
    return result;
  },

  // Registers the relay as Telegram webhook once per URL. Returns true while the webhook is active.
  ensureWebhook_: function () {
    var url = Config.get('TELEGRAM_WEBHOOK_URL');
    var secret = Config.get('RELAY_SECRET');
    var registered = Config.get('WEBHOOK_REGISTERED');
    if (url && secret) {
      if (registered === url) return true;
      var res = tg('setWebhook', { url: url, secret_token: secret, allowed_updates: ['message', 'callback_query'] });
      if (!res.ok) return false;
      Config.set('WEBHOOK_REGISTERED', url);
      Log.info('tick', 'Telegram webhook set to the relay; polling stopped');
      return true;
    }
    if (registered) {
      if (tg('deleteWebhook', {}).ok) {
        PropertiesService.getScriptProperties().deleteProperty('WEBHOOK_REGISTERED');
        Log.info('tick', 'Telegram webhook removed; back to polling');
      }
    }
    return false;
  },

  // Telegram's "/" menu. Registered once per COMMANDS_VERSION; resetAll() clears the property,
  // so a fresh install registers again on its first tick.
  COMMANDS_VERSION: '2',
  COMMANDS: [
    { command: 'search', description: 'Find cards, tap + to watch' },
    { command: 'add', description: 'Same as /search' },
    { command: 'list', description: 'Watched cards and price change' },
    { command: 'daily', description: "Today's price change, highest first" },
    { command: 'alerts', description: 'Alert prices for each watched card' },
    { command: 'remove', description: 'Stop watching a card' },
    { command: 'price', description: 'Prices of the top 3 matches' },
    { command: 'alert', description: 'Show or set the alert threshold (%)' },
    { command: 'help', description: 'Commands and filter words' },
  ],

  registerCommands_: function () {
    if (Config.get('BOT_COMMANDS_VERSION') === Tick.COMMANDS_VERSION) return;
    var scopes = [{ type: 'default' }, { type: 'all_group_chats' }];
    var ok = scopes.every(function (scope) {
      return tg('setMyCommands', { commands: Tick.COMMANDS, scope: scope }).ok;
    });
    if (ok) {
      Config.set('BOT_COMMANDS_VERSION', Tick.COMMANDS_VERSION);
      Log.info('tick', 'bot commands registered for the / menu');
    }
  },

  chatInfo_: function (update) {
    if (update.message && update.message.chat) return update.message.chat;
    if (update.callback_query && update.callback_query.message) return update.callback_query.message.chat;
    return null;
  },

  chatOf: function (update) {
    if (update.message && update.message.chat) return update.message.chat.id;
    if (update.callback_query && update.callback_query.message && update.callback_query.message.chat) {
      return update.callback_query.message.chat.id;
    }
    return null;
  },

};
