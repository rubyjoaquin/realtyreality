// Pull real listings into the database.
//   npm run import -- --city Phoenix --state AZ --limit 10
//   npm run import -- --zip 85004 --limit 10
//   npm run import -- --address "123 Main St, Phoenix, AZ 85004"
import { parseArgs } from 'node:util';
import { openDb, saveHouse } from '../server/db.js';
import { client, toHouse } from '../server/rentcast.js';

const { values: a } = parseArgs({ options: {
  city: { type: 'string' }, state: { type: 'string' }, zip: { type: 'string' },
  address: { type: 'string' }, limit: { type: 'string', default: '10' },
} });
const limit = Number(a.limit);

const where = a.address ? { address: a.address }
  : a.zip ? { zipCode: a.zip }
  : a.city && a.state ? { city: a.city, state: a.state } : null;

if (!process.env.RENTCAST_API_KEY) quit('Add your RENTCAST_API_KEY to the .env file first.');
if (!where) quit('Say where to look: --city and --state, or --zip, or --address.');
if (!Number.isInteger(limit) || limit < 1 || limit > 500) quit('--limit must be a whole number from 1 to 500.');

const db = openDb(process.env.DB_PATH || 'data/realty.db');
// One call for the listings, then one per house for its public record.
const api = client(process.env.RENTCAST_API_KEY, { maxCalls: limit + 1 });
let saved = 0;
try {
  const listings = await api.listings({ ...where, limit });
  console.log(`${listings.length} active listing(s) found.`);
  for (const listing of listings) {
    const { house, skip } = toHouse(listing, await api.record(listing.formattedAddress));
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
