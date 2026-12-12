// Ingest: the web app endpoint. The only writer of the snapshot files,
// the latest and history tabs (invariants 1, 2, 5).

var Ingest = {
  PRICE_FIELDS: ['market', 'low', 'mid', 'high', 'directLow'],

  // Port of sync/snapshot.js validateSnapshot (stage 03 rules). Pure.
  validate: function (snap, requestStamp) {
    var problems = [];
    if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return ['snapshot is not an object'];
    if (snap.schema !== Config.SCHEMA_VERSION) {
      problems.push('schema mismatch: ' + snap.schema + ' !== ' + Config.SCHEMA_VERSION);
    }
    if (requestStamp !== undefined && snap.stamp !== requestStamp) {
      problems.push('stamp mismatch: snapshot ' + snap.stamp + ' !== request ' + requestStamp);
    }
    var products = Array.isArray(snap.products) ? snap.products : [];
    if (products.length === 0) problems.push('no products');

    var seen = {};
    var cards = 0;
    var unpriced = 0;
    for (var i = 0; i < products.length; i++) {
      var p = products[i] || {};
      if (seen[p.productId]) problems.push('duplicate productId ' + p.productId);
      seen[p.productId] = true;
      var finishes = p.finishes || {};
      var names = Object.keys(finishes);
      if (p.isCard) {
        cards += 1;
        if (names.length === 0) unpriced += 1;
      }
      for (var j = 0; j < names.length; j++) {
        var prices = finishes[names[j]] || {};
        for (var k = 0; k < Ingest.PRICE_FIELDS.length; k++) {
          var key = Ingest.PRICE_FIELDS[k];
          var v = prices[key];
          if (v === null || v === undefined) continue;
          if (typeof v !== 'number' || !isFinite(v)) problems.push('product ' + p.productId + ' ' + names[j] + ' ' + key + ' is not a number');
          else if (v < 0) problems.push('product ' + p.productId + ' ' + names[j] + ' ' + key + ' is negative');
        }
      }
    }
    if (cards > 0 && unpriced / cards > Config.UNPRICED_LIMIT) {
      problems.push(unpriced + ' of ' + cards + ' cards have no finishes (over ' + (Config.UNPRICED_LIMIT * 100) + '%)');
    }
    return problems;
  },

  // Constant-time comparison: compare SHA-256 digests byte by byte without early exit.
  secretEquals: function (given, expected) {
    var a = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(given), Utilities.Charset.UTF_8);
    var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(expected), Utilities.Charset.UTF_8);
    var diff = a.length ^ b.length;
    for (var i = 0; i < a.length && i < b.length; i++) diff |= (a[i] ^ b[i]);
    return diff === 0;
  },

  json: function (obj) {
    return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
  },

  status: function () {
    return {
      ok: true,
      lastStamp: Config.get('LAST_STAMP'),
      schema: Config.SCHEMA_VERSION,
      codeVersion: Config.CODE_VERSION,
    };
  },

  // Test hook for the acceptance check "forced exception between 4.3 and 7".
  // Only reachable with the correct secret.
  maybeFail_: function (req, step) {
    if (req._testFailAfter === step) throw new Error('forced test failure after step ' + step);
  },

  decode_: function (gzipBase64) {
    var bytes = Utilities.base64Decode(gzipBase64);
    var text = Utilities.ungzip(Utilities.newBlob(bytes, 'application/x-gzip')).getDataAsString('UTF-8');
    return text;
  },

  // Step 4. New file first; then rotate the old one to prev; then point SNAPSHOT_FILE_ID at the new one.
  // Every snapshot file carries its stamp in the Drive description. If the current file already has
  // this stamp, it is left over from an earlier attempt that failed after step 4: replace it and keep
  // prev as it is, so a retry never loses the real previous snapshot.
  writeSnapshotFiles_: function (text, stamp) {
    var curId = Config.get('SNAPSHOT_FILE_ID');
    var cur = null;
    if (curId) {
      try {
        cur = Drive.Files.get(curId, { fields: 'id,name,description,trashed' });
      } catch (e) {
        Log.warn('ingest', 'current snapshot file ' + curId + ' not readable: ' + (e && e.message));
      }
    }
    var created = Drive.Files.create(
      { name: Config.FILES.snapshot, mimeType: 'application/json', description: stamp },
      Utilities.newBlob(text, 'application/json', Config.FILES.snapshot),
      { fields: 'id' }
    );

    if (cur && !cur.trashed && cur.description === stamp) {
      Drive.Files.update({ trashed: true }, cur.id);
    } else if (cur && !cur.trashed) {
      var prevId = Config.get('PREV_SNAPSHOT_FILE_ID');
      if (prevId && prevId !== cur.id) {
        try {
          Drive.Files.update({ trashed: true }, prevId);
        } catch (e) {
          Log.warn('ingest', 'could not trash previous snapshot ' + prevId + ': ' + (e && e.message));
        }
      }
      Drive.Files.update({ name: Config.FILES.prevSnapshot }, cur.id);
      Config.set('PREV_SNAPSHOT_FILE_ID', cur.id);
    }
    Config.set('SNAPSHOT_FILE_ID', created.id);
    return created.id;
  },

  // Step 4.4. New index file, then trash the old one, then store INDEX_FILE_ID.
  writeIndexFile_: function (index, stamp) {
    var created = Drive.Files.create(
      { name: Config.FILES.index, mimeType: 'application/json', description: stamp },
      Utilities.newBlob(JSON.stringify(index), 'application/json', Config.FILES.index),
      { fields: 'id' }
    );
    var oldId = Config.get('INDEX_FILE_ID');
    if (oldId && oldId !== created.id) {
      try {
        Drive.Files.update({ trashed: true }, oldId);
      } catch (e) {
        Log.warn('ingest', 'could not trash old index ' + oldId + ': ' + (e && e.message));
      }
    }
    Config.set('INDEX_FILE_ID', created.id);
    return created.id;
  },

  run_: function (req) {
    var started = Date.now();
    var problems = [];
    if (typeof req.stamp !== 'string' || !req.stamp) problems.push('missing stamp');
    if (typeof req.gzipBase64 !== 'string' || !req.gzipBase64) problems.push('missing gzipBase64');
    if (problems.length) return { ok: false, error: 'invalid', problems: problems };

    // 1. Decode.
    var text;
    var snap;
    try {
      text = Ingest.decode_(req.gzipBase64);
      snap = JSON.parse(text);
    } catch (e) {
      return { ok: false, error: 'invalid', problems: ['payload could not be decoded: ' + (e && e.message)] };
    }

    // 2. Validate.
    problems = Ingest.validate(snap, req.stamp);
    if (problems.length) {
      Log.warn('ingest', 'rejected ' + req.stamp + ': ' + problems.length + ' problems, first: ' + problems[0]);
      return { ok: false, error: 'invalid', problems: problems.slice(0, 50) };
    }

    // 3. Duplicate.
    if (req.stamp === Config.get('LAST_STAMP')) {
      return { ok: true, duplicate: true, stamp: req.stamp };
    }

    // The current (old) index, read before step 4 replaces INDEX_FILE_ID: names of watched cards
    // for "Not in today's data" lines, and the previous day's prices for /daily (spec 15).
    var oldNames = {};
    var oldIndex = null;
    try {
      oldIndex = BotData.index();
    } catch (e) {
      Log.warn('ingest', 'old index not readable, no previous prices or alert names: ' + (e && e.message));
    }
    try {
      if (oldIndex) Watchlist.read().forEach(function (w) { if (oldIndex.byId[w.productId]) oldNames[w.productId] = oldIndex.byId[w.productId].name; });
    } catch (e) {
      Log.warn('ingest', 'watchlist not readable for alert names: ' + (e && e.message));
    }

    // 4. Drive: snapshot (4.1-4.3), then the search index (4.4, stage 07; pp from oldIndex, stage 15).
    Ingest.writeSnapshotFiles_(text, req.stamp);
    var newIndex = Search_buildIndex(snap, oldIndex);
    Ingest.writeIndexFile_(newIndex, req.stamp);
    Ingest.maybeFail_(req, 'drive');

    // 5. latest tab.
    Views.writeLatest(snap);
    Ingest.maybeFail_(req, 'latest');

    // 6. history tab.
    var historyRows = Views.appendHistory(snap);
    Ingest.maybeFail_(req, 'history');

    // 6.5 Alerts (stage 10). Never blocks a data update.
    var alertsQueued = 0;
    try {
      alertsQueued = Alerts.run(snap, { forceError: req._testFailAlerts === true, oldNames: oldNames });
    } catch (e) {
      Log.error('alerts', 'alerts failed, ingest continues: ' + (e && e.message));
    }

    // 6.6 Daily post (stage 16), after the alert message. Never blocks a data update.
    var dailyQueued = 0;
    try {
      if (req._testFailDaily === true) throw new Error('forced daily failure');
      dailyQueued = Daily.post(newIndex);
    } catch (e) {
      Log.error('daily', 'daily post failed, ingest continues: ' + (e && e.message));
    }

    // Chart tab image table (spec 13). Never blocks a data update.
    try {
      Images.writeChartTable();
    } catch (e) {
      Log.warn('images', 'chart image table not updated: ' + (e && e.message));
    }

    // 7. Commit point.
    Config.set('LAST_STAMP', req.stamp);

    var seconds = ((Date.now() - started) / 1000).toFixed(1);
    Log.info('ingest', 'ingested ' + req.stamp + ': ' + snap.products.length + ' products, ' +
      historyRows + ' history rows, ' + alertsQueued + ' alert messages, ' + dailyQueued + ' daily posts, ' + seconds + ' s');
    return { ok: true, stamp: req.stamp, products: snap.products.length, historyRows: historyRows, alertsQueued: alertsQueued, dailyQueued: dailyQueued };
  },
};

