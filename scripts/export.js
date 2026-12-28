// Turn the local houses into SQL, to load into the live Cloudflare database.
//   npm run export                 (writes data/houses.sql)
// Safe to run twice: houses already there get fresh prices. Samples, comments and photos are left out.
import { writeFileSync } from 'node:fs';
import { openDb } from '../server/open.js';

const db = openDb(process.env.DB_PATH || 'data/realty.db');
const q = (v) => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
const out = [];
const houses = db.prepare("SELECT * FROM houses WHERE source = 'rentcast' AND status = 'visible'").all();
for (const { id, ...h } of houses) {
  const cols = Object.keys(h);
  const fresh = ['purchase_price', 'purchase_date', 'ask_price', 'listed_date', 'basis', 'lot', 'sold_date', 'updated_at'];
  out.push(`INSERT INTO houses (${cols}) VALUES (${cols.map((c) => q(h[c]))}) ON CONFLICT(source_id) DO UPDATE SET ${fresh.map((c) => `${c} = excluded.${c}`)};`);
  const rows = db.prepare('SELECT kind, date, price FROM prices WHERE house_id = ?').all(id).map((p) => `(${q(p.kind)},${q(p.date)},${p.price})`);
  if (rows.length) out.push(`INSERT OR REPLACE INTO prices SELECT h.id, p.column1, p.column2, p.column3 FROM houses h, (VALUES ${rows}) p WHERE h.source_id = ${q(h.source_id)};`);
}
const file = process.env.EXPORT_PATH || 'data/houses.sql';
writeFileSync(file, `${out.join('\n')}\n`);
console.log(`${houses.length} house(s) written to ${file}`);
