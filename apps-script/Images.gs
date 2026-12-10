// Card images from the Nine-Tailed Fox API (spec 13). Looked up lazily, one name at a time,
// cached in Drive (riftbound-images.json) and CacheService. Never a wrong image: an exact
// match on set, prefix, number and suffix, or none.

var IMAGES_API = 'https://api.ninetailedfox.gg/card/';
var IMAGES_HOST = 'https://images.ninetailedfox.gg/images/'; // the docs omit /images/
var IMAGES_RETRY_NONE_MS = 7 * 86400000;
var IMAGES_GAP_MS = 1000;

// Pure: names to try, in order. Legends are listed by archetype alone ("The Exile").
function Images_lookupNames(card) {
  var base = card.base || '';
  var arch = card.arch || '';
  var isLegend = (card.type || []).indexOf('legend') !== -1;
  var names = isLegend ? [arch, base] : [base, arch];
  return names.filter(function (n, i) { return n && names.indexOf(n) === i; });
}

// Pure: "066" -> {pre:'', num:66, sfx:''}, "SP4" -> {pre:'SP', num:4}, "301*" -> {sfx:'*'}.
function Images_parseNumber_(text) {
  var m = /^([A-Z]*)(\d+)([a-z*]*)$/i.exec(String(text || '').trim());
  return m ? { pre: m[1].toUpperCase(), num: Number(m[2]), sfx: m[3].toLowerCase() } : null;
}

// Pure: the API row for this exact printing, or null.
function Images_pick(card, rows) {
  var want = { pre: (card.pre || '').toUpperCase(), num: card.num, sfx: card.sfx || '' };
  var hits = (rows || []).filter(function (r) {
    var n = Images_parseNumber_(r.number);
    return n && String(r.set || '').toUpperCase() === String(card.set || '').toUpperCase() &&
      n.pre === want.pre && n.num === want.num && n.sfx === want.sfx && r.image_path;
  });
  return hits.length === 1 ? hits[0] : null;
}

// Pure: public URL of an image_path ("ogn/loose-cannon-301*.webp" -> encoded).
function Images_url(imagePath) {
  return IMAGES_HOST + String(imagePath).split('/').map(encodeURIComponent).join('/');
}