function doGet() {
  return Ingest.json({ ok: true, service: 'riftbound', codeVersion: Config.CODE_VERSION });
}

// Never logs the request body.
function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '');
  } catch (err) {
    req = null;
  }
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    return Ingest.json({ ok: false, error: 'invalid', problems: ['request body is not a JSON object'] });
  }

  // The relay's secret only reaches the telegram action; the ingest secret never does.
  var expected = Config.get(req.action === 'telegram' ? 'RELAY_SECRET' : 'INGEST_SECRET');
  if (!expected || typeof req.secret !== 'string' || !Ingest.secretEquals(req.secret, expected)) {
    Log.warn('ingest', 'unauthorized request (action ' + String(req.action).slice(0, 20) + ')');
    return Ingest.json({ ok: false, error: 'unauthorized' });
  }

  if (req.action === 'status') return Ingest.json(Ingest.status());
  if (req.action === 'telegram') {
    try {
      var handled = withLock('telegram', function () { return Tick.handleUpdate(req.update); }, 25000);
      if (handled && handled.ok === false && handled.reason === 'busy') return Ingest.json({ ok: false, error: 'busy' });
      return Ingest.json({ ok: true, handled: handled });
    } catch (err) {
      Log.error('telegram', 'update failed: ' + Log.redact(err && err.message ? err.message : String(err)));
      return Ingest.json({ ok: false, error: 'failed' });
    }
  }
  if (req.action !== 'ingest') {
    return Ingest.json({ ok: false, error: 'invalid', problems: ['unknown action'] });
  }

  try {
    var result = withLock('ingest', function () { return Ingest.run_(req); });
    if (result && result.ok === false && result.reason === 'busy') return Ingest.json({ ok: false, error: 'busy' });
    return Ingest.json(result);
  } catch (err) {
    var message = Log.redact(err && err.message ? err.message : String(err));
    Log.error('ingest', 'ingest ' + String(req.stamp).slice(0, 40) + ' failed: ' + message);
    return Ingest.json({ ok: false, error: 'failed', message: message });
  }
}
