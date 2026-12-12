// Spec 15: /daily (change since the previous daily snapshot) and /alerts (alert prices per watched card).
// Read-only views. Daily_* and AlertsView_* are pure (no Apps Script globals) so Node tests call them.

function Daily_byName_(a, b) {
  return a.name.localeCompare(b.name) || a.w.finish.localeCompare(b.w.finish);
}

// rows: watchlist rows for one chat; index: search index with byId.
// -> { moves: [{ w, card, name, prev, now, change }], fresh: [...], gone: [...] }
function Daily_rank(rows, index) {
  var out = { moves: [], fresh: [], gone: [] };
  rows.forEach(function (w) {
    var card = index && index.byId ? index.byId[w.productId] : null;
    var now = card && card.px ? card.px[w.finish] : undefined;
    var name = card ? card.name : 'Product ' + w.productId;
    var item = { w: w, card: card, name: name, now: now, prev: null, change: null };
    if (!card || w.status === 'missing' || typeof now !== 'number') return out.gone.push(item);
    var prev = card.pp ? card.pp[w.finish] : undefined;
    if (typeof prev !== 'number' || !(prev > 0)) return out.fresh.push(item);
    item.prev = prev;
    item.change = (now - prev) / prev * 100;
    out.moves.push(item);
  });
  out.moves.sort(function (a, b) { return (b.change - a.change) || Daily_byName_(a, b); });
  out.fresh.sort(Daily_byName_);
  out.gone.sort(Daily_byName_);
  return out;
}

function Daily_label_(item) {
  return (item.card ? Commands.cardLine(item.card) : Telegram_escapeHtml(item.name)) + ' · ' + item.w.finish;
}

function Daily_names_(items) {
  return items.map(function (x) { return Telegram_escapeHtml(x.name) + ' · ' + x.w.finish; }).join('; ');
}

// ranked: Daily_rank output; dateText / prevDateText: formatted stamps (prevDateText null on day one).
function Daily_format(ranked, dateText, prevDateText) {
  var lines = ['<b>Daily change</b> · ' + dateText + (prevDateText ? ' vs ' + prevDateText : ''), Commands.DIVIDER];
  if (!prevDateText) lines.push('No previous day yet. Changes show after the next daily sync.');
  ranked.moves.forEach(function (m, i) {
    if (i) lines.push(Commands.DIVIDER);
    lines.push((i + 1) + '. ' + Commands.moveMark(m.change) + ' ' + Daily_label_(m));
    lines.push('    ' + Commands.money(m.prev) + ' → ' + Commands.money(m.now) + ' (' + Commands.pct(m.change) + ')');
  });
  var tail = [];
  if (ranked.fresh.length) tail.push((prevDateText ? 'New today: ' : 'Today: ') + ranked.fresh.map(function (x) {
    return Telegram_escapeHtml(x.name) + ' · ' + x.w.finish + ' ' + Commands.money(x.now);
  }).join('; '));
  if (ranked.gone.length) tail.push('Not in current data: ' + Daily_names_(ranked.gone));
  if (tail.length) {
    if (ranked.moves.length) lines.push(Commands.DIVIDER);
    lines = lines.concat(tail);
  }
  return lines.join('\n');
}

// rows: watchlist rows for one chat; pct: the chat's threshold.
// -> { on: [{ w, card, name, ref, up, down, now, change }], off: [{ ..., reason }] }
function AlertsView_rows(rows, index, pct) {
  var out = { on: [], off: [] };
  rows.forEach(function (w) {
    var card = index && index.byId ? index.byId[w.productId] : null;
    var now = card && card.px ? card.px[w.finish] : undefined;
    var item = { w: w, card: card, name: card ? card.name : 'Product ' + w.productId, ref: w.lastAlertPrice, now: now };
    if (!card || w.status === 'missing' || typeof now !== 'number') {
      item.reason = 'not in current data';
      return out.off.push(item);
    }
    if (!(typeof item.ref === 'number' && item.ref > 0)) {
      item.reason = 'no reference price yet (set at the next sync)';
      return out.off.push(item);
    }
    item.up = item.ref * (1 + pct / 100);
    item.down = item.ref * (1 - pct / 100);
    item.change = (now - item.ref) / item.ref * 100;
    out.on.push(item);
  });
  out.on.sort(function (a, b) { return (Math.abs(b.change) - Math.abs(a.change)) || Daily_byName_(a, b); });
  out.off.sort(Daily_byName_);
  return out;
}

