// Pull real listings into the database.
//   npm run import -- --city Phoenix --state AZ --limit 10
//   npm run import -- --near 43.60,-116.45 --radius 22 --limit 30 --since 2022   (Treasure Valley, Idaho)
//   npm run import -- --zip 85004 --limit 10
//   npm run import -- --address "123 Main St, Phoenix, AZ 85004"
import { parseArgs } from 'node:util';
import { openDb, saveHouse } from '../server/db.js';
import { client, toHouse } from '../server/rentcast.js';

const { values: a } = parseArgs({ options: {
  city: { type: 'string' }, state: { type: 'string' }, zip: { type: 'string' },
  address: { type: 'string' }, limit: { type: 'string', default: '10' }, since: { type: 'string' },
  near: { type: 'string' }, radius: { type: 'string', default: '20' }, 'max-calls': { type: 'string' },
} });
const limit = Number(a.limit);                              // houses to save
const maxCalls = Number(a['max-calls'] ?? limit + 1);       // requests to spend
const [latitude, longitude] = (a.near ?? '').split(',').map(Number);

const where = a.near ? { latitude, longitude, radius: a.radius, propertyType: 'Single Family' }
  : a.address ? { address: a.address }
  : a.zip ? { zipCode: a.zip }
  : a.city && a.state ? { city: a.city, state: a.state } : null;

if (!process.env.RENTCAST_API_KEY) quit('Add your RENTCAST_API_KEY to the .env file first.');
if (!where) quit('Say where to look: --near, or --city and --state, or --zip, or --address.');
if (!Number.isInteger(limit) || limit < 1 || limit > 500) quit('--limit must be a whole number from 1 to 500.');

if (a.since && !/^(19|20)\d\d$/.test(a.since)) quit('--since must be a year, like 2022.');

if (a.near && !(Number.isFinite(latitude) && Number.isFinite(longitude))) quit('--near should look like 43.60,-116.45.');
if (!Number.isInteger(maxCalls) || maxCalls < 2) quit('--max-calls must be 2 or more.');

const db = openDb(process.env.DB_PATH || 'data/realty.db');
// One call for a page of listings, then one per house for its public record.
const api = client(process.env.RENTCAST_API_KEY, { maxCalls });
let saved = 0;
try {
  const listings = await api.listings({ ...where, limit: Math.max(limit, maxCalls - 1) });
  console.log(`${listings.length} active listing(s) found.`);
  for (const listing of listings) {
    if (saved === limit) break;
    const { house, skip } = toHouse(listing, await api.record(listing.formattedAddress), { since: a.since });
    if (skip) { console.log(`  skipped  ${listing.formattedAddress}: ${skip}`); continue; }
    saveHouse(db, house);
    saved++;
    console.log(`  saved    ${listing.formattedAddress}`);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
console.log(`${saved} house(s) saved, ${api.calls} API call(s) used.`);

function quit(msg) { console.error(msg); process.exit(1); }
