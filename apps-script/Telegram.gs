// Telegram client and outbox. The bot token is in the URL, so the URL is never logged.

var TELEGRAM_MAX_LEN = 4000;
var OUTBOX_GAP_MS = 3100;          // 20 messages per minute per group
var OUTBOX_MAX_ATTEMPTS = 5;
var OUTBOX_KEEP_DAYS = 7;

function Telegram_escapeHtml(text) {
  return String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Splits on line breaks so no part exceeds max. A single line longer than max is cut.
function Telegram_split(text, max) {
  var limit = max || TELEGRAM_MAX_LEN;
  var parts = [];
  var cur = '';
  String(text).split('\n').forEach(function (line) {
    while (line.length > limit) {
      if (cur) { parts.push(cur); cur = ''; }
      parts.push(line.slice(0, limit));
      line = line.slice(limit);
    }
    var next = cur ? cur + '\n' + line : line;
    if (next.length > limit) { parts.push(cur); cur = line; } else { cur = next; }
  });
  if (cur || !parts.length) parts.push(cur);
  return parts;
}

// Spec 14: a group upgraded to a supergroup gets a new ID. Replace it wherever it is stored.
function Telegram_migrateChat_(oldId, newId) {
  if (Config.homeChat() === oldId) Config.set('TELEGRAM_CHAT_ID', newId);
  var list = String(Config.get('TELEGRAM_CHAT_IDS') || '');
  if (list) {
    Config.set('TELEGRAM_CHAT_IDS', list.split(',').map(function (x) { return x.trim() === oldId ? newId : x.trim(); }).join(','));
  }
  try {
    var rows = Watchlist.read();
    var changed = false;
    rows.forEach(function (w) { if (w.chatId === oldId) { w.chatId = newId; changed = true; } });
    if (changed) Watchlist.writeAll(rows);
  } catch (e) {
    Log.warn('telegram', 'watchlist chat ID not migrated: ' + (e && e.message));
  }
}

// Returns { ok, result, errorCode, description, retryAfter, retryable }.
function tg(method, params) {
  var token = Config.require('TELEGRAM_BOT_TOKEN');
  var call = function (p) {
    var res;
    try {
      res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(p || {}),
        muteHttpExceptions: true,
      });
    } catch (e) {
      return { ok: false, errorCode: null, description: 'network error: ' + Log.redact(e && e.message), retryable: true };
    }
    var code = res.getResponseCode();
    var body;
    try { body = JSON.parse(res.getContentText()); } catch (e) { body = {}; }
    if (body.ok) return { ok: true, result: body.result };
    var params = body.parameters || {};
    return {
      ok: false,
      errorCode: body.error_code || code,
      description: body.description || ('HTTP ' + code),
      retryAfter: params.retry_after || null,
      migrateTo: params.migrate_to_chat_id || null,
      retryable: code >= 500,
    };
  };

  var out = call(params);
  if (out.ok) return out;
  if (out.errorCode === 429) {
    Log.warn('telegram', method + ': 429, retry after ' + out.retryAfter + ' s');
  } else if (out.errorCode === 400 && out.migrateTo && params && params.chat_id) {
    Telegram_migrateChat_(String(params.chat_id), String(out.migrateTo));
    Log.warn('telegram', 'group was upgraded to a supergroup; its chat ID was updated');
    var p2 = {};
    Object.keys(params).forEach(function (k) { p2[k] = params[k]; });
    p2.chat_id = out.migrateTo;
    out = call(p2);
  } else if (out.errorCode === 403) {
    Config.set('BOT_BLOCKED', '1');
    Log.error('telegram', method + ': 403 ' + out.description + '. Sending stopped; run install() after re-adding the bot.');
  } else if (out.retryable) {
    Log.warn('telegram', method + ': retryable error ' + out.description);
  } else {
    Log.warn('telegram', method + ': ' + out.errorCode + ' ' + out.description);
  }
  return out;
}

