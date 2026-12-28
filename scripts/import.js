// Pull real listings into the database.
//   npm run import -- --city Phoenix --state AZ --limit 10
//   npm run import -- --near 43.60,-116.35 --near 43.60,-116.62 --radius 12 --limit 30 --since 2022   (Treasure Valley, Idaho)
//   npm run import -- --zip 85004 --limit 10
//   npm run import -- --address "123 Main St, Phoenix, AZ 85004"
import { parseArgs } from 'node:util';
import { saveHouse } from '../server/db.js';
import { openDb } from '../server/open.js';
import { client, toHouse, rank } from '../server/rentcast.js';
import { assessedNow } from '../server/ada-county.js';

const { values: a } = parseArgs({ options: {
  city: { type: 'string' }, state: { type: 'string' }, zip: { type: 'string' },
  address: { type: 'string' }, limit: { type: 'string', default: '10' }, since: { type: 'string' },
  near: { type: 'string', multiple: true }, radius: { type: 'string', default: '20' }, 'max-calls': { type: 'string' },
} });
const limit = Number(a.limit);                              // houses to save
const maxCalls = Number(a['max-calls'] ?? limit + Math.max(1, (a.near ?? []).length));       // requests to spend
const spots = (a.near ?? []).map((n) => n.split(',').map(Number));

const type = { propertyType: 'Single Family' };
const searches = spots.length ? spots.map(([latitude, longitude]) => ({ latitude, longitude, radius: a.radius, ...type }))
  : a.address ? [{ address: a.address }]
  : a.zip ? [{ zipCode: a.zip, ...type }]
  : a.city && a.state ? [{ city: a.city, state: a.state, ...type }] : null;

if (!process.env.RENTCAST_API_KEY) quit('Add your RENTCAST_API_KEY to the .env file first.');
if (!searches) quit('Say where to look: --near, or --city and --state, or --zip, or --address.');
if (!Number.isInteger(limit) || limit < 1 || limit > 500) quit('--limit must be a whole number from 1 to 500.');

if (a.since && !/^(19|20)\d\d$/.test(a.since)) quit('--since must be a year, like 2022.');

if (!spots.every((p) => p.length === 2 && p.every(Number.isFinite))) quit('--near should look like 43.60,-116.45.');
if (!Number.isInteger(maxCalls) || maxCalls < 2) quit('--max-calls must be 2 or more.');

const db = openDb(process.env.DB_PATH || 'data/realty.db');
// One call per search (up to 500 listings each), then one per house for its public record.
const api = client(process.env.RENTCAST_API_KEY, { maxCalls });
let saved = 0;
try {
  const found = [];
  for (const where of searches) found.push(...await api.listings({ ...where, limit: 500 }));
  const listings = a.address ? found : rank(found);
  console.log(`${found.length} active listing(s) found, ${listings.length} worth checking.`);
  for (const listing of listings) {
    if (saved === limit) break;
    const record = await api.record(listing.formattedAddress);
    const { house, skip } = toHouse(listing, record, { since: a.since });
    if (skip) { console.log(`  skipped  ${listing.formattedAddress}: ${skip}`); continue; }
    if (record.county === 'Ada' && record.state === 'ID') {
      const now = await assessedNow(record.assessorID).catch(() => null);
      if (now) house.prices.push(now);
    }
    await saveHouse(db, house);
    saved++;
    console.log(`  saved    ${listing.formattedAddress}`);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
console.log(`${saved} house(s) saved, ${api.calls} API call(s) used.`);

function quit(msg) { console.error(msg); process.exit(1); }
