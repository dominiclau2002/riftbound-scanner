// Daily sync: TCGCSV -> snapshot -> ingest endpoint. Run by .github/workflows/sync.yml.
//   node sync/index.js            normal run
//   node sync/index.js --dry-run  build the snapshot, write snapshot.local.json, skip the web app
// Exit codes: 0 success or nothing new, 1 validation or ingest failure, 2 configuration error,
// 3 TCGCSV throttled (the next scheduled run retries).
import { writeFileSync, appendFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { createClient, TcgcsvError } from './tcgcsv.js';
import { buildSnapshot, validateSnapshot } from './snapshot.js';
import { callWebapp, WebappError } from './webapp.js';

export const CATEGORY_ID = 89;
export const EXIT = { OK: 0, FAILED: 1, CONFIG: 2, THROTTLED: 3 };

export async function runSync({
  env = process.env,
  argv = process.argv.slice(2),
  fetchImpl = fetch,
  sleep,
  log = console.log,
  logError = console.error,
  writeFile = writeFileSync,
  appendFile = appendFileSync,
  now = () => new Date(),
} = {}) {
  const dryRun = argv.includes('--dry-run');

  // 1. Configuration. A dry run never calls the web app, so it only needs the User-Agent.
  const required = dryRun ? ['TCGCSV_USER_AGENT'] : ['WEBAPP_URL', 'INGEST_SECRET', 'TCGCSV_USER_AGENT'];
  const missing = required.filter((k) => !env[k]);
  if (missing.length) {
    logError(`configuration error: missing ${missing.join(', ')}`);
    return EXIT.CONFIG;
  }
  let client;
  try {
    client = createClient({ userAgent: env.TCGCSV_USER_AGENT, fetchImpl, ...(sleep ? { sleep } : {}) });
  } catch (err) {
    logError(`configuration error: ${err.message}`);
    return EXIT.CONFIG;
  }
  const webapp = (body) => callWebapp(env.WEBAPP_URL, { secret: env.INGEST_SECRET, ...body }, { fetchImpl, ...(sleep ? { sleep } : {}) });

  try {
    // 2. Status first, so a bad secret or a broken deployment costs no TCGCSV requests.
    let lastStamp = null;
    if (!dryRun) {
      const status = await webapp({ action: 'status' });
      if (!status || status.ok !== true) {
        logError(`status failed: ${describe(status)}`);
        return EXIT.FAILED;
      }
      lastStamp = status.lastStamp ?? null;
      log(`web app: lastStamp ${lastStamp ?? '(none)'}, code ${status.codeVersion ?? '?'}`);
    }

    // 3. Anything new?
    const stamp = await client.getStamp();
    log(`TCGCSV stamp ${stamp}`);
    if (!dryRun && stamp === lastStamp) {
      log('no new data');
      summary(appendFile, env, [`**No new data.** TCGCSV stamp \`${stamp}\` is already ingested.`, `TCGCSV requests: ${client.requestCount()}`]);
      log(`TCGCSV requests: ${client.requestCount()}`);
      return EXIT.OK;
    }

    // 4. Fetch everything, one request at a time.
    const groups = await client.getGroups(CATEGORY_ID);
    const productsByGroup = {};
    const pricesByGroup = {};
    for (const g of groups) {
      productsByGroup[g.groupId] = await client.getProducts(CATEGORY_ID, g.groupId);
      pricesByGroup[g.groupId] = await client.getPrices(CATEGORY_ID, g.groupId);
    }

    // 5. Build and validate.
    let numberWarnings = 0;
    let unpriced = 0;
    const snap = buildSnapshot({
      stamp, fetchedAt: now().toISOString(), categoryId: CATEGORY_ID, groups, productsByGroup, pricesByGroup,
      onWarning: (w) => { if (w.kind === 'number') numberWarnings += 1; else if (w.kind === 'unpriced') unpriced += 1; },
    });
    const problems = validateSnapshot(snap);
    const cards = snap.products.filter((p) => p.isCard).length;
    log(`snapshot: ${snap.products.length} products (${cards} cards) in ${groups.length} sets; ` +
      `${numberWarnings} unparsed numbers, ${unpriced} unpriced cards`);
    if (problems.length) {
      logError(`snapshot is invalid (${problems.length} problems), not sent:`);
      for (const p of problems.slice(0, 20)) logError(`  ${p}`);
      return EXIT.FAILED;
    }

    if (dryRun) {
      writeFile('snapshot.local.json', JSON.stringify(snap, null, 2));
      log(`dry run: wrote snapshot.local.json; TCGCSV requests: ${client.requestCount()}`);
      return EXIT.OK;
    }

    // 6. Ingest.
    const gzipBase64 = gzipSync(Buffer.from(JSON.stringify(snap))).toString('base64');
    log(`sending ${(gzipBase64.length / 1024).toFixed(0)} KiB`);
    const res = await webapp({ action: 'ingest', stamp, gzipBase64 });
    if (!res || res.ok !== true) {
      logError(`ingest failed: ${describe(res)}`);
      return EXIT.FAILED;
    }

    // 7. Report.
    const lines = res.duplicate
      ? [`**Duplicate.** Stamp \`${stamp}\` was already ingested.`]
      : [
        `**Ingested** \`${res.stamp}\``,
        '',
        '| | |', '|---|---|',
        `| Products | ${res.products} |`,
        `| History rows | ${res.historyRows} |`,
        `| Alerts queued | ${res.alertsQueued} |`,
        `| Daily posts queued | ${res.dailyQueued ?? 0} |`,
        `| TCGCSV requests | ${client.requestCount()} |`,
      ];
    if (res.duplicate) lines.push(`TCGCSV requests: ${client.requestCount()}`);
    summary(appendFile, env, lines);
    log(res.duplicate ? `duplicate: ${stamp}` :
      `ingested ${res.stamp}: ${res.products} products, ${res.historyRows} history rows, ${res.alertsQueued} alerts queued, ${res.dailyQueued ?? 0} daily posts queued`);
    log(`TCGCSV requests: ${client.requestCount()}`);
    return EXIT.OK;
  } catch (err) {
    if (err instanceof TcgcsvError && err.kind === 'throttled') {
      logError(`TCGCSV throttled us (HTTP ${err.status}); not retrying now, the next scheduled run will`);
      return EXIT.THROTTLED;
    }
    if (err instanceof TcgcsvError) {
      logError(`TCGCSV ${err.kind} error: ${err.message}`);
      return EXIT.FAILED;
    }
    if (err instanceof WebappError) {
      logError(err.message);
      return EXIT.FAILED;
    }
    throw err;
  }
}

function describe(body) {
  if (!body) return 'empty response';
  const parts = [body.error || 'not ok'];
  if (body.message) parts.push(body.message);
  if (Array.isArray(body.problems)) parts.push(body.problems.slice(0, 5).join('; '));
  return parts.join(': ');
}

function summary(appendFile, env, lines) {
  if (!env.GITHUB_STEP_SUMMARY) return;
  appendFile(env.GITHUB_STEP_SUMMARY, `## Riftbound sync\n\n${lines.join('\n')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runSync();
}
