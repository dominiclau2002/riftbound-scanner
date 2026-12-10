// Loads .gs files into a node:vm context with small in-memory fakes of the
// Apps Script services. Only what the tested code uses is faked.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const GS_DIR = new URL('../', import.meta.url);

export function fakeProperties(initial = {}) {
  const store = { ...initial };
  const props = {
    getProperty: (k) => (k in store ? store[k] : null),
    setProperty: (k, v) => { store[k] = String(v); return props; },
    deleteProperty: (k) => { delete store[k]; return props; },
    getProperties: () => ({ ...store }),
  };
  return { store, PropertiesService: { getScriptProperties: () => props } };
}

// A1 notation like "B1", "A3:B", "Z1:Z" -> { r, c, nr, nc } (open ranges get nr = Infinity).
function parseA1(a1) {
  const m = /^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/.exec(a1);
  const col = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const c = col(m[1]);
  const r = m[2] ? Number(m[2]) : 1;
  const c2 = m[3] ? col(m[3]) : c;
  const r2 = m[3] ? (m[4] ? Number(m[4]) : Infinity) : r;
  return { r, c, nr: r2 === Infinity ? Infinity : r2 - r + 1, nc: c2 - c + 1 };
}

export function fakeSpreadsheet(tabNames = ['Sheet1']) {
  const makeSheet = (name) => {
    const rows = []; // rows[i] = array of cell values (row i+1)
    const sheet = {
      name, rows, frozen: 0, filter: null, maxRows: 1000, formulas: {}, charts: [], validations: {}, hidden: [],
      getName: () => name,
      appendRow: (r) => { rows.push([...r]); return sheet; },
      getLastRow: () => {
        for (let i = rows.length - 1; i >= 0; i--) if (rows[i] && rows[i].some((v) => v !== '' && v !== undefined && v !== null)) return i + 1;
        return 0;
      },
      getMaxRows: () => Math.max(sheet.maxRows, rows.length),
      insertRowsAfter: (after, n) => { sheet.maxRows = sheet.getMaxRows() + n; },
      deleteRows: (start, n) => {
        if (start <= sheet.frozen + 1 && start + n - 1 >= sheet.getMaxRows()) throw new Error('Sorry, it is not possible to delete all non-frozen rows.');
        rows.splice(start - 1, n);
      },
      setFrozenRows: (n) => { sheet.frozen = n; },
      getFilter: () => sheet.filter,
      getCharts: () => [...sheet.charts],
      removeChart: (c) => { sheet.charts.splice(sheet.charts.indexOf(c), 1); },
      insertChart: (c) => { sheet.charts.push(c); },
      newChart: () => {
        const chart = { ranges: [], options: {} };
        const b = {
          setChartType: (t) => { chart.type = t; return b; },
          addRange: (r) => { chart.ranges.push(r.a1); return b; },
          setNumHeaders: () => b, setPosition: () => b,
          setOption: (k, v) => { chart.options[k] = v; return b; },
          build: () => chart,
        };
        return b;
      },
      clear: () => { rows.length = 0; sheet.formulas = {}; },
      hideColumns: (c) => { sheet.hidden.push(c); },
      setColumnWidth: () => {},
      getRange: (r, c, nr = 1, nc = 1) => {
        let a1 = null;
        if (typeof r === 'string') { a1 = r; ({ r, c, nr, nc } = parseA1(r)); }
        if (nr !== Infinity && r + nr - 1 > sheet.getMaxRows()) throw new Error(`range ${r}+${nr} is beyond max rows ${sheet.getMaxRows()}`);
        const range = {
          a1,
          setValues: (vals) => {
            if (vals.length !== nr || vals.some((v) => v.length !== nc)) throw new Error('setValues: size mismatch');
            vals.forEach((v, i) => {
              const row = rows[r - 1 + i] || (rows[r - 1 + i] = []);
              v.forEach((x, j) => { row[c - 1 + j] = x; });
            });
            for (let i = 0; i < r - 1; i++) if (!rows[i]) rows[i] = [];
            return range;
          },
          setValue: (v) => range.setValues([[v]]),
          setFormula: (f) => { sheet.formulas[a1 || `${r},${c}`] = f; return range; },
          getValues: () => Array.from({ length: nr === Infinity ? Math.max(0, rows.length - r + 1) : nr }, (_, i) =>
            Array.from({ length: nc }, (_, j) => { const v = (rows[r - 1 + i] || [])[c - 1 + j]; return v === undefined || v === null ? '' : v; })),
          getDisplayValues: () => Array.from({ length: nr }, (_, i) =>
            Array.from({ length: nc }, (_, j) => String((rows[r - 1 + i] || [])[c - 1 + j] ?? ''))),
          clearContent: () => {
            for (let i = 0; i < (nr === Infinity ? rows.length : nr); i++) {
              const row = rows[r - 1 + i];
              if (row) for (let j = 0; j < nc; j++) row[c - 1 + j] = '';
            }
            return range;
          },
          clearDataValidations: () => range,
          setDataValidation: (rule) => { sheet.validations[a1] = rule; return range; },
          setNumberFormat: () => range,
          setFontWeight: () => range,
          merge: () => range,
          createFilter: () => { sheet.filter = { r, c, nr, nc, remove: () => { sheet.filter = null; } }; return sheet.filter; },
        };
        return range;
      },
    };
    return sheet;
  };
  const sheets = tabNames.map(makeSheet);
  const ss = {
    sheets,
    getSheets: () => [...sheets],
    getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
    insertSheet: (n, index) => {
      if (sheets.some((s) => s.name === n)) throw new Error(`A sheet with the name "${n}" already exists.`);
      const s = makeSheet(n);
      if (index === undefined) sheets.push(s); else sheets.splice(index, 0, s);
      return s;
    },
    deleteSheet: (s) => {
      if (sheets.length === 1) throw new Error('cannot delete the only sheet');
      sheets.splice(sheets.indexOf(s), 1);
    },
  };
  const newDataValidation = () => {
    const rule = {};
    const b = {
      requireValueInRange: (range, show) => { rule.range = range.a1; rule.show = show; return b; },
      setAllowInvalid: (v) => { rule.allowInvalid = v; return b; },
      build: () => rule,
    };
    return b;
  };
  return { ss, SpreadsheetApp: { getActiveSpreadsheet: () => ss, getActive: () => ss, newDataValidation, flush: () => {} } };
}