function AlertsView_format(view, pct) {
  var lines = ['<b>Active alerts</b> · threshold ' + pct + '%', Commands.DIVIDER];
  var n = 0;
  view.on.forEach(function (a) {
    if (n++) lines.push(Commands.DIVIDER);
    lines.push(n + '. 🔔 ' + Daily_label_(a));
    lines.push('    Alerts at ≥ ' + Commands.money(a.up) + ' or ≤ ' + Commands.money(a.down) + ' · ref ' + Commands.money(a.ref));
    lines.push('    Now ' + Commands.money(a.now) + ' (' + Commands.pct(a.change) + ')');
  });
  view.off.forEach(function (a) {
    if (n++) lines.push(Commands.DIVIDER);
    lines.push(n + '. 🔕 ' + Daily_label_(a));
    lines.push('    Off · ' + a.reason);
  });
  lines.push(Commands.DIVIDER);
  lines.push(view.on.length + ' on, ' + view.off.length + ' off. Checked once a day after the sync. Change the threshold with /alert 10.');
  return lines.join('\n');
}

// Spec 16: the text posted to a chat after an ingest (the /daily view plus a pointer to the commands).
function Daily_postText(ranked, dateText, prevDateText, source) {
  return Daily_format(ranked, dateText, prevDateText) + '\n' + Commands.DIVIDER + '\n' +
    '/daily any time · /alerts for alert prices' + (source ? '\n' + source : '');
}

// Command glue (reads Apps Script services through Watchlist, BotData, Config, Utilities).
var Daily = {
  dateText_: function (stamp) {
    if (!stamp) return null;
    var iso = String(stamp).replace(/([+-]\d\d)(\d\d)$/, '$1:$2');
    return Utilities.formatDate(new Date(iso), Config.TIME_ZONE, 'd MMM yyyy');
  },

  daily: function (reply, chatId) {
    var index = BotData.index();
    if (!index) return reply(NO_DATA);
    var rows = Watchlist.forChat(chatId);
    if (!rows.length) return reply('The watchlist is empty. Use /add to watch a card.');
    var text = Daily_format(Daily_rank(rows, index), Daily.dateText_(index.stamp), Daily.dateText_(index.prevStamp));
    reply(text, null, Commands.sourceLine(null));
  },

  // Spec 16, ingest step 6.6: queue the daily view for every allowed chat with a watchlist.
  // index: the index built in step 4. Returns the number of outbox rows queued.
  post: function (index) {
    if (!Config.DAILY_POST_ENABLED || !index || !index.prevStamp) return 0;
    if (!index.byId) {
      // A freshly built index has only cards; build the lookup here without touching the saved file.
      var byId = {};
      (index.cards || []).forEach(function (c) { byId[c.id] = c; });
      index = { stamp: index.stamp, prevStamp: index.prevStamp, byId: byId };
    }
    var rows = Watchlist.read();
    var chats = [];
    rows.forEach(function (w) { if (chats.indexOf(String(w.chatId)) === -1) chats.push(String(w.chatId)); });
    var dateText = Daily.dateText_(index.stamp);
    var prevText = Daily.dateText_(index.prevStamp);
    var queued = 0;
    chats.forEach(function (chat) {
      if (!Config.isAllowedChat(chat)) return;
      var mine = rows.filter(function (w) { return String(w.chatId) === chat; });
      if (!mine.length) return;
      queued += Outbox.enqueue(chat, Daily_postText(Daily_rank(mine, index), dateText, prevText, Commands.sourceLine(null)), null);
    });
    return queued;
  },

  alerts: function (reply, chatId) {
    var index = BotData.index();
    if (!index) return reply(NO_DATA);
    var rows = Watchlist.forChat(chatId);
    if (!rows.length) return reply('The watchlist is empty. Use /add to watch a card.');
    var pct = Config.alertPct(chatId);
    reply(AlertsView_format(AlertsView_rows(rows, index, pct), pct), null, Commands.sourceLine(null));
  },
};
