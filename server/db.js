import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { BY_KEY } from './catalog.js';
import { verdict } from '../public/js/math.js';

export const SPOTTERS_NEEDED = 2;  // visitors who must tag an improvement before it counts
export const REPORTS_TO_HIDE = 3;  // reports from different networks that hide a comment

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS houses (
      id INTEGER PRIMARY KEY,
      source TEXT NOT NULL CHECK (source IN ('sample','rentcast','community')),
      source_id TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','pending','hidden')),
      address TEXT NOT NULL, city TEXT NOT NULL, state TEXT NOT NULL, zip TEXT NOT NULL,
      lat REAL, lng REAL,
      beds REAL, baths REAL, sqft INTEGER, year_built INTEGER, mls TEXT,
      purchase_price INTEGER NOT NULL, purchase_date TEXT NOT NULL,
      ask_price INTEGER NOT NULL, listed_date TEXT NOT NULL,
      link TEXT,
      basis TEXT NOT NULL DEFAULT 'sale' CHECK (basis IN ('sale','list','assessed')),
      lot INTEGER,      -- square feet
      sold_date TEXT,   -- set when it sold after purchase_date for a price that isn't public
      updated_at TEXT NOT NULL
    );
    -- kind: 'sale' = recorded sale, 'ask' = asking price, 'assessed' = tax-assessed value
    CREATE TABLE IF NOT EXISTS prices (
      house_id INTEGER NOT NULL REFERENCES houses(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('sale','ask','assessed')),
      date TEXT NOT NULL, price INTEGER NOT NULL,
      PRIMARY KEY (house_id, kind, date)
    );
    CREATE TABLE IF NOT EXISTS photos (
      house_id INTEGER PRIMARY KEY REFERENCES houses(id) ON DELETE CASCADE,
      type TEXT NOT NULL, bytes BLOB NOT NULL, credit TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS spots (
      house_id INTEGER NOT NULL REFERENCES houses(id) ON DELETE CASCADE,
      key TEXT NOT NULL, who TEXT NOT NULL,
      PRIMARY KEY (house_id, key, who)
    );
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY,
      house_id INTEGER NOT NULL REFERENCES houses(id) ON DELETE CASCADE,
      name TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','approved'))
    );
    CREATE INDEX IF NOT EXISTS comments_house ON comments(house_id);
    CREATE TABLE IF NOT EXISTS likes (
      comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
      who TEXT NOT NULL, PRIMARY KEY (comment_id, who)
    );
    CREATE TABLE IF NOT EXISTS reports (
      kind TEXT NOT NULL CHECK (kind IN ('house','comment')),
      target_id INTEGER NOT NULL, who TEXT NOT NULL,
      PRIMARY KEY (kind, target_id, who)
    );
  `);
  const have = new Set(db.prepare('PRAGMA table_info(houses)').all().map((c) => c.name));
  for (const [name, type] of [['basis', "TEXT NOT NULL DEFAULT 'sale'"], ['lot', 'INTEGER'], ['sold_date', 'TEXT']]) {
    if (!have.has(name)) db.exec(`ALTER TABLE houses ADD COLUMN ${name} ${type}`);
  }
  db.prepare("INSERT OR IGNORE INTO meta VALUES ('salt', ?)").run(randomBytes(32).toString('hex'));
  return db;
}

export const salt = (db) => db.prepare("SELECT value FROM meta WHERE key = 'salt'").get().value;

export function transaction(db, fn) {
  db.exec('BEGIN');
  try { const out = fn(); db.exec('COMMIT'); return out; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** Insert a house, or refresh the asking price of one we already have. Returns its id. */
export function saveHouse(db, h) {
  return transaction(db, () => {
    const { id } = db.prepare(`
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
    for (const p of h.prices ?? []) add.run(id, p.kind, p.date, p.price);
    const spot = db.prepare('INSERT OR IGNORE INTO spots VALUES (?,?,?)');
    for (const key of h.improvements ?? []) if (BY_KEY.has(key)) spot.run(id, key, 'poster');
    if (h.photo) savePhoto(db, id, h.photo);
    return id;
  });
}

export const savePhoto = (db, id, { type, bytes, credit }) =>
  db.prepare('INSERT OR REPLACE INTO photos VALUES (?,?,?,?)').run(id, type, bytes, credit);

const shape = (r) => ({
  id: r.id, source: r.source, address: r.address, city: r.city, state: r.state, zip: r.zip,
  lat: r.lat, lng: r.lng, beds: r.beds, baths: r.baths, sqft: r.sqft, yearBuilt: r.year_built,
  mls: r.mls, purchasePrice: r.purchase_price, purchaseDate: r.purchase_date,
  askPrice: r.ask_price, listedDate: r.listed_date, updatedAt: r.updated_at,
  basis: r.basis, lot: r.lot, soldDate: r.sold_date, comments: r.comment_count, photoCredit: r.photo_credit, priorAsk: r.prior_ask,
});

const SELECT = `SELECT h.*, (SELECT COUNT(*) FROM comments c
  WHERE c.house_id = h.id AND c.status != 'hidden') AS comment_count,
  (SELECT credit FROM photos p WHERE p.house_id = h.id) AS photo_credit,
  (SELECT price FROM prices a WHERE a.house_id = h.id AND a.kind = 'ask' AND a.date < h.listed_date
    AND a.date >= date(h.listed_date, '-24 months') ORDER BY a.date DESC LIMIT 1) AS prior_ask FROM houses h`;

export const listHouses = (db) =>
  db.prepare(`${SELECT} WHERE h.status = 'visible' ORDER BY h.listed_date DESC LIMIT 500`).all()
    .map(shape).map((h) => ({ ...h, verdict: verdict(h) }));

/** `who` is the visitor (likes); `net` is their hashed network address (improvement tags). */
export function getHouse(db, id, who, net) {
  const row = db.prepare(`${SELECT} WHERE h.id = ? AND h.status = 'visible'`).get(id);
  if (!row) return null;
  const house = shape(row);
  const spots = db.prepare(`SELECT key, COUNT(*) AS n, MAX(who = 'poster') AS poster, MAX(who = ?) AS mine
    FROM spots WHERE house_id = ? GROUP BY key`).all(net, id)
    .map((s) => ({ ...BY_KEY.get(s.key), spotters: s.n, mine: !!s.mine, counts: !!s.poster || s.n >= SPOTTERS_NEEDED }))
    .filter((s) => s.key);
  return {
    ...house,
    verdict: verdict(house),
    prices: db.prepare('SELECT kind, date, price FROM prices WHERE house_id = ? ORDER BY date').all(id),
    improvements: spots.sort((a, b) => b.cost - a.cost),
    thread: db.prepare(`SELECT c.id, c.name, c.body, c.created_at AS createdAt,
        (SELECT COUNT(*) FROM likes l WHERE l.comment_id = c.id) AS likes,
        EXISTS (SELECT 1 FROM likes l WHERE l.comment_id = c.id AND l.who = ?) AS liked
      FROM comments c WHERE c.house_id = ? AND c.status != 'hidden'
      ORDER BY likes DESC, c.id DESC LIMIT 200`).all(who, id).map((c) => ({ ...c, liked: !!c.liked })),
  };
}
