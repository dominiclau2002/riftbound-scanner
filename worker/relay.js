// Telegram webhook relay (spec 12). Telegram POSTs each update here; the Worker answers 200 at
// once and forwards the update to the Apps Script web app, which replies to the group itself.
// Daily sync trigger (spec 16). A Cron Trigger asks GitHub to start the sync workflow, because
// GitHub's own schedule is often late or dropped. The Worker never calls TCGCSV.
// Secrets (wrangler secret put): WEBAPP_URL, RELAY_SECRET, GH_DISPATCH_TOKEN.

export const DISPATCH_URL = 'https://api.github.com/repos/dominiclau2002/riftbound-scanner/actions/workflows/sync.yml/dispatches';
const RETRY_DELAY_MS = 60_000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function dispatchOnce(token, fetchImpl) {
  try {
    const res = await fetchImpl(DISPATCH_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'riftbound-relay',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    if (res.status === 204) return { ok: true, status: 204 };
    const text = await res.text().catch(() => '');
    return { ok: false, status: res.status, body: text.slice(0, 200) };
  } catch (err) {
    return { ok: false, status: 'network', body: String(err && err.message).slice(0, 200) };
  }
}

// Starts sync.yml on main. One retry after 60 s; then logs (never the token) and throws,
// so the Cloudflare dashboard marks the invocation as failed.
export async function dispatchSync(env, { cron = '', fetchImpl = fetch, sleep = defaultSleep, log = console.log } = {}) {
  const token = env.GH_DISPATCH_TOKEN;
  if (!token) {
    log(`sync dispatch ${cron}: GH_DISPATCH_TOKEN is not set`);
    throw new Error('GH_DISPATCH_TOKEN is not set');
  }
  let r = await dispatchOnce(token, fetchImpl);
  if (!r.ok) {
    await sleep(RETRY_DELAY_MS);
    r = await dispatchOnce(token, fetchImpl);
  }
  if (r.ok) {
    log(`sync dispatch ${cron}: started`);
    return r;
  }
  const body = String(r.body || '').split(token).join('[redacted]');
  log(`sync dispatch ${cron}: failed, status ${r.status}: ${body}`);
  throw new Error(`sync dispatch failed with status ${r.status}`);
}

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'POST') return new Response('ok');
    if (!env.RELAY_SECRET || request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.RELAY_SECRET) {
      return new Response('forbidden', { status: 403 });
    }
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response('bad request', { status: 400 });
    }
    ctx.waitUntil(fetch(env.WEBAPP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: env.RELAY_SECRET, action: 'telegram', update }),
      redirect: 'follow',
    }).then((r) => r.arrayBuffer()).catch(() => {}));
    // Always 200 for authentic updates: Telegram would otherwise retry, and Apps Script
    // already drops repeated update_ids.
    return new Response('ok');
  },

  async scheduled(event, env, ctx) {
    await dispatchSync(env, { cron: event && event.cron });
  },
};
