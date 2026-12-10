// Setup: resetAll() removes everything earlier runs made; install() builds a clean state.
// Running install() twice gives the same end state.

var PLACEHOLDER_TAB = '_';

function resetAll() {
  var removed = { triggers: 0, properties: [], files: [], tabs: [], webhook: 'skipped' };

  // 1. Triggers.
  ScriptApp.getProjectTriggers().forEach(function (t) {
    ScriptApp.deleteTrigger(t);
    removed.triggers += 1;
  });

  // Read the Drive file IDs before step 2 deletes the properties that hold them.
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  var fileIds = Config.FILE_ID_KEYS
    .map(function (k) { return all[k]; })
    .filter(function (id) { return id; });

  // 2. Properties, except the secrets.
  Object.keys(all).forEach(function (k) {
    if (Config.SECRET_KEYS.indexOf(k) === -1 && Config.KEEP_KEYS.indexOf(k) === -1) {
      props.deleteProperty(k);
      removed.properties.push(k);
    }
  });

  // 3. Drive files this script created: by stored ID, then by name.
  // Uses the Advanced Drive service (v3): with only the drive.file scope it
  // sees exactly the files this script created. DriveApp search needs full drive.
  var trashed = {};
  fileIds.forEach(function (id) {
    try {
      var f = Drive.Files.get(id, { fields: 'id,name,trashed' });
      if (!f.trashed) {
        Drive.Files.update({ trashed: true }, id);
        trashed[id] = f.name;
      }
    } catch (e) {
      Log.warn('setup', 'could not trash file ' + id + ': ' + (e && e.message));
    }
  });
  Object.keys(Config.FILES).forEach(function (key) {
    var name = Config.FILES[key];
    var res = Drive.Files.list({
      q: "name = '" + name.replace(/'/g, "\\'") + "' and trashed = false",
      fields: 'files(id,name)',
      pageSize: 100,
    });
    (res.files || []).forEach(function (f) {
      Drive.Files.update({ trashed: true }, f.id);
      trashed[f.id] = name;
    });
  });
  removed.files = Object.keys(trashed).map(function (id) { return trashed[id] + ' (' + id + ')'; });

  // 4. Tabs. Never leave the spreadsheet with zero tabs.
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Config.TAB_ORDER.forEach(function (key) {
    var sheet = ss.getSheetByName(Config.TABS[key]);
    if (!sheet) return;
    if (ss.getSheets().length === 1 && !ss.getSheetByName(PLACEHOLDER_TAB)) ss.insertSheet(PLACEHOLDER_TAB);
    ss.deleteSheet(sheet);
    removed.tabs.push(Config.TABS[key]);
  });
  // Let Sheets finish deleting large tabs before install() inserts new ones in the same run;
  // without this, insertSheet failed with "Service Spreadsheets failed while accessing document".
  SpreadsheetApp.flush();

  // 5. Drop any pending Telegram updates so nothing old is replayed.
  var token = Config.get('TELEGRAM_BOT_TOKEN');
  if (token) {
    try {
      var res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/deleteWebhook', {
        method: 'post',
        payload: { drop_pending_updates: 'true' },
        muteHttpExceptions: true,
      });
      var body = JSON.parse(res.getContentText() || '{}');
      removed.webhook = body.ok ? 'deleted, pending updates dropped' : 'failed: HTTP ' + res.getResponseCode() +
        (body.description ? ' ' + body.description : '');
    } catch (e) {
      removed.webhook = 'failed: ' + (e && e.message);
    }
  }

  // 6. The log tab is gone at this point, so this goes to the execution log.
  // install() repeats the summary in the new log tab.
  Log.info('setup', 'resetAll removed ' + JSON.stringify(removed));
  return removed;
}

function install() {
  // 1. Check secrets before touching anything.
  var missing = Config.SECRET_KEYS.filter(function (k) { return !Config.get(k); });
  if (missing.length) {
    var msg = 'install stopped: missing Script Properties: ' + missing.join(', ') +
      '. Set them in Apps Script > Project Settings > Script Properties. Nothing was changed.';
    console.error(msg);
    throw new Error(msg);
  }

  // 2. Clean slate.
  var removed = resetAll();

  // 3. Tabs with frozen header rows.
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Config.TAB_ORDER.forEach(function (key, i) {
    var sheet = ss.insertSheet(Config.TABS[key], i);
    var headers = Config.HEADERS[key];
    if (headers) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
  });

  buildChartTab();

  // 4. Properties.
  Config.set('SCHEMA_VERSION', Config.SCHEMA_VERSION);
  Config.set('ALERT_PCT', Config.DEFAULT_ALERT_PCT);

  // 5. Exactly one trigger.
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(1).create();

  // 6. Placeholder tab no longer needed.
  var placeholder = ss.getSheetByName(PLACEHOLDER_TAB);
  if (placeholder) ss.deleteSheet(placeholder);

  Log.info('setup', 'resetAll removed ' + JSON.stringify(removed));
  Log.info('setup', 'install done: ' + Config.TAB_ORDER.length + ' tabs, 1 trigger (tick every minute), SCHEMA_VERSION=' +
    Config.SCHEMA_VERSION + ', ALERT_PCT=' + Config.DEFAULT_ALERT_PCT);
  return { ok: true, removed: removed };
}
