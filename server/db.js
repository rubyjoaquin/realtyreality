// All the queries. `db` is either node:sqlite or the D1 wrapper in worker.js; both have
// prepare(sql).get/all/run. D1 answers later, so everything here is awaited.
import { BY_KEY } from './catalog.js';
import { verdict } from '../public/js/math.js';

export const SPOTTERS_NEEDED = 2;  // visitors who must tag an improvement before it counts
export const REPORTS_TO_HIDE = 3;  // reports from different networks that hide a comment

// What visitors would pay, one price each per house. Created here instead of in schema.sql because the live
// database was set up before this existed: the server adds the table itself when it starts.
export const OFFERS = `CREATE TABLE IF NOT EXISTS offers (
  house_id INTEGER NOT NULL REFERENCES houses(id) ON DELETE CASCADE,
  who TEXT NOT NULL, price INTEGER NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (house_id, who)
)`;

export const salt = async (db) => (await db.prepare("SELECT value FROM meta WHERE key = 'salt'").get()).value;

/** Insert a house, or refresh the asking price of one we already have. Returns its id. */
export async function saveHouse(db, h) {
  const { id } = await db.prepare(`
    INSERT INTO houses (source, source_id, status, address, city, state, zip, lat, lng, beds, baths,
      sqft, year_built, mls, purchase_price, purchase_date, ask_price, listed_date, link, basis, lot, sold_date, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(source_id) DO UPDATE SET purchase_price = excluded.purchase_price,
      purchase_date = excluded.purchase_date, ask_price = excluded.ask_price,
      listed_date = excluded.listed_date, basis = excluded.basis, lot = excluded.lot, sold_date = excluded.sold_date, updated_at = excluded.updated_at
    RETURNING id`).get(
    h.source, h.sourceId ?? null, h.status ?? 'visible', h.address, h.city, h.state, h.zip,
    h.lat ?? null, h.lng ?? null, h.beds ?? null, h.baths ?? null, h.sqft ?? null, h.yearBuilt ?? null,
    h.mls ?? null, h.purchasePrice, h.purchaseDate, h.askPrice, h.listedDate, h.link ?? null, h.basis ?? 'sale', h.lot ?? null, h.soldDate ?? null,
    new Date().toISOString());
  const add = db.prepare('INSERT OR REPLACE INTO prices VALUES (?,?,?,?)');
  for (const p of h.prices ?? []) await add.run(id, p.kind, p.date, p.price);
  const spot = db.prepare('INSERT OR IGNORE INTO spots VALUES (?,?,?)');
  for (const key of h.improvements ?? []) if (BY_KEY.has(key)) await spot.run(id, key, 'poster');
  if (h.photo) await savePhoto(db, id, h.photo);
  return id;
}

export const savePhoto = (db, id, { type, bytes, credit }) =>
  db.prepare('INSERT OR REPLACE INTO photos VALUES (?,?,?,?)').run(id, type, bytes, credit);

const tax = (v) => (v ? { date: v.slice(0, 10), price: Number(v.slice(11)) } : null); // '2022-01-01 325900'

const shape = (r) => ({
  id: r.id, source: r.source, address: r.address, city: r.city, state: r.state, zip: r.zip,
  lat: r.lat, lng: r.lng, beds: r.beds, baths: r.baths, sqft: r.sqft, yearBuilt: r.year_built,
  mls: r.mls, purchasePrice: r.purchase_price, purchaseDate: r.purchase_date,
  askPrice: r.ask_price, listedDate: r.listed_date, updatedAt: r.updated_at,
  basis: r.basis, lot: r.lot, soldDate: r.sold_date, comments: r.comment_count, photoCredit: r.photo_credit, priorAsk: r.prior_ask,
  tax2020: tax(r.tax_2020), taxFirst: tax(r.tax_first), offerCount: r.offer_count, offerAverage: r.offer_average,
});

const SELECT = `SELECT h.*, (SELECT COUNT(*) FROM comments c
  WHERE c.house_id = h.id AND c.status != 'hidden') AS comment_count,
  (SELECT COUNT(*) FROM offers o WHERE o.house_id = h.id) AS offer_count,
  (SELECT ROUND(AVG(price)) FROM offers o WHERE o.house_id = h.id) AS offer_average,
  (SELECT date || ' ' || price FROM prices t WHERE t.house_id = h.id AND t.kind = 'assessed' AND t.date BETWEEN '2019-01-01' AND '2020-12-31'
    ORDER BY t.date DESC LIMIT 1) AS tax_2020,
  (SELECT date || ' ' || price FROM prices t WHERE t.house_id = h.id AND t.kind = 'assessed' AND t.date >= '2021-01-01'
    ORDER BY t.date LIMIT 1) AS tax_first,
  (SELECT credit FROM photos p WHERE p.house_id = h.id) AS photo_credit,
  (SELECT price FROM prices a WHERE a.house_id = h.id AND a.kind = 'ask' AND a.date < h.listed_date
    AND a.date >= date(h.listed_date, '-24 months') ORDER BY a.date DESC LIMIT 1) AS prior_ask FROM houses h`;

export const listHouses = async (db) =>
  (await db.prepare(`${SELECT} WHERE h.status = 'visible' ORDER BY h.listed_date DESC LIMIT 500`).all())
    .map(shape).map((h) => ({ ...h, verdict: verdict(h) }));

/** `who` is the visitor (likes); `net` is their hashed network address (improvement tags). */
export async function getHouse(db, id, who, net) {
  const row = await db.prepare(`${SELECT} WHERE h.id = ? AND h.status = 'visible'`).get(id);
  if (!row) return null;
  const house = shape(row);
  const spots = (await db.prepare(`SELECT key, COUNT(*) AS n, MAX(who = 'poster') AS poster, MAX(who = ?) AS mine
    FROM spots WHERE house_id = ? GROUP BY key`).all(net, id))
    .map((s) => ({ ...BY_KEY.get(s.key), spotters: s.n, mine: !!s.mine, counts: !!s.poster || s.n >= SPOTTERS_NEEDED }))
    .filter((s) => s.key);
  return {
    ...house,
    verdict: verdict(house),
    prices: await db.prepare('SELECT kind, date, price FROM prices WHERE house_id = ? ORDER BY date').all(id),
    offers: (await db.prepare('SELECT price FROM offers WHERE house_id = ? ORDER BY price LIMIT 500').all(id)).map((o) => o.price),
    myOffer: (await db.prepare('SELECT price FROM offers WHERE house_id = ? AND who = ?').get(id, who))?.price ?? null,
    improvements: spots.sort((a, b) => b.cost - a.cost),
    thread: (await db.prepare(`SELECT c.id, c.name, c.body, c.created_at AS createdAt,
        (SELECT COUNT(*) FROM likes l WHERE l.comment_id = c.id) AS likes,
        EXISTS (SELECT 1 FROM likes l WHERE l.comment_id = c.id AND l.who = ?) AS liked
      FROM comments c WHERE c.house_id = ? AND c.status != 'hidden'
      ORDER BY likes DESC, c.id DESC LIMIT 200`).all(who, id)).map((c) => ({ ...c, liked: !!c.liked })),
  };
}
