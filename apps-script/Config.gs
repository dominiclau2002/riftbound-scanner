// Config: Script Properties access and shared constants.
// Top level only defines values, so this file can be loaded in Node tests.

var Config = {
  SECRET_KEYS: ['INGEST_SECRET', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
  // Kept by resetAll() like the secrets, but not required by install() (spec 12, relay).
  KEEP_KEYS: ['RELAY_SECRET', 'TELEGRAM_WEBHOOK_URL', 'TELEGRAM_CHAT_IDS', 'ALERT_PCTS'],
  REDACT_KEYS: ['INGEST_SECRET', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'RELAY_SECRET', 'TELEGRAM_CHAT_IDS'],
  SCHEMA_VERSION: 1,
  // Bump with every web app deployment, so a stale deployment is easy to spot (doGet, status).
  CODE_VERSION: '2026-12-13.1',
  UNPRICED_LIMIT: 0.10,
  // Card images (spec 13). Off: the image site's bot challenge refuses Apps Script (HTTP 403).
  // The code stays; set true to turn the 🖼 button, /price photo and chart image back on.
  IMAGES_ENABLED: false,
  // Spec 16: post the /daily view to every chat with a watchlist after each ingest. false turns it off.
  DAILY_POST_ENABLED: true,
  DEFAULT_ALERT_PCT: 5,
  TIME_ZONE: 'Asia/Singapore',

  TABS: {
    latest: 'latest',
    history: 'history',
    chart: 'chart',
    watchlist: 'watchlist',
    outbox: 'outbox',
    log: 'log',
  },
  // Order the tabs appear in the sheet.
  TAB_ORDER: ['latest', 'history', 'chart', 'watchlist', 'outbox', 'log'],
  HEADERS: {
    latest: ['key', 'label', 'set', 'number', 'name', 'rarity', 'type', 'variant', 'finish',
      'market', 'low', 'mid', 'highest listing', 'productId', 'url', 'stamp'],
    history: ['date', 'key', 'market'],
    watchlist: ['productId', 'finish', 'addedBy', 'addedAt', 'baselinePrice', 'lastAlertPrice', 'status', 'chatId'],
    outbox: ['id', 'createdAt', 'chatId', 'text', 'replyMarkup', 'notBefore', 'attempts', 'status', 'lastError'],
    log: ['time', 'stage', 'level', 'message'],
    chart: null, // layout only, filled in stage 05
  },

  FILES: {
    snapshot: 'riftbound-snapshot.json',
    prevSnapshot: 'riftbound-snapshot.prev.json',
    index: 'riftbound-index.json',
    images: 'riftbound-images.json',
  },
  FILE_ID_KEYS: ['SNAPSHOT_FILE_ID', 'PREV_SNAPSHOT_FILE_ID', 'INDEX_FILE_ID', 'IMAGES_FILE_ID'],

  get: function (name) {
    return PropertiesService.getScriptProperties().getProperty(name);
  },

  set: function (name, value) {
    PropertiesService.getScriptProperties().setProperty(name, String(value));
  },

  // Throws naming the property, never its value.
  require: function (name) {
    var value = Config.get(name);
    if (value === null || value === undefined || value === '') {
      throw new Error('Missing Script Property ' + name +
        '. Set it in Apps Script > Project Settings > Script Properties.');
    }
    return value;
  },

  // Current values of the secret properties, for redaction. Lists are split. Empty ones are skipped.
  secretValues: function () {
    var props = PropertiesService.getScriptProperties();
    var out = [];
    Config.REDACT_KEYS.forEach(function (k) {
      var v = props.getProperty(k);
      if (v === null || v === undefined) return;
      String(v).split(',').forEach(function (x) { x = x.trim(); if (x) out.push(x); });
    });
    return out;
  },

  // Spec 14: the home chat plus TELEGRAM_CHAT_IDS.
  homeChat: function () { return String(Config.get('TELEGRAM_CHAT_ID') || ''); },

  allowedChats: function () {
    var list = [Config.homeChat()].concat(String(Config.get('TELEGRAM_CHAT_IDS') || '').split(','));
    return list.map(function (x) { return x.trim(); }).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
  },

  isAllowedChat: function (chatId) { return Config.allowedChats().indexOf(String(chatId)) !== -1; },

  // Per-chat alert threshold: ALERT_PCTS[chat], else ALERT_PCT for the home chat, else the default.
  alertPct: function (chatId) {
    var map = {};
    try { map = JSON.parse(Config.get('ALERT_PCTS') || '{}'); } catch (e) { map = {}; }
    if (map[String(chatId)] !== undefined) return Number(map[String(chatId)]);
    if (String(chatId) === Config.homeChat() && Config.get('ALERT_PCT')) return Number(Config.get('ALERT_PCT'));
    return Config.DEFAULT_ALERT_PCT;
  },

  setAlertPct: function (chatId, pct) {
    var map = {};
    try { map = JSON.parse(Config.get('ALERT_PCTS') || '{}'); } catch (e) { map = {}; }
    map[String(chatId)] = Number(pct);
    Config.set('ALERT_PCTS', JSON.stringify(map));
  },
};
