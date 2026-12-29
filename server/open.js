// Opens the local database file. Cloudflare uses D1 instead (see worker.js).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { OFFERS } from './db.js';

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  db.exec(OFFERS);
  const have = new Set(db.prepare('PRAGMA table_info(houses)').all().map((c) => c.name));
  for (const [name, type] of [['basis', "TEXT NOT NULL DEFAULT 'sale'"], ['lot', 'INTEGER'], ['sold_date', 'TEXT']]) {
    if (!have.has(name)) db.exec(`ALTER TABLE houses ADD COLUMN ${name} ${type}`);
  }
  return db;
}