var Images = {
  MAP_VERSION: 2,
  memo_: null,

  // { byId: { productId: { u: url|null, t: ms } }, fid: { url: telegram file_id } }
  load_: function () {
    if (Images.memo_) return Images.memo_;
    var map = { v: Images.MAP_VERSION, byId: {}, fid: {} };
    var id = Config.get('IMAGES_FILE_ID');
    if (id) {
      var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media', {
        headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true,
      });
      if (res.getResponseCode() === 200) {
        try { map = JSON.parse(res.getContentText()); } catch (e) { map = { v: Images.MAP_VERSION, byId: {}, fid: {} }; }
      }
    }
    // v1 recorded "no image" for any non-200 answer; drop those entries.
    if (map.v !== Images.MAP_VERSION) { map = { v: Images.MAP_VERSION, byId: {}, fid: map.fid || {} }; }
    map.byId = map.byId || {};
    map.fid = map.fid || {};
    Images.memo_ = map;
    return map;
  },

  save_: function () {
    var map = Images.memo_;
    if (!map) return;
    var blob = Utilities.newBlob(JSON.stringify(map), 'application/json', Config.FILES.images);
    var id = Config.get('IMAGES_FILE_ID');
    if (id) {
      try {
        Drive.Files.update({}, id, blob);
        return;
      } catch (e) {
        Log.warn('images', 'image map update failed, writing a new file: ' + (e && e.message));
      }
    }
    var created = Drive.Files.create({ name: Config.FILES.images, mimeType: 'application/json' }, blob, { fields: 'id' });
    Config.set('IMAGES_FILE_ID', created.id);
  },

  // One API request, at least 1 s after the previous one. Returns rows or null.
  fetchName_: function (name) {
    var cache = CacheService.getScriptCache();
    // After a refusal (403 bot challenge, 5xx), stop asking for 6 hours instead of hammering the site.
    if (cache.get('img:pause')) return null;
    var last = Number(cache.get('img:last') || 0);
    var wait = last + IMAGES_GAP_MS - Date.now();
    if (wait > 0) Utilities.sleep(wait);
    cache.put('img:last', String(Date.now()), 60);
    var res;
    try {
      res = UrlFetchApp.fetch(IMAGES_API + encodeURIComponent(name), { muteHttpExceptions: true, followRedirects: true });
    } catch (e) {
      Log.warn('images', 'API request failed: ' + (e && e.message));
      return null;
    }
    var code = res.getResponseCode();
    if (code === 404) return []; // the API's answer for "no card by this name"
    if (code !== 200) {
      // Anything else (403 from bot protection, 5xx...) is not "no image": log it and record nothing.
      Log.warn('images', 'API answered HTTP ' + code + ' for "' + name + '": ' + res.getContentText().slice(0, 120).replace(/\s+/g, ' ') +
        ' (image lookups paused for 6 h)');
      cache.put('img:pause', String(code), 21600);
      return null;
    }
    try { return JSON.parse(res.getContentText()).data || []; } catch (e) {
      Log.warn('images', 'API answered non-JSON for "' + name + '"');
      return null;
    }
  },

  // Image URL for an index card, or null. Looks the name up at most once (per 7 days if none).
  urlFor: function (card, index) {
    if (!Config.IMAGES_ENABLED) return null;
    var map = Images.load_();
    var hit = map.byId[card.id];
    if (hit && (hit.u || Date.now() - hit.t < IMAGES_RETRY_NONE_MS)) return hit.u;

    var names = Images_lookupNames(card);
    var found = null;
    var changed = false;
    for (var i = 0; i < names.length && !found; i++) {
      var rows = Images.fetchName_(names[i]);
      if (rows === null) return null; // API down: do not record "none"
      // Record every printing with this lookup name, so its siblings need no request.
      (index ? index.cards : [card]).forEach(function (c) {
        if (Images_lookupNames(c).indexOf(names[i]) === -1) return;
        var row = Images_pick(c, rows);
        if (row) { map.byId[c.id] = { u: Images_url(row.image_path), t: Date.now() }; changed = true; }
      });
      if (map.byId[card.id] && map.byId[card.id].u) found = map.byId[card.id].u;
    }
    if (!found) { map.byId[card.id] = { u: null, t: Date.now() }; changed = true; }
    if (changed) Images.save_();
    return found;
  },

  // Sends the card image with a caption. Returns true when a photo went out.
  sendPhoto: function (chatId, card, index, caption) {
    var url = Images.urlFor(card, index);
    if (!url) return false;
    var map = Images.load_();
    var res = tg('sendPhoto', { chat_id: chatId, photo: map.fid[url] || url, caption: caption, parse_mode: 'HTML' });
    if (!res.ok && map.fid[url]) {
      delete map.fid[url]; // stale file_id: try the URL once
      res = tg('sendPhoto', { chat_id: chatId, photo: url, caption: caption, parse_mode: 'HTML' });
    }
    if (!res.ok) {
      Log.warn('images', 'sendPhoto failed for ' + card.id + ': ' + res.errorCode + ' ' + res.description);
      return false;
    }
    Bot.noteSend(chatId);
    var sizes = (res.result && res.result.photo) || [];
    if (sizes.length) {
      var fid = sizes[sizes.length - 1].file_id;
      if (map.fid[url] !== fid) { map.fid[url] = fid; Images.save_(); }
    }
    return true;
  },

  // Ingest helper: productId -> URL table for the chart tab's image (mapped cards only).
  writeChartTable: function () {
    if (!Config.IMAGES_ENABLED) return 0;
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(Config.TABS.chart);
    if (!sh || !Config.get('IMAGES_FILE_ID')) return 0;
    var map = Images.load_();
    var rows = Object.keys(map.byId).filter(function (id) { return map.byId[id].u; })
      .map(function (id) { return [Number(id), map.byId[id].u]; });
    sh.getRange('AA1:AB').clearContent();
    if (rows.length) {
      if (sh.getMaxRows() < rows.length) sh.insertRowsAfter(sh.getMaxRows(), rows.length - sh.getMaxRows());
      sh.getRange(1, 27, rows.length, 2).setValues(rows);
    }
    return rows.length;
  },
};
