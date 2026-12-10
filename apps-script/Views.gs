// Views: the latest and history tabs and the chart tab layout.
// latestRows, historyRows, compareProducts and stampDate are pure (stampDate needs
// Utilities.formatDate), so they can be tested in Node.

var Views = {
  FINISH_ORDER: { Normal: 0, Foil: 1 },

  // "2026-12-09T20:06:35+0000" -> "2026-12-10" (Asia/Singapore date).
  stampDate: function (stamp) {
    var iso = String(stamp).replace(/([+-]\d\d)(\d\d)$/, '$1:$2');
    var d = new Date(iso);
    if (isNaN(d.getTime())) throw new Error('bad stamp: ' + stamp);
    return Utilities.formatDate(d, Config.TIME_ZONE, 'yyyy-MM-dd');
  },

  // Cards before sealed products, then set, number (prefix, base, suffix), name.
  compareProducts: function (a, b) {
    var cmp = function (x, y) { return x < y ? -1 : x > y ? 1 : 0; };
    if (!!a.isCard !== !!b.isCard) return a.isCard ? -1 : 1;
    var sa = a.setCode || '￿';
    var sb = b.setCode || '￿';
    if (sa !== sb) return cmp(sa, sb);
    var na = a.number || {};
    var nb = b.number || {};
    var r = cmp(na.prefix || '', nb.prefix || '');
    if (r) return r;
    var ba = na.base === null || na.base === undefined ? Infinity : Number(na.base);
    var bb = nb.base === null || nb.base === undefined ? Infinity : Number(nb.base);
    if (ba !== bb) return ba < bb ? -1 : 1;
    r = cmp(na.suffix || '', nb.suffix || '') || cmp(na.raw || '', nb.raw || '') || cmp(a.name || '', b.name || '');
    return r || cmp(a.productId, b.productId);
  },

  finishNames: function (p) {
    return Object.keys(p.finishes || {}).sort(function (x, y) {
      var ox = x in Views.FINISH_ORDER ? Views.FINISH_ORDER[x] : 9;
      var oy = y in Views.FINISH_ORDER ? Views.FINISH_ORDER[y] : 9;
      return ox - oy || (x < y ? -1 : x > y ? 1 : 0);
    });
  },

  label: function (p, finish) {
    var parts = [p.name];
    if (p.number && p.number.display) parts.push(p.number.display);
    parts.push(finish);
    return parts.join(' - ');
  },

  // One row per product per finish, in Config.HEADERS.latest order.
  latestRows: function (snap) {
    var blank = function (v) { return v === null || v === undefined ? '' : v; };
    var products = snap.products.slice().sort(Views.compareProducts);
    var rows = [];
    products.forEach(function (p) {
      Views.finishNames(p).forEach(function (finish) {
        var f = p.finishes[finish] || {};
        rows.push([
          p.productId + '|' + finish,
          Views.label(p, finish),
          blank(p.setCode),
          p.number ? blank(p.number.raw) : '',
          blank(p.name),
          blank(p.rarity),
          blank(p.cardType),
          blank(p.variantClass),
          finish,
          blank(f.market), blank(f.low), blank(f.mid), blank(f.high),
          p.productId,
          blank(p.url),
          snap.stamp,
        ]);
      });
    });
    return rows;
  },

  // One row per product per finish with a non-null market price.
  historyRows: function (snap, date) {
    var rows = [];
    snap.products.slice().sort(Views.compareProducts).forEach(function (p) {
      Views.finishNames(p).forEach(function (finish) {
        var m = (p.finishes[finish] || {}).market;
        if (m !== null && m !== undefined) rows.push([date, p.productId + '|' + finish, m]);
      });
    });
    return rows;
  },

  sheet_: function (key) {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(Config.TABS[key]);
    if (!sh) throw new Error('tab "' + Config.TABS[key] + '" is missing: run install()');
    return sh;
  },

  ensureRows_: function (sh, lastRowNeeded) {
    var max = sh.getMaxRows();
    if (max < lastRowNeeded) sh.insertRowsAfter(max, lastRowNeeded - max);
  },

  // Step 5. Clears and rewrites the tab in place (the chart formulas reference it, so it is never deleted).
  writeLatest: function (snap) {
    var sh = Views.sheet_('latest');
    var headers = Config.HEADERS.latest;
    var rows = Views.latestRows(snap);
    var filter = sh.getFilter();
    if (filter) filter.remove();
    var last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, headers.length).clearContent();
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (rows.length) {
      Views.ensureRows_(sh, rows.length + 1);
      // Text columns stay text, so "001/167" or the stamp are never read as dates.
      sh.getRange(2, 1, rows.length, 9).setNumberFormat('@');
      sh.getRange(2, 10, rows.length, 4).setNumberFormat('$0.00');
      sh.getRange(2, 15, rows.length, 2).setNumberFormat('@');
      sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
    }
    sh.getRange(1, 1, rows.length + 1, headers.length).createFilter();
    return rows.length;
  },

  // Step 6. Rows for this stamp's date that are already at the end of the tab come from an
  // earlier attempt that failed before LAST_STAMP was set; they are replaced, never doubled.
  appendHistory: function (snap) {
    var sh = Views.sheet_('history');
    var date = Views.stampDate(snap.stamp);
    var rows = Views.historyRows(snap, date);

    var last = sh.getLastRow();
    if (last > 1) {
      var n = Math.min(last - 1, rows.length + 50);
      var tail = sh.getRange(last - n + 1, 1, n, 1).getDisplayValues();
      var same = 0;
      for (var i = tail.length - 1; i >= 0 && tail[i][0] === date; i--) same += 1;
      if (same) {
        // Clear, not delete: Sheets refuses to delete every non-frozen row.
        sh.getRange(last - same + 1, 1, same, 3).clearContent();
        Log.warn('ingest', 'replaced ' + same + ' history rows for ' + date + ' left by an earlier attempt');
      }
    }
    if (!rows.length) return 0;
    var start = sh.getLastRow() + 1;
    Views.ensureRows_(sh, start + rows.length - 1);
    sh.getRange(start, 1, rows.length, 1).setNumberFormat('yyyy-mm-dd');
    sh.getRange(start, 2, rows.length, 1).setNumberFormat('@');
    sh.getRange(start, 3, rows.length, 1).setNumberFormat('$0.00');
    sh.getRange(start, 1, rows.length, 3).setValues(rows);
    return rows.length;
  },

  CHART_HELPER_COL: 26, // Z, hidden: card labels for the picker
};

