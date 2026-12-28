// Made-up houses so the site isn't empty on first run. Addresses and prices are invented.
// Dates are counted back from today, so the samples never go stale.
import { saveHouse } from './db.js';

const ago = (months) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
};

// [address, zip, lat, lng, beds, baths, sqft, built, bought, months ago, asking, listed months ago, earlier sales, improvements]
const rows = [
  ['101 Sample Street', '85006', 33.4655, -112.0480, 3, 2, 1340, 1954, 212000, 9, 389000, 1, [[214, 96000], [131, 118000]],
    ['gray-paint', 'gray-lvp', 'black-hardware', 'barn-door', 'house-numbers', 'landscaping']],
  ['102 Sample Street', '85014', 33.5090, -112.0560, 4, 2.5, 1980, 1968, 340000, 14, 615000, 2, [[190, 181000]],
    ['open-concept', 'white-shaker', 'quartz', 'led-lights', 'gray-lvp']],
  ['103 Sample Street', '85008', 33.4590, -111.9870, 2, 1, 910, 1947, 158000, 6, 299000, 0, [[160, 71000]],
    ['gray-paint', 'subway-tile', 'black-hardware', 'stainless', 'house-numbers']],
  ['104 Sample Street', '85018', 33.4990, -111.9900, 3, 2, 1620, 1961, 405000, 19, 649000, 3, [[100, 262000]],
    ['white-shaker', 'quartz', 'painted-brick', 'black-hardware', 'new-hvac']],
  ['105 Sample Street', '85020', 33.5650, -112.0530, 3, 2, 1510, 1972, 298000, 11, 419000, 1, [[205, 142000]],
    ['bath-refresh', 'gray-lvp', 'led-lights']],
  ['106 Sample Street', '85013', 33.5060, -112.0850, 3, 1, 1280, 1956, 265000, 74, 329000, 1, [[230, 109000]],
    ['new-roof']],
  ['107 Sample Street', '85016', 33.5140, -112.0220, 4, 3, 2350, 1979, 520000, 31, 712000, 2, [[150, 299000]],
    ['landscaping', 'gray-paint', 'stainless', 'house-numbers', 'new-roof']],
  ['108 Sample Street', '85003', 33.4520, -112.0800, 2, 2, 1120, 1938, 236000, 8, 459000, 0, [[260, 64000]],
    ['gray-lvp', 'gray-paint', 'painted-brick', 'barn-door', 'white-shaker']],
  ['109 Sample Street', '85015', 33.5080, -112.1010, 3, 2, 1450, 1959, 251000, 16, 335000, 4, [[180, 88000]],
    ['bath-refresh', 'quartz', 'subway-tile']],
];

export async function seed(db) {
  if (db.prepare('SELECT COUNT(*) AS n FROM houses').get().n) return 0;
  for (const [i, [address, zip, lat, lng, beds, baths, sqft, yearBuilt, bought, boughtAgo, ask, listedAgo, earlier, improvements]] of rows.entries()) {
    const thisYear = new Date().getUTCFullYear();
    const prices = [
      ...earlier.map(([m, price]) => ({ kind: 'sale', date: ago(m), price })),
      { kind: 'sale', date: ago(boughtAgo), price: bought },
      { kind: 'ask', date: ago(listedAgo), price: ask },
      ...[6, 5, 4, 3, 2, 1, 0].map((y) => ({
        kind: 'assessed', date: `${thisYear - y}-01-01`, price: Math.round((bought * 0.78 * 1.035 ** -y) / 100) * 100,
      })),
    ];
    await saveHouse(db, {
      source: 'sample', sourceId: `sample-${i}`, address, city: 'Phoenix', state: 'AZ', zip, lat, lng,
      beds, baths, sqft, yearBuilt, purchasePrice: bought, purchaseDate: ago(boughtAgo),
      askPrice: ask, listedDate: ago(listedAgo), prices, improvements,
    });
  }
  return rows.length;
}
