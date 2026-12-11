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

  alerts: function (reply, chatId) {
    var index = BotData.index();
    if (!index) return reply(NO_DATA);
    var rows = Watchlist.forChat(chatId);
    if (!rows.length) return reply('The watchlist is empty. Use /add to watch a card.');
    var pct = Config.alertPct(chatId);
    reply(AlertsView_format(AlertsView_rows(rows, index, pct), pct), null, Commands.sourceLine(null));
  },
};