// Card picker in B1, key in B2, history for that key from A4, line chart. Safe to call again.
function buildChartTab() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(Config.TABS.chart) || ss.insertSheet(Config.TABS.chart);
  sh.getCharts().forEach(function (c) { sh.removeChart(c); });
  sh.clear();
  sh.getRange('A1:Z').clearDataValidations();

  var latest = "'" + Config.TABS.latest + "'";
  var history = "'" + Config.TABS.history + "'";
  var helper = 'Z';

  // Labels of cards only (sealed products have no variant class).
  sh.getRange(helper + '1').setFormula(
    '=IFERROR(SORT(UNIQUE(FILTER(' + latest + '!B2:B, ' + latest + '!H2:H<>""))), "")');
  sh.hideColumns(Views.CHART_HELPER_COL);

  sh.getRange('A1').setValue('Card').setFontWeight('bold');
  sh.getRange('A2').setValue('Key').setFontWeight('bold');
  sh.getRange('C1').setValue('Pick a card in B1 (type to search).');
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInRange(sh.getRange(helper + '1:' + helper), true)
    .setAllowInvalid(false)
    .build();
  sh.getRange('B1').setDataValidation(rule);
  sh.getRange('B2').setFormula(
    '=IF(B1="", "", IFERROR(INDEX(' + latest + '!A2:A, MATCH(B1, ' + latest + '!B2:B, 0)), ""))');

  sh.getRange('A3:B3').setValues([['date', 'market']]).setFontWeight('bold');
  sh.getRange('A4').setFormula(
    '=IF($B$2="", "", IFERROR(QUERY(' + history + '!A2:C, "select A, C where B = \'"&$B$2&"\' order by A", 0), ""))');
  sh.getRange('A4:A').setNumberFormat('yyyy-mm-dd');
  sh.getRange('B4:B').setNumberFormat('$0.00');
  sh.setColumnWidth(2, 420);

  var chart = sh.newChart()
    .setChartType(Charts.ChartType.LINE)
    .addRange(sh.getRange('A3:B'))
    .setNumHeaders(1)
    .setPosition(3, 4, 0, 0)
    .setOption('title', 'Market price (USD)')
    .setOption('legend', { position: 'none' })
    .build();
  sh.insertChart(chart);

  // Card image (spec 13): productId -> URL table in hidden AA:AB, filled at ingest for mapped cards.
  if (!Config.IMAGES_ENABLED) return;
  sh.getRange('K2').setValue('Card image').setFontWeight('bold');
  sh.getRange('K3:K22').merge();
  sh.getRange('K3').setFormula(
    '=IFERROR(IMAGE(VLOOKUP(VALUE(LEFT($B$2, FIND("|", $B$2) - 1)), $AA:$AB, 2, FALSE)), "")');
  sh.setColumnWidth(11, 240);
  sh.hideColumns(27, 2);
}
