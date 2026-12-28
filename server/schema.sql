-- Every table the site uses. Works for both the local file and Cloudflare D1.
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
-- Rate limits: how many times `k` happened, and when the count starts over.
CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);
-- Random salt for hashing visitor addresses. Made inside the database, so nobody ever sees it.
INSERT OR IGNORE INTO meta VALUES ('salt', lower(hex(randomblob(32))));
