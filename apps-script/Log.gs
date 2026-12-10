// Log: writes to the `log` tab (time, stage, level, message) and to console.
// Every message passes through Log.redact first. If the tab does not exist
// (for example during resetAll), the line goes to console only.

var Log = {
  MAX_ROWS: 2000,
  TRIM_ROWS: 500,

  info: function (stage, msg) { Log.write_('INFO', stage, msg); },
  warn: function (stage, msg) { Log.write_('WARN', stage, msg); },
  error: function (stage, msg) { Log.write_('ERROR', stage, msg); },

  // Replaces any current secret value with [redacted].
  redact: function (msg) {
    var secrets;
    try {
      secrets = Config.secretValues();
    } catch (e) {
      secrets = [];
    }
    return Log.redactWith(msg, secrets);
  },

  // Pure: replace every occurrence of each secret, longest first.
  redactWith: function (msg, secrets) {
    var text = Log.toText_(msg);
    var sorted = (secrets || [])
      .map(String)
      .filter(function (s) { return s.length > 0; })
      .sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < sorted.length; i++) {
      text = text.split(sorted[i]).join('[redacted]');
    }
    return text;
  },

  toText_: function (msg) {
    if (msg === null || msg === undefined) return '';
    if (msg instanceof Error) return msg.stack || msg.message || String(msg);
    if (typeof msg === 'object') {
      try { return JSON.stringify(msg); } catch (e) { return String(msg); }
    }
    return String(msg);
  },

  // Sheets treats text starting with = + - @ as a formula. Force plain text.
  safeCell_: function (text) {
    return /^[=+\-@]/.test(text) ? "'" + text : text;
  },

  write_: function (level, stage, msg) {
    var text = Log.redact(msg);
    var stageText = Log.redact(stage);
    var line = '[' + level + '] ' + stageText + ': ' + text;
    if (level === 'ERROR') console.error(line);
    else if (level === 'WARN') console.warn(line);
    else console.log(line);

    try {
      var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(Config.TABS.log);
      if (!sheet) return;
      var time = Utilities.formatDate(new Date(), Config.TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
      sheet.appendRow([time, Log.safeCell_(stageText), level, Log.safeCell_(text)]);
      var dataRows = sheet.getLastRow() - 1; // minus header
      if (dataRows > Log.MAX_ROWS) sheet.deleteRows(2, Log.TRIM_ROWS);
    } catch (e) {
      console.error('log tab write failed: ' + Log.redact(e && e.message));
    }
  },
};

// Acceptance check helper: run from the editor, then look at the log tab.
// Expected: a row with message "token is [redacted]".
function checkRedact() {
  Log.info('test', 'token is ' + Config.require('TELEGRAM_BOT_TOKEN'));
}
