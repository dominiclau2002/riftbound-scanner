// Bot commands. Replies go through the outbox; answerCallbackQuery is sent at once.

var NO_DATA = 'No price data yet. The first sync runs at 04:23 SGT.';

var Commands = {
  handle: function (update) {
    if (update.callback_query) return Commands.callback_(update.callback_query);
    var msg = update.message;
    if (!msg || typeof msg.text !== 'string' || msg.text.charAt(0) !== '/') return;
    var m = /^\/([A-Za-z_]+)(?:@\S+)?(?:\s+([\s\S]*))?$/.exec(msg.text.trim());
    if (!m) return;
    var cmd = m[1].toLowerCase();
    var arg = (m[2] || '').trim();
    var chatId = msg.chat.id;
    var reply = function (text, markup, source) { Bot.reply(chatId, text, markup || null, source); };
    switch (cmd) {
      case 'search': case 'add': return Commands.search_(arg, reply, cmd, chatId);
      case 'remove': return Commands.remove_(arg, reply, chatId);
      case 'list': return Commands.list_(reply, chatId);
      case 'price': return Commands.price_(arg, reply, chatId);
      case 'alert': return Commands.alert_(arg, reply, chatId);
      case 'alerts': return Daily.alerts(reply, chatId);
      case 'daily': return Daily.daily(reply, chatId);
      case 'help': case 'start': return reply(Commands.helpText());
      default: return reply('Unknown command /' + Telegram_escapeHtml(cmd) + '. Send /help for the list.');
    }
  },

  money: function (v) { return v === null || v === undefined || v === '' ? 'n/a' : '$' + Number(v).toFixed(2); },

  DIVIDER: '------------------------------',

  // Card number in a code box: easy to copy, and "/167" never becomes a command link.
  numberHtml: function (disp) {
    return disp ? '<code>' + Telegram_escapeHtml(disp) + '</code>' : '';
  },

  // Price source (TCGplayer, via TCGCSV). With a card: TCGplayer search for its root name
  // (the champion, else the card name), so every Riven printing links to the Riven results.
  TCGPLAYER_LINE: 'riftbound-league-of-legends-trading-card-game',

  sourceUrl: function (card) {
    var base = 'https://www.tcgplayer.com/search/' + Commands.TCGPLAYER_LINE + '/product?productLineName=' + Commands.TCGPLAYER_LINE;
    var q = card ? (card.champ || card.base || '') : '';
    return q ? base + '&q=' + encodeURIComponent(q) : base;
  },

  sourceLine: function (card) {
    return 'Prices from <a href="' + Commands.sourceUrl(card) + '">TCGplayer</a>';
  },

  // 📈 rise, 📉 fall (Telegram cannot color text; no green up-arrow emoji exists).
  moveMark: function (change) { return change > 0 ? '📈' : change < 0 ? '📉' : '➖'; },

  // Header line, then a divider before the data.
  header: function (title) { return ['<b>' + title + '</b>', Commands.DIVIDER]; },

  cardLine: function (c) {
    return '<b>' + Telegram_escapeHtml(c.name) + '</b> · ' + Commands.numberHtml(c.disp || c.set || '') +
      ' · ' + Telegram_escapeHtml(c.rarity || '');
  },

  priceLine: function (c) {
    return c.fin.map(function (f) { return f + ' ' + Commands.money(c.px[f]); }).join(' · ') || 'no price';
  },

  hintLines_: function (parsed) {
    return (parsed.errors || []).map(function (e) { return '<i>' + Telegram_escapeHtml(e) + '</i>'; });
  },

  search_: function (arg, reply, cmd, chatId) {
    if (!arg) return reply('Usage: /' + cmd + ' riven exile sig  or  /' + cmd + ' RAD 173*');
    var index = BotData.index();
    if (!index) return reply(NO_DATA);
    var res = Search_run(index, arg, 8);
    var lines = Commands.header((cmd === 'add' ? 'Add' : 'Search') + '</b> · <b>' + Telegram_escapeHtml(arg))
      .concat(Commands.hintLines_(res.parsed));
    if (!res.results.length) return reply(lines.concat(['No cards found.']).join('\n'));
    var watched = Watchlist.keys(chatId);
    var keyboard = [];
    res.results.forEach(function (r, i) {
      var c = r.card;
      if (i) lines.push(Commands.DIVIDER);
      lines.push((i + 1) + '. ' + Commands.cardLine(c));
      lines.push('    ' + Commands.priceLine(c));
      var row = c.fin.map(function (f) {
        var on = watched[Watchlist.key(c.id, f)];
        return { text: (i + 1) + ' ' + (on ? '✓ ' : '+ ') + f, callback_data: 'a:' + c.id + ':' + FINISH_CODE[f] };
      });
      if (Config.IMAGES_ENABLED) row.push({ text: (i + 1) + ' 🖼', callback_data: 'i:' + c.id });
      if (row.length) keyboard.push(row);
    });
    lines.push(Commands.DIVIDER);
    if (res.total > res.results.length) lines.push('<i>' + (res.total - res.results.length) + ' more. Add words to narrow it down.</i>');
    lines.push(Config.IMAGES_ENABLED ? 'Tap + to watch a finish, 🖼 for the card image.' : 'Tap a button to watch that finish.');
    reply(lines.join('\n'), keyboard.length ? { inline_keyboard: keyboard } : null, Commands.sourceLine(res.results[0].card));
  },

  remove_: function (arg, reply, chatId) {
    var rows = Watchlist.forChat(chatId);
    if (!rows.length) return reply('The watchlist is empty. Use /add to watch a card.');
    var index = BotData.index();
    if (arg && index) {
      var ids = {};
      Search_run(index, arg, 500).results.forEach(function (r) { ids[r.productId] = true; });
      rows = rows.filter(function (w) { return ids[w.productId]; });
      if (!rows.length) return reply('No watched cards match <b>' + Telegram_escapeHtml(arg) + '</b>.');
    }
    var lines = Commands.header('Remove').concat(['Tap a button to stop watching:', Commands.DIVIDER]);
    var keyboard = [];
    rows.forEach(function (w, i) {
      var c = index && index.byId[w.productId];
      if (i) lines.push(Commands.DIVIDER);
      lines.push((i + 1) + '. ' + (c ? Commands.cardLine(c) : 'Product ' + w.productId) + ' · ' + w.finish);
      keyboard.push([{ text: (i + 1) + ' − ' + w.finish, callback_data: 'r:' + w.productId + ':' + FINISH_CODE[w.finish] }]);
    });
    reply(lines.join('\n'), { inline_keyboard: keyboard });
  },

  list_: function (reply, chatId) {
    var rows = Watchlist.forChat(chatId);
    if (!rows.length) return reply('The watchlist is empty. Use /add to watch a card.');
    var index = BotData.index();
    var lines = Commands.header('Watchlist (' + rows.length + ')');
    rows.forEach(function (w, i) {
      var c = index && index.byId[w.productId];
      if (i) lines.push(Commands.DIVIDER);
      var head = (c ? Commands.cardLine(c) : 'Product ' + w.productId) + ' · ' + w.finish;
      var now = c && c.px ? c.px[w.finish] : undefined;
      var tail;
      if (w.status === 'missing' || now === undefined) {
        tail = 'not in current data';
      } else {
        var change = w.baselinePrice ? ((now - w.baselinePrice) / w.baselinePrice) * 100 : null;
        tail = (change === null ? '' : Commands.moveMark(change) + ' ') + Commands.money(now) +
          (change === null ? '' : ' (' + Commands.pct(change) + ' since added at ' + Commands.money(w.baselinePrice) + ')');
      }
      lines.push(head);
      lines.push('    ' + tail);
    });
    lines.push(Commands.DIVIDER);
    lines.push('Alert threshold ' + Config.alertPct(chatId) + '%.');
    reply(lines.join('\n'), null, Commands.sourceLine(null));
  },

  pct: function (v) {
    var s = Math.abs(v).toFixed(1) + '%';
    return v > 0 ? '+' + s : v < 0 ? '−' + s : s;
  },

  price_: function (arg, reply, chatId) {
    if (!arg) return reply('Usage: /price irelia blade dancer');
    var index = BotData.index();
    if (!index) return reply(NO_DATA);
    var res = Search_run(index, arg, 3);
    var lines = Commands.header('Prices</b> · <b>' + Telegram_escapeHtml(arg)).concat(Commands.hintLines_(res.parsed));
    if (!res.results.length) return reply(lines.concat(['No cards found.']).join('\n'));
    // Top match as a photo (spec 13); the text reply follows either way.
    if (Config.IMAGES_ENABLED) try {
      var top = res.results[0].card;
      Images.sendPhoto(chatId, top, index, Commands.cardLine(top) + '\n' + Commands.priceLine(top));
    } catch (e) {
      Log.warn('images', 'price photo failed: ' + (e && e.message));
    }
    res.results.forEach(function (r, i) {
      if (i) lines.push(Commands.DIVIDER);
      lines.push(Commands.cardLine(r.card));
      lines.push('    ' + Commands.priceLine(r.card));
    });
    reply(lines.join('\n'), null, Commands.sourceLine(res.results[0].card));
  },

  alert_: function (arg, reply, chatId) {
    if (!arg) return reply('Alert threshold is ' + Config.alertPct(chatId) + '%. Change it with /alert 10. /alerts shows each card.');
    if (!/^\d+(\.\d+)?$/.test(arg) || Number(arg) < 1 || Number(arg) > 100) {
      return reply('Give a percent from 1 to 100, for example /alert 10');
    }
    Config.setAlertPct(chatId, Number(arg));
    reply('Alert threshold set to ' + Number(arg) + '%.');
  },

  helpText: function () {
    return [
      '<b>Riftbound price bot</b>',
      Commands.DIVIDER,
      '/search &lt;query&gt; find cards, tap + to watch',
      '/add &lt;query&gt; same as /search',
      '/remove [query] stop watching',
      '/list watched cards and price change',
      "/daily today's price change, highest first",
      '/alerts alert prices for each watched card',
      '/price &lt;query&gt; prices of the top 3 matches',
      '/alert [percent] show or set the alert threshold',
      Commands.DIVIDER,
      '<b>Queries</b>: names (typos ok), numbers like <code>RAD 173*</code> or <code>173</code>, plus filter words:',
      'type: leg, cu, unit, spell, gear, bf, rune, token',
      'rarity: common, uc, rare, ep, sc',
      'variant: aa, on, sig, ult, sp, promo',
      'finish: foil, normal, cf, uf',
      'domain: fury/red, calm/green, mind/blue, body/orange, chaos/purple, order/yellow',
      'set: ogn, sfd, unl, ven, rad, ...',
      'Single letters need a key: type:U, rarity:R, ...',
      'Example: <code>/add jinx foil red</code>',
      Commands.DIVIDER,
      'This bot was created by @donininic. Please contact me if there are any errors or if you have any suggestions!',
    ].join('\n');
  },

  // a:<productId>:<N|F> add, r:<productId>:<N|F> remove.
  callback_: function (cq) {
    var answer = function (text) {
      tg('answerCallbackQuery', { callback_query_id: cq.id, text: text });
    };
    try {
      var img = /^i:(\d{1,12})$/.exec(cq.data || '');
      if (img) return Commands.imageButton_(cq, Number(img[1]), answer);
      var m = /^([ar]):(\d{1,12}):([NF])$/.exec(cq.data || '');
      if (!m) return answer('Unknown button');
      var action = m[1];
      var pid = Number(m[2]);
      var finish = FINISH_NAME[m[3]];
      var text;
      if (action === 'a') {
        var index = BotData.index();
        var card = index && index.byId[pid];
        var user = cq.from ? [cq.from.first_name, cq.from.last_name].filter(Boolean).join(' ') +
          (cq.from.username ? ' @' + cq.from.username : '') + ' (' + cq.from.id + ')' : 'unknown';
        var res = card ? Watchlist.add(card, finish, user, cq.message.chat.id) : 'missing';
        text = { added: 'Added', exists: 'Already on the list', full: 'The watchlist is full (100)', missing: 'Not in the current data' }[res];
      } else {
        text = Watchlist.remove(pid, finish, cq.message.chat.id) ? 'Removed' : 'Not on the list';
      }
      answer(text);
      if (text === 'Added' || text === 'Removed') Commands.updateButtons_(cq, action);
    } catch (e) {
      answer('Something went wrong');
      throw e;
    }
  },

  imageButton_: function (cq, pid, answer) {
    if (!Config.IMAGES_ENABLED) return answer('Card images are turned off');
    var index = BotData.index();
    var card = index && index.byId[pid];
    if (!card) return answer('Not in the current data');
    var sent = false;
    try {
      sent = Images.sendPhoto(cq.message.chat.id, card, index, Commands.cardLine(card) + '\n' + Commands.priceLine(card));
    } catch (e) {
      Log.warn('images', 'image button failed: ' + (e && e.message));
    }
    answer(sent ? 'Image sent' : 'No image for this card');
  },

  updateButtons_: function (cq, action) {
    var msg = cq.message;
    if (!msg || !msg.reply_markup || !msg.reply_markup.inline_keyboard) return;
    var rows = msg.reply_markup.inline_keyboard.map(function (row) {
      return row.filter(function (b) { return !(action === 'r' && b.callback_data === cq.data); }).map(function (b) {
        if (action === 'a' && b.callback_data === cq.data) return { text: b.text.replace('+ ', '✓ '), callback_data: b.callback_data };
        return { text: b.text, callback_data: b.callback_data };
      });
    }).filter(function (row) { return row.length; });
    tg('editMessageReplyMarkup', { chat_id: msg.chat.id, message_id: msg.message_id, reply_markup: { inline_keyboard: rows } });
  },
};
