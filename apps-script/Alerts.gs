// Alerts: ingest step 6.5. Compares watched rows with the new snapshot and queues one message.

var Alerts = {
  // Pure: rows (watchlist) + snapshot -> { rows (updated copies), lines, missing, back }.
  compute: function (rows, snap, pct) {
    var byKey = {};
    snap.products.forEach(function (p) {
      Object.keys(p.finishes || {}).forEach(function (f) { byKey[p.productId + '|' + f] = { p: p, f: p.finishes[f] }; });
    });
    var out = { rows: [], moves: [], missing: [], back: [] };
    rows.forEach(function (w0) {
      var w = {};
      Object.keys(w0).forEach(function (k) { w[k] = w0[k]; });
      out.rows.push(w);
      if (w.status !== 'active' && w.status !== 'missing') return;
      var hit = byKey[w.productId + '|' + w.finish];
      if (!hit) {
        if (w.status !== 'missing') out.missing.push(w);
        w.status = 'missing';
        return;
      }
      var market = hit.f.market;
      if (market === null || market === undefined) return;
      if (w.status === 'missing') { w.status = 'active'; out.back.push({ w: w, p: hit.p }); }
      if (!w.lastAlertPrice) { w.lastAlertPrice = market; return; }
      var change = (market - w.lastAlertPrice) / w.lastAlertPrice * 100;
      if (Math.abs(change) >= pct) {
        out.moves.push({ w: w, p: hit.p, from: w.lastAlertPrice, to: market, change: change });
        w.lastAlertPrice = market;
      }
    });
    out.moves.sort(function (a, b) { return Math.abs(b.change) - Math.abs(a.change); });
    return out;
  },

  format: function (result, dateText, pct, namesById) {
    if (!result.moves.length && !result.missing.length && !result.back.length) return null;
    var esc = Telegram_escapeHtml;
    var label = function (p, finish) {
      return '<b>' + esc(p.name) + '</b> · ' + Commands.numberHtml((p.number && p.number.display) || p.setCode || '') + ' · ' + finish;
    };
    var lines = ['<b>Riftbound price alerts</b> · ' + dateText, Commands.DIVIDER];
    result.moves.forEach(function (m, i) {
      if (i) lines.push(Commands.DIVIDER);
      lines.push(Commands.moveMark(m.change) + ' ' + label(m.p, m.w.finish));
      lines.push('   ' + Commands.money(m.from) + ' → ' + Commands.money(m.to) + ' (' + Commands.pct(m.change) + ')');
    });
    if (result.back.length) {
      lines.push(Commands.DIVIDER);
      lines.push('Back in the data: ' + result.back.map(function (b) { return esc(b.p.name) + ' · ' + b.w.finish; }).join('; '));
    }
    if (result.missing.length) {
      lines.push(Commands.DIVIDER);
      lines.push("Not in today's data: " + result.missing.map(function (w) {
        return esc((namesById && namesById[w.productId]) || ('product ' + w.productId)) + ' · ' + w.finish;
      }).join('; '));
    }
    lines.push(Commands.DIVIDER);
    lines.push('Threshold ' + pct + '%. /list for all watched cards.');
    lines.push(Commands.sourceLine(null));
    return lines.join('\n');
  },

  // Returns the number of outbox rows queued. One message per chat, each with that chat's threshold.
  run: function (snap, opts) {
    if (opts && opts.forceError) throw new Error('forced alerts failure');
    var rows = Watchlist.read();
    if (!rows.length) return 0;
    var names = (opts && opts.oldNames) || {};
    var iso = String(snap.stamp).replace(/([+-]\d\d)(\d\d)$/, '$1:$2');
    var dateText = Utilities.formatDate(new Date(iso), Config.TIME_ZONE, 'd MMM yyyy');
    var chats = [];
    rows.forEach(function (w) { if (chats.indexOf(w.chatId) === -1) chats.push(w.chatId); });
    var updated = [];
    var queued = 0;
    chats.forEach(function (chat) {
      var mine = rows.filter(function (w) { return w.chatId === chat; });
      var pct = Config.alertPct(chat);
      var result = Alerts.compute(mine, snap, pct);
      updated = updated.concat(result.rows);
      var text = Alerts.format(result, dateText, pct, names);
      // Only chats still on the allowlist get messages; their rows are kept either way.
      if (text && Config.isAllowedChat(chat)) queued += Outbox.enqueue(chat, text, null);
    });
    Watchlist.writeAll(updated);
    return queued;
  },
};