var Outbox = {
  COL: { id: 0, createdAt: 1, chatId: 2, text: 3, replyMarkup: 4, notBefore: 5, attempts: 6, status: 7, lastError: 8 },

  sheet_: function () {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(Config.TABS.outbox);
    if (!sh) throw new Error('outbox tab is missing: run install()');
    return sh;
  },

  // One row per part. replyMarkup (object or null) goes on the last part.
  enqueue: function (chatId, text, replyMarkup) {
    return Outbox.enqueueParts(chatId, Telegram_split(text), replyMarkup);
  },

  enqueueParts: function (chatId, parts, replyMarkup) {
    var sh = Outbox.sheet_();
    var now = new Date().toISOString();
    var rows = parts.map(function (part, i) {
      var markup = i === parts.length - 1 && replyMarkup ? JSON.stringify(replyMarkup) : '';
      return [Utilities.getUuid(), now, String(chatId), part, markup, now, 0, 'queued', ''];
    });
    var start = sh.getLastRow() + 1;
    if (sh.getMaxRows() < start + rows.length - 1) sh.insertRowsAfter(sh.getMaxRows(), start + rows.length - 1 - sh.getMaxRows());
    var range = sh.getRange(start, 1, rows.length, 9);
    range.setNumberFormat('@');
    range.setValues(rows);
    return rows.length;
  },

  // Sends due rows, oldest first, until budgetMs is used. Returns { sent, failed, stoppedFor }.
  flush: function (budgetMs, nowFn) {
    var now = nowFn || function () { return Date.now(); };
    var started = now();
    var out = { sent: 0, failed: 0, stoppedFor: null };
    if (Config.get('BOT_BLOCKED') === '1') { out.stoppedFor = 'blocked'; return out; }
    var sh = Outbox.sheet_();
    var last = sh.getLastRow();
    if (last < 2) return out;
    var values = sh.getRange(2, 1, last - 1, 9).getValues();
    var C = Outbox.COL;
    var lastSend = 0;

    for (var i = 0; i < values.length; i++) {
      var row = values[i];
      if (row[C.status] !== 'queued') continue;
      if (new Date(row[C.notBefore]).getTime() > now()) continue;
      if (now() - started > budgetMs - OUTBOX_GAP_MS) { out.stoppedFor = 'budget'; break; }
      var wait = lastSend ? OUTBOX_GAP_MS - (now() - lastSend) : 0;
      if (wait > 0) Utilities.sleep(wait);

      var params = { chat_id: row[C.chatId], text: row[C.text], parse_mode: 'HTML', disable_web_page_preview: true };
      if (row[C.replyMarkup]) params.reply_markup = JSON.parse(row[C.replyMarkup]);
      var res = tg('sendMessage', params);
      lastSend = now();

      if (res.ok) {
        Bot.noteSend(row[C.chatId]);
        row[C.status] = 'sent';
        row[C.lastError] = '';
        out.sent += 1;
      } else if (res.retryAfter) {
        row[C.notBefore] = new Date(now() + res.retryAfter * 1000).toISOString();
        row[C.lastError] = '429 retry after ' + res.retryAfter + ' s';
        Outbox.writeRow_(sh, i, row);
        out.stoppedFor = 'retryAfter';
        break;
      } else if (res.errorCode === 403) {
        row[C.lastError] = '403 ' + res.description;
        Outbox.writeRow_(sh, i, row);
        out.stoppedFor = 'blocked';
        break;
      } else if (res.retryable) {
        row[C.attempts] = Number(row[C.attempts] || 0) + 1;
        row[C.notBefore] = new Date(now() + 60000).toISOString();
        row[C.lastError] = String(res.description).slice(0, 200);
        if (row[C.attempts] >= OUTBOX_MAX_ATTEMPTS) { row[C.status] = 'failed'; out.failed += 1; }
      } else {
        row[C.status] = 'failed';
        row[C.lastError] = (res.errorCode + ' ' + res.description).slice(0, 200);
        out.failed += 1;
      }
      Outbox.writeRow_(sh, i, row);
    }
    Outbox.cleanup_(sh, now());
    return out;
  },

  writeRow_: function (sh, i, row) {
    sh.getRange(i + 2, 1, 1, 9).setValues([row.map(function (v) { return v === null || v === undefined ? '' : String(v); })]);
  },

  // Drops sent/failed rows older than 7 days by rewriting the kept rows (never deleteRows,
  // which fails when every non-frozen row would go).
  cleanup_: function (sh, nowMs) {
    var last = sh.getLastRow();
    if (last < 2) return 0;
    var values = sh.getRange(2, 1, last - 1, 9).getValues();
    var C = Outbox.COL;
    var cutoff = nowMs - OUTBOX_KEEP_DAYS * 86400000;
    var keep = values.filter(function (r) {
      var done = r[C.status] === 'sent' || r[C.status] === 'failed';
      return !(done && new Date(r[C.createdAt]).getTime() < cutoff);
    });
    if (keep.length === values.length) return 0;
    sh.getRange(2, 1, values.length, 9).clearContent();
    if (keep.length) sh.getRange(2, 1, keep.length, 9).setValues(keep);
    return values.length - keep.length;
  },
};

