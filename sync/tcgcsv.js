// TCGCSV client. The only code that talks to TCGCSV. Follows https://tcgcsv.com/docs:
// custom User-Agent, one request at a time, at least 100 ms between requests.

const BASE = 'https://tcgcsv.com';
const TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 5_000;
const MAX_REQUESTS = 100;
const MIN_GAP_FLOOR_MS = 100;
const GENERIC_AGENTS = ['mozilla', 'node', 'undici', 'curl', 'python'];

export class TcgcsvError extends Error {
  constructor(kind, message, { status = null, url = null, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'TcgcsvError';
    this.kind = kind;
    this.status = status;
    this.url = url;
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createClient({ userAgent, minGapMs = 150, fetchImpl = fetch, sleep = defaultSleep } = {}) {
  const ua = typeof userAgent === 'string' ? userAgent.trim() : '';
  if (!ua) throw new Error('createClient: userAgent is required');
  const lower = ua.toLowerCase();
  if (GENERIC_AGENTS.some((g) => lower.startsWith(g))) {
    throw new Error(`createClient: generic User-Agent not allowed: ${ua}`);
  }
  const gap = Math.max(MIN_GAP_FLOOR_MS, Number(minGapMs) || 0);

  let count = 0;
  let lastEnd = null; // performance.now() when the previous request finished
  let queue = Promise.resolve();

  // One HTTP attempt. Waits for the gap, enforces the budget, applies the timeout.
  async function attempt(url, accept, parse) {
    if (lastEnd !== null) {
      const wait = gap - (performance.now() - lastEnd);
      if (wait > 0) await sleep(wait);
    }
    if (count >= MAX_REQUESTS) {
      throw new TcgcsvError('budget', `request budget of ${MAX_REQUESTS} exceeded`, { url });
    }
    count += 1;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      let res;
      try {
        res = await fetchImpl(url, {
          method: 'GET',
          headers: { 'User-Agent': ua, Accept: accept },
          signal: controller.signal,
        });
      } catch (err) {
        const what = controller.signal.aborted ? 'timeout' : 'network error';
        throw new TcgcsvError('server', `${what} for ${url}`, { url, cause: err });
      }

      const status = res.status;
      if (status === 401 || status === 403 || status === 429) {
        throw new TcgcsvError('throttled', `HTTP ${status} for ${url}`, { status, url });
      }
      if (status >= 500) throw new TcgcsvError('server', `HTTP ${status} for ${url}`, { status, url });
      if (status < 200 || status >= 300) {
        throw new TcgcsvError('client', `HTTP ${status} for ${url}`, { status, url });
      }

      let text;
      try {
        text = await res.text();
      } catch (err) {
        const what = controller.signal.aborted ? 'timeout' : 'network error';
        throw new TcgcsvError('server', `${what} reading ${url}`, { status, url, cause: err });
      }
      return parse(text, status, url);
    } finally {
      clearTimeout(timer);
      lastEnd = performance.now();
    }
  }

  // Retries once on `server` errors, never on anything else.
  async function request(url, accept, parse) {
    try {
      return await attempt(url, accept, parse);
    } catch (err) {
      if (!(err instanceof TcgcsvError) || err.kind !== 'server') throw err;
      await sleep(RETRY_DELAY_MS);
      return attempt(url, accept, parse);
    }
  }

  // Serialize: each call starts only after the previous one settled.
  function enqueue(url, accept, parse) {
    const run = queue.then(() => request(url, accept, parse));
    queue = run.catch(() => {});
    return run;
  }

  const parseJson = (text, status, url) => {
    let body;
    try {
      body = JSON.parse(text);
    } catch (err) {
      throw new TcgcsvError('bad_payload', `invalid JSON from ${url}`, { status, url, cause: err });
    }
    if (!body || body.success !== true || !Array.isArray(body.results)) {
      throw new TcgcsvError('bad_payload', `success !== true from ${url}`, { status, url });
    }
    return body.results;
  };

  const parseStamp = (text, status, url) => {
    const stamp = text.trim();
    if (!stamp) throw new TcgcsvError('bad_payload', `empty stamp from ${url}`, { status, url });
    return stamp;
  };

  const json = (path) => enqueue(`${BASE}${path}`, 'application/json', parseJson);

  return {
    getStamp: () => enqueue(`${BASE}/last-updated.txt`, 'text/plain', parseStamp),
    getGroups: (cat) => json(`/tcgplayer/${cat}/groups`),
    getProducts: (cat, group) => json(`/tcgplayer/${cat}/${group}/products`),
    getPrices: (cat, group) => json(`/tcgplayer/${cat}/${group}/prices`),
    requestCount: () => count,
  };
}
