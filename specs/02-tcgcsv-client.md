# 02 TCGCSV client

## Goal

`sync/tcgcsv.js`: the only code that talks to TCGCSV. It follows https://tcgcsv.com/docs exactly.

## Depends on

01.

## Scope

### Exports

```js
export function createClient({ userAgent, minGapMs = 150, fetchImpl = fetch, sleep })
// returns:
//   getStamp()                 -> string, e.g. "2026-12-09T20:06:35+0000"
//   getGroups(categoryId)      -> array of group objects (results)
//   getProducts(catId, groupId)-> array of product objects (results)
//   getPrices(catId, groupId)  -> array of price objects (results)
//   requestCount()             -> number of HTTP requests made
export class TcgcsvError extends Error // fields: kind, status, url
```

### Rules

- URLs: `https://tcgcsv.com/last-updated.txt`, `https://tcgcsv.com/tcgplayer/{cat}/groups`, `.../{cat}/{group}/products`, `.../{cat}/{group}/prices`.
- Every request sends `User-Agent: <userAgent>` and `Accept: application/json` (text for the stamp). `createClient` throws if `userAgent` is empty or starts with a generic value (`Mozilla`, `node`, `undici`, `curl`, `python`).
- Requests run strictly one at a time. At least `minGapMs` (never below 100) between the end of one request and the start of the next.
- Each request has a 30 s timeout (AbortController).
- JSON responses must have `success === true`, else `TcgcsvError` kind `bad_payload`.
- Error kinds:
  - `throttled`: status 401, 403 or 429. No retry in this run. TCGCSV throttles an IP for 10 minutes, so retrying now only extends the block.
  - `server`: status 5xx or network error or timeout. Retry once after 5 s, then fail.
  - `client`: other 4xx. No retry.
  - `bad_payload`: invalid JSON or `success !== true`.
- A hard cap of 100 requests per client. Exceeding it throws kind `budget`. A normal run uses about 32.

## Out of scope

Building the snapshot. Calling the web app.

## Acceptance checks

- [ ] Unit tests with a fake `fetchImpl` prove: the User-Agent header is sent on every call; gaps are at least `minGapMs`; 401, 403 and 429 throw `throttled` with no second call; 503 retries once; the 101st request throws `budget`; generic User-Agents are rejected.
- [ ] One live smoke test (`node sync/test/live-smoke.js`, not part of `npm test`) prints the stamp and the group count for category 89, using the real User-Agent, and makes at most 2 requests.