export function fakeScriptApp() {
  const triggers = [];
  const ScriptApp = {
    triggers,
    getOAuthToken: () => 'fake-oauth-token',
    getProjectTriggers: () => [...triggers],
    deleteTrigger: (t) => { triggers.splice(triggers.indexOf(t), 1); },
    newTrigger: (fn) => {
      const t = { fn, kind: null, minutes: null };
      const builder = {
        timeBased: () => builder,
        everyMinutes: (m) => { t.kind = 'clock'; t.minutes = m; return builder; },
        create: () => { triggers.push(t); return t; },
      };
      return builder;
    },
  };
  return { ScriptApp };
}

export function fakeDrive(files = []) {
  // Fake of the Advanced Drive service (v3). files: [{ id, name, trashed, description?, content? }]
  let next = 1;
  const find = (id) => {
    const f = files.find((x) => x.id === id);
    if (!f) throw new Error(`File not found: ${id}`);
    return f;
  };
  const Drive = {
    files,
    failCreate: false,
    Files: {
      get: (id) => { const f = find(id); return { id: f.id, name: f.name, trashed: f.trashed, description: f.description ?? null }; },
      update: (resource, id, blob) => { Object.assign(find(id), resource); if (blob) find(id).content = blob.getDataAsString(); return { id }; },
      create: (resource, blob) => {
        if (Drive.failCreate) throw new Error('Drive create failed');
        const f = { id: `new${next++}`, trashed: false, ...resource, content: blob ? blob.getDataAsString() : null };
        files.push(f);
        return { id: f.id };
      },
      list: ({ q }) => {
        const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)[1].replace(/\\'/g, "'");
        const notTrashed = q.includes('trashed = false');
        return { files: files.filter((f) => f.name === name && (!notTrashed || !f.trashed)).map((f) => ({ id: f.id, name: f.name })) };
      },
    },
  };
  return { Drive };
}

export function fakeUrlFetch(reply = { code: 200, body: '{"ok":true,"result":true}' }) {
  const calls = [];
  const UrlFetchApp = {
    calls,
    fetch: (url, opts) => {
      calls.push({ url, opts });
      return { getResponseCode: () => reply.code, getContentText: () => reply.body };
    },
  };
  return { UrlFetchApp };
}

