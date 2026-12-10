// Watchlist tab and bot data access. Commands write only the watchlist tab and the outbox.

var FINISH_CODE = { Normal: 'N', Foil: 'F' };
var FINISH_NAME = { N: 'Normal', F: 'Foil' };

var Watchlist = {
  MAX: 100, // per chat
  COLS: 8,

  sheet_: function () {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(Config.TABS.watchlist);
    if (!sh) throw new Error('watchlist tab is missing: run install()');
    return sh;
  },

  // All rows: [{ productId, finish, addedBy, addedAt, baselinePrice, lastAlertPrice, status, chatId }].
  // Rows from before spec 14 have no chatId and belong to the home chat.
  read: function () {
    var sh = Watchlist.sheet_();
    var last = sh.getLastRow();
    if (last < 2) return [];
    var home = Config.homeChat();
    return sh.getRange(2, 1, last - 1, Watchlist.COLS).getValues()
      .filter(function (r) { return r[0] !== '' && r[0] !== null; })
      .map(function (r) {
        return {
          productId: Number(r[0]), finish: String(r[1]), addedBy: String(r[2]), addedAt: String(r[3]),
          baselinePrice: r[4] === '' ? null : Number(r[4]), lastAlertPrice: r[5] === '' ? null : Number(r[5]),
          status: String(r[6] || 'active'), chatId: String(r[7] === '' || r[7] === null || r[7] === undefined ? home : r[7]),
        };
      });
  },

  forChat: function (chatId) {
    return Watchlist.read().filter(function (w) { return w.chatId === String(chatId); });
  },

  // Rewrites all rows and the header (small tab). Never deleteRows.
  writeAll: function (rows) {
    var sh = Watchlist.sheet_();
    var last = sh.getLastRow();
    sh.getRange(1, 1, 1, Watchlist.COLS).setValues([Config.HEADERS.watchlist]).setFontWeight('bold');
    if (last > 1) sh.getRange(2, 1, last - 1, Watchlist.COLS).clearContent();
    if (!rows.length) return;
    sh.getRange(2, 2, rows.length, 3).setNumberFormat('@');
    sh.getRange(2, 5, rows.length, 2).setNumberFormat('$0.00');
    sh.getRange(2, 8, rows.length, 1).setNumberFormat('@');
    sh.getRange(2, 1, rows.length, Watchlist.COLS).setValues(rows.map(function (w) {
      return [w.productId, w.finish, Log.safeCell_(w.addedBy), w.addedAt,
        w.baselinePrice === null ? '' : w.baselinePrice, w.lastAlertPrice === null ? '' : w.lastAlertPrice,
        w.status, String(w.chatId)];
    }));
  },

  key: function (productId, finish) { return productId + '|' + finish; },

  keys: function (chatId) {
    var set = {};
    Watchlist.forChat(chatId).forEach(function (w) { set[Watchlist.key(w.productId, w.finish)] = true; });
    return set;
  },

  // -> 'added' | 'exists' | 'full' | 'missing'
  add: function (card, finish, user, chatId) {
    if (!card || !card.px || card.px[finish] === undefined || card.px[finish] === null) return 'missing';
    var chat = String(chatId);
    var rows = Watchlist.read();
    var mine = rows.filter(function (w) { return w.chatId === chat; });
    if (mine.some(function (w) { return w.productId === card.id && w.finish === finish; })) return 'exists';
    if (mine.length >= Watchlist.MAX) return 'full';
    var price = card.px[finish];
    rows.push({
      productId: card.id, finish: finish, addedBy: user, addedAt: new Date().toISOString(),
      baselinePrice: price, lastAlertPrice: price, status: 'active', chatId: chat,
    });
    Watchlist.writeAll(rows);
    return 'added';
  },

  // -> true when a row was removed
  remove: function (productId, finish, chatId) {
    var chat = String(chatId);
    var rows = Watchlist.read();
    var kept = rows.filter(function (w) { return !(w.chatId === chat && w.productId === productId && w.finish === finish); });
    if (kept.length === rows.length) return false;
    Watchlist.writeAll(kept);
    return true;
  },
};

// Search index for the bot: per execution, then CacheService (chunks keyed by LAST_STAMP),
// then the Drive file.
var BotData = {
  memo_: null,
  CHUNK: 90000,
  TTL: 21600,

  index: function () {
    var stamp = Config.get('LAST_STAMP');
    var fileId = Config.get('INDEX_FILE_ID');
    if (!stamp || !fileId) return null;
    if (BotData.memo_ && BotData.memo_.stamp === stamp) return BotData.memo_.index;
    var cache = CacheService.getScriptCache();
    var key = 'idx:' + stamp;
    var text = null;
    var n = Number(cache.get(key + ':n') || 0);
    if (n) {
      var names = [];
      for (var i = 0; i < n; i++) names.push(key + ':' + i);
      var got = cache.getAll(names);
      if (names.every(function (k) { return got[k] !== undefined && got[k] !== null; })) {
        text = names.map(function (k) { return got[k]; }).join('');
      }
    }
    if (text === null) {
      var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '?alt=media', {
        headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
        muteHttpExceptions: true,
      });
      if (res.getResponseCode() !== 200) throw new Error('index file read failed: HTTP ' + res.getResponseCode());
      text = res.getContentText();
      var chunks = {};
      var count = Math.ceil(text.length / BotData.CHUNK);
      for (var c = 0; c < count; c++) chunks[key + ':' + c] = text.slice(c * BotData.CHUNK, (c + 1) * BotData.CHUNK);
      try {
        cache.putAll(chunks, BotData.TTL);
        cache.put(key + ':n', String(count), BotData.TTL);
      } catch (e) {
        Log.warn('bot', 'index cache put failed: ' + (e && e.message));
      }
    }
    var index = JSON.parse(text);
    index.byId = {};
    index.cards.forEach(function (c) { index.byId[c.id] = c; });
    BotData.memo_ = { stamp: stamp, index: index };
    return index;
  },
};
