// Loads .gs files into a node:vm context with small in-memory fakes of the
// Apps Script services. Only what the tested code uses is faked.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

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

export function fakeSpreadsheet(tabNames = ['Sheet1']) {
  const makeSheet = (name) => {
    const rows = [];
    const sheet = {
      name, rows, frozen: 0,
      getName: () => name,
      appendRow: (r) => { rows.push([...r]); return sheet; },
      getLastRow: () => rows.length,
      deleteRows: (start, n) => { rows.splice(start - 1, n); },
      setFrozenRows: (n) => { sheet.frozen = n; },
      getRange: (r, c, nr, nc) => ({
        setValues: (vals) => {
          vals.forEach((v, i) => { rows[r - 1 + i] = [...v]; });
          return { setFontWeight: () => {} };
        },
      }),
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
  return { ss, SpreadsheetApp: { getActiveSpreadsheet: () => ss, getActive: () => ss } };
}

export function fakeScriptApp() {
  const triggers = [];
  const ScriptApp = {
    triggers,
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
  // Fake of the Advanced Drive service (v3). files: [{ id, name, trashed }]
  const find = (id) => {
    const f = files.find((x) => x.id === id);
    if (!f) throw new Error(`File not found: ${id}`);
    return f;
  };
  const Drive = {
    files,
    Files: {
      get: (id) => ({ ...find(id) }),
      update: (resource, id) => { Object.assign(find(id), resource); return { ...find(id) }; },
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
    Utilities: {
      formatDate: (d) => d.toISOString(),
      sleep: () => {},
    },
    ...globals,
  });
  for (const f of files) {
    vm.runInContext(readFileSync(new URL(f, GS_DIR), 'utf8'), context, { filename: f });
  }
  context.consoleLines = consoleLines;
  return context;
}