// Command replies: sent at once. Only on 429 or a retryable error does the rest go to the outbox.
var Bot = {
  LIMIT_PER_MIN: 20,
  KEY: 'sends',

  // Sends per chat in the last minute (spec 14), kept in CacheService.
  recent_: function (chatId, nowMs) {
    var list = [];
    try { list = JSON.parse(CacheService.getScriptCache().get(Bot.KEY + ':' + chatId) || '[]'); } catch (e) { list = []; }
    return list.filter(function (t) { return t > nowMs - 60000; });
  },

  noteSend: function (chatId) {
    try {
      var now = Date.now();
      var list = Bot.recent_(chatId, now);
      list.push(now);
      CacheService.getScriptCache().put(Bot.KEY + ':' + chatId, JSON.stringify(list), 120);
    } catch (e) {
      // the counter is informational only
    }
  },

  footer: function (chatId, extra) {
    if (Number(chatId) > 0) return '<i>Chat limit about 1 message/sec</i>';
    var n = Bot.recent_(chatId, Date.now()).length + (extra || 0);
    return '<i>Group limit ' + Bot.LIMIT_PER_MIN + ' messages/min · ' + n + ' sent in the last minute</i>';
  },

  // source: optional line (HTML) naming where the prices come from, just above the limit line.
  reply: function (chatId, text, replyMarkup, source) {
    // The footer counts this reply too (one message unless it is very long).
    var parts = Telegram_split(text + '\n' + Commands.DIVIDER + '\n' + (source ? source + '\n' : '') + Bot.footer(chatId, 1));
    for (var i = 0; i < parts.length; i++) {
      var params = { chat_id: chatId, text: parts[i], parse_mode: 'HTML', disable_web_page_preview: true };
      if (i === parts.length - 1 && replyMarkup) params.reply_markup = replyMarkup;
      var res = tg('sendMessage', params);
      if (res.ok) { Bot.noteSend(chatId); continue; }
      if (res.retryAfter || res.retryable) {
        Outbox.enqueueParts(chatId, parts.slice(i), replyMarkup);
        var q = Outbox.sheet_();
        if (res.retryAfter) {
          // Respect Telegram's wait for the queued rows.
          var last = q.getLastRow();
          var first = last - (parts.length - i) + 1;
          var until = new Date(Date.now() + res.retryAfter * 1000).toISOString();
          q.getRange(first, 6, parts.length - i, 1).setValues(parts.slice(i).map(function () { return [until]; }));
        }
      }
      return false;
    }
    return true;
  },
};
