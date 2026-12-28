import { openDb } from './db.js';
import { seed } from './seed.js';
import { createApp } from './app.js';

const env = process.env;
const db = openDb(env.DB_PATH || 'data/realty.db');
if ((env.SEED_SAMPLES ?? 'true') !== 'false') {
  const n = seed(db);
  if (n) console.log(`Added ${n} made-up sample houses.`);
} else {
  db.exec("DELETE FROM houses WHERE source = 'sample'");
}

const port = Number(env.PORT) || 3000;
createApp(db, {
  adminToken: env.ADMIN_TOKEN,
  trustProxy: env.TRUST_PROXY === 'true',
  secureCookies: env.SECURE_COOKIES === 'true',
}).listen(port, () => console.log(`Realty vs. Reality is open at http://localhost:${port}`));
