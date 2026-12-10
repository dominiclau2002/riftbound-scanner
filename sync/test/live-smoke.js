// Live smoke test against TCGCSV. Not part of `npm test`. Makes exactly 2 requests.
// Run: node sync/test/live-smoke.js
import { createClient } from '../tcgcsv.js';

const RIFTBOUND = 89;
const userAgent = process.env.TCGCSV_USER_AGENT
  || 'RiftboundScanner/1.0 (+https://github.com/dominiclau2002/riftbound-scanner)';

const client = createClient({ userAgent });
const stamp = await client.getStamp();
const groups = await client.getGroups(RIFTBOUND);

console.log(`stamp:     ${stamp}`);
console.log(`groups:    ${groups.length} (category ${RIFTBOUND})`);
console.log(`requests:  ${client.requestCount()}`);
if (client.requestCount() > 2) {
  console.error('FAIL: more than 2 requests');
  process.exit(1);
}
