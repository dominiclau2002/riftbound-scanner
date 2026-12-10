// Telegram webhook relay (spec 12). Telegram POSTs each update here; the Worker answers 200 at
// once and forwards the update to the Apps Script web app, which replies to the group itself.
// Secrets (wrangler secret put): WEBAPP_URL, RELAY_SECRET. Nothing is logged.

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
};
