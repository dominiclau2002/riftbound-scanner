// Config: Script Properties access and shared constants.
// Top level only defines values, so this file can be loaded in Node tests.

var Config = {
  SECRET_KEYS: ['INGEST_SECRET', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
  // Kept by resetAll() like the secrets, but not required by install() (spec 12, relay).
  KEEP_KEYS: ['RELAY_SECRET', 'TELEGRAM_WEBHOOK_URL'],
  REDACT_KEYS: ['INGEST_SECRET', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'RELAY_SECRET'],
  SCHEMA_VERSION: 1,
  // Bump with every web app deployment, so a stale deployment is easy to spot (doGet, status).
  CODE_VERSION: '2026-12-10.7',
  UNPRICED_LIMIT: 0.10,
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
    watchlist: ['productId', 'finish', 'addedBy', 'addedAt', 'baselinePrice', 'lastAlertPrice', 'status'],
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

  // Current values of the secret properties, for redaction. Empty ones are skipped.
  secretValues: function () {
    var props = PropertiesService.getScriptProperties();
    return Config.REDACT_KEYS
      .map(function (k) { return props.getProperty(k); })
      .filter(function (v) { return v !== null && v !== undefined && String(v).length > 0; });
  },
};
