// Web app client: POSTs JSON to the Apps Script /exec URL.
// Apps Script answers a POST with a 302 to the result; fetch follows it (as a GET).
// Never puts the URL or the request body in an error message: the URL is a secret
// and the body holds INGEST_SECRET.

const TIMEOUT_MS = 120_000;
const RETRY_DELAY_MS = 30_000;

export class WebappError extends Error {
  constructor(message, { status = null, retryable = false } = {}) {
    super(message);
    this.name = 'WebappError';
    this.status = status;
    this.retryable = retryable;
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function once(url, body, { fetchImpl, timeoutMs }) {
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const what = err && (err.name === 'TimeoutError' || err.name === 'AbortError') ? `timeout after ${timeoutMs / 1000} s` : 'network error';
    throw new WebappError(`web app ${what}`, { retryable: true });
  }
  if (res.status >= 500) throw new WebappError(`web app HTTP ${res.status}`, { status: res.status, retryable: true });
  if (res.status !== 200) throw new WebappError(`web app HTTP ${res.status}`, { status: res.status });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    // Apps Script error pages are HTML with a <title>; show only a short hint.
    const specific = /Script function not found[^<]*|Authorization is required[^<]*|You need access[^<]*/.exec(text);
    const title = /<title>([^<]*)<\/title>/.exec(text);
    const hint = specific ? specific[0] : title ? `an HTML page "${title[1]}"` : 'a non-JSON body';
    throw new WebappError(`web app answered with ${hint.slice(0, 120)}`, { status: res.status });
  }
}

// Returns the parsed JSON body ({ ok: false, error: 'unauthorized' } and the like are
// returned, not thrown: they are answers, and never retried).
export async function callWebapp(url, body, { fetchImpl = fetch, sleep = defaultSleep, timeoutMs = TIMEOUT_MS } = {}) {
  try {
    return await once(url, body, { fetchImpl, timeoutMs });
  } catch (err) {
    if (!(err instanceof WebappError) || !err.retryable) throw err;
    await sleep(RETRY_DELAY_MS);
    return once(url, body, { fetchImpl, timeoutMs });
  }
}