export function fakeLock() {
  const state = { held: false, releases: 0 };
  const lock = {
    tryLock: () => { if (state.held) return false; state.held = true; return true; },
    releaseLock: () => { state.held = false; state.releases += 1; },
  };
  return { state, LockService: { getScriptLock: () => lock } };
}

export function fakeUtilities() {
  const blob = (bytes) => ({
    bytes: Buffer.from(bytes),
    getBytes: () => [...Buffer.from(bytes)],
    getDataAsString: () => Buffer.from(bytes).toString('utf8'),
  });
  return {
    DigestAlgorithm: { SHA_256: 'sha256' },
    Charset: { UTF_8: 'utf8' },
    computeDigest: (alg, text) => [...createHash(alg).update(String(text), 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
    base64Decode: (s) => [...Buffer.from(s, 'base64')],
    newBlob: (data) => blob(typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data.map((b) => b & 255))),
    ungzip: (b) => blob(gunzipSync(b.bytes)),
    formatDate: (d, tz, fmt) => {
      if (fmt === 'd MMM yyyy') return new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric' }).format(d);
      if (fmt === 'yyyy-MM-dd') return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
      return d.toISOString();
    },
    sleep: () => {},
    getUuid: () => `uuid-${++uuidCounter}`,
  };
}
let uuidCounter = 0;

export function fakeCache() {
  const store = {};
  const cache = {
    store,
    get: (k) => (k in store ? store[k] : null),
    getAll: (keys) => Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])),
    put: (k, v) => { if (String(v).length > 100 * 1024) throw new Error('value too large'); store[k] = String(v); },
    putAll: (obj) => { Object.entries(obj).forEach(([k, v]) => cache.put(k, v)); },
  };
  return { cache, CacheService: { getScriptCache: () => cache } };
}

// Telegram + Drive download over one fake UrlFetchApp. telegram(method, payload) -> { code, body }.
export function fakeHttp({ telegram, drive, cardApi }) {
  const calls = [];
  const UrlFetchApp = {
    calls,
    fetch: (url, opts = {}) => {
      calls.push({ url, opts });
      let code = 200;
      let body = '';
      const tgm = /^https:\/\/api\.telegram\.org\/bot[^/]+\/(\w+)$/.exec(url);
      const dm = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^?]+)\?alt=media$/.exec(url);
      if (tgm) {
        const r = telegram(tgm[1], opts.payload ? JSON.parse(opts.payload) : {});
        code = r.code ?? 200;
        body = JSON.stringify(r.body);
      } else if (/^https:\/\/api\.ninetailedfox\.gg\/card\//.test(url) && cardApi) {
        const name = decodeURIComponent(url.slice('https://api.ninetailedfox.gg/card/'.length));
        const r = cardApi(name);
        if (r === 'down') throw new Error('Address unavailable');
        if (r === 'http403') { code = 403; body = '<html><title>Just a moment...</title></html>'; return { getResponseCode: () => code, getContentText: () => body }; }
        code = r ? 200 : 404;
        body = JSON.stringify(r ? { data: r } : { ok: false, status: 404, error: 'Not Found' });
      } else if (dm) {
        const f = drive.files.find((x) => x.id === decodeURIComponent(dm[1]));
        if (f) body = f.content; else code = 404;
      } else {
        code = 404;
      }
      return { getResponseCode: () => code, getContentText: () => body };
    },
  };
  return { UrlFetchApp };
}

// Loads the given .gs files (in order) into one context with the given globals.
export function loadGs(files, globals = {}) {
  const consoleLines = [];
  const quietConsole = {
    log: (m) => consoleLines.push(['log', m]),
    warn: (m) => consoleLines.push(['warn', m]),
    error: (m) => consoleLines.push(['error', m]),
  };
  const context = vm.createContext({
    console: quietConsole,
    Utilities: fakeUtilities(),
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => {
        const out = { text, mime: null, setMimeType: (m) => { out.mime = m; return out; }, getContent: () => text };
        return out;
      },
    },
    Charts: { ChartType: { LINE: 'LINE' } },
    ...globals,
  });
  for (const f of files) {
    vm.runInContext(readFileSync(new URL(f, GS_DIR), 'utf8'), context, { filename: f });
  }
  context.consoleLines = consoleLines;
  return context;
}
