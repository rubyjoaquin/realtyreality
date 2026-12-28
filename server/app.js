import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHmac, createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { join, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listHouses, getHouse, saveHouse, savePhoto, salt, REPORTS_TO_HIDE } from './db.js';
import { CATALOG, BY_KEY } from './catalog.js';

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; "
    + "style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

class Oops extends Error { constructor(status, msg) { super(msg); this.status = status; } }

export function createApp(db, { adminToken = '', trustProxy = false, secureCookies = false } = {}) {
  const key = salt(db);
  const hash = (s) => createHmac('sha256', key).update(s).digest('hex').slice(0, 32);

  // --- rate limits, kept in memory -------------------------------------------------
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.until < now) hits.delete(k); }, 6e4).unref();
  function limit(req, what, max, minutes) {
    const k = `${what}:${req.ipHash}`;
    let h = hits.get(k);
    if (!h || h.until < Date.now()) hits.set(k, h = { n: 0, until: Date.now() + minutes * 6e4 });
    if (++h.n > max) throw new Oops(429, 'Too many tries. Wait a few minutes and try again.');
  }

  function visible(kind, id) {
    const sql = kind === 'house' ? "SELECT id FROM houses WHERE id = ? AND status = 'visible'"
      : "SELECT c.id FROM comments c JOIN houses h ON h.id = c.house_id WHERE c.id = ? AND c.status != 'hidden' AND h.status = 'visible'";
    if (!db.prepare(sql).get(id)) throw new Oops(404, `That ${kind} isn't here any more.`);
  }

  function requireAdmin(req) {
    if (!adminToken) throw new Oops(403, 'Admin is switched off. Set ADMIN_TOKEN in .env to turn it on.');
    limit(req, 'admin', 120, 10);
    const sha = (s) => createHash('sha256').update(s).digest();
    const given = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!timingSafeEqual(sha(given), sha(adminToken))) throw new Oops(401, 'Wrong admin password.');
  }

  // --- routes ----------------------------------------------------------------------
  const routes = [
    ['GET', /^\/api\/houses$/, () => listHouses(db)],
    ['GET', /^\/api\/houses\/(\d+)\/photo$/, (req, [id]) => {
      visible('house', id);
      const p = db.prepare('SELECT type, bytes FROM photos WHERE house_id = ?').get(id);
      if (!p) throw new Oops(404, 'No photo for that house.');
      return new Picture(p);
    }],
    ['GET', /^\/api\/catalog$/, () => CATALOG],
    ['GET', /^\/api\/houses\/(\d+)$/, (req, [id]) => {
      const house = getHouse(db, id, req.visitor, req.ipHash);
      if (!house) throw new Oops(404, 'We can\'t find that house.');
      return house;
    }],

    ['POST', /^\/api\/houses$/, (req, _, b) => {
      limit(req, 'post-house', 5, 60);
      saveHouse(db, { ...checkHouse(b), source: 'community', status: 'pending' });
      return { ok: true };
    }],

    ['POST', /^\/api\/houses\/(\d+)\/comments$/, (req, [id], b) => {
      visible('house', id);
      const name = text(b.name, 'Name', 2, 40);
      const body = text(b.body, 'Comment', 2, 600);
      checkSpeech(`${name} ${body}`);
      limit(req, 'comment', 6, 10);
      db.prepare('INSERT INTO comments (house_id, name, body, created_at) VALUES (?,?,?,?)')
        .run(id, name, body, new Date().toISOString());
      return getHouse(db, id, req.visitor, req.ipHash);
    }],

    ['POST', /^\/api\/houses\/(\d+)\/spots$/, (req, [id], b) => {
      visible('house', id);
      if (!BY_KEY.has(b.key)) throw new Oops(400, 'Pick an improvement from the list.');
      limit(req, 'spot', 40, 10);
      // Tied to the network, not the cookie, so clearing cookies can't fake a second witness.
      const undone = db.prepare('DELETE FROM spots WHERE house_id = ? AND key = ? AND who = ?').run(id, b.key, req.ipHash);
      if (!undone.changes) db.prepare('INSERT INTO spots VALUES (?,?,?)').run(id, b.key, req.ipHash);
      return getHouse(db, id, req.visitor, req.ipHash);
    }],

    ['POST', /^\/api\/comments\/(\d+)\/like$/, (req, [id]) => {
      visible('comment', id);
      limit(req, 'like', 60, 10);
      const undone = db.prepare('DELETE FROM likes WHERE comment_id = ? AND who = ?').run(id, req.visitor);
      if (!undone.changes) db.prepare('INSERT INTO likes VALUES (?,?)').run(id, req.visitor);
      return { liked: !undone.changes, likes: db.prepare('SELECT COUNT(*) AS n FROM likes WHERE comment_id = ?').get(id).n };
    }],

    ['POST', /^\/api\/(house|comment)s\/(\d+)\/report$/, (req, [kind, id]) => {
      visible(kind, id);
      limit(req, 'report', 10, 60);
      db.prepare('INSERT OR IGNORE INTO reports VALUES (?,?,?)').run(kind, id, req.ipHash);
      const { n } = db.prepare('SELECT COUNT(*) AS n FROM reports WHERE kind = ? AND target_id = ?').get(kind, id);
      // Comments hide themselves; houses wait for an admin. 'approved' comments stay up.
      if (kind === 'comment' && n >= REPORTS_TO_HIDE) {
        db.prepare("UPDATE comments SET status = 'hidden' WHERE id = ? AND status = 'visible'").run(id);
      }
      return { ok: true };
    }],

    ['GET', /^\/api\/admin\/queue$/, (req) => {
      requireAdmin(req);
      const reports = (kind, t) => `(SELECT COUNT(*) FROM reports r WHERE r.kind = '${kind}' AND r.target_id = ${t}.id)`;
      const photo = db.prepare('SELECT type, bytes, credit FROM photos WHERE house_id = ?');
      return {
        houses: db.prepare(`SELECT id, address, city, state, zip, purchase_price AS purchasePrice, purchase_date AS purchaseDate,
          ask_price AS askPrice, listed_date AS listedDate, link, status, ${reports('house', 'h')} AS reports
          FROM houses h WHERE status = 'pending' OR (status = 'visible' AND reports > 0) ORDER BY reports DESC, id`).all()
          .map((h) => { const p = photo.get(h.id); return p ? { ...h, photoCredit: p.credit, photo: `data:${p.type};base64,${Buffer.from(p.bytes).toString('base64')}` } : h; }),
        comments: db.prepare(`SELECT id, house_id AS houseId, name, body, status, ${reports('comment', 'c')} AS reports
          FROM comments c WHERE reports > 0 ORDER BY reports DESC, id`).all(),
      };
    }],

    ['POST', /^\/api\/admin\/houses\/(\d+)\/photo$/, (req, [id], b) => {
      requireAdmin(req);
      if (!db.prepare('SELECT id FROM houses WHERE id = ?').get(id)) throw new Oops(404, 'No house with that number.');
      const photo = checkPhoto(b);
      if (!photo) throw new Oops(400, 'Choose a photo.');
      savePhoto(db, id, photo);
      return { ok: true };
    }],

    ['POST', /^\/api\/admin\/(house|comment)s\/(\d+)$/, (req, [kind, id], b) => {
      requireAdmin(req);
      const status = { keep: kind === 'house' ? 'visible' : 'approved', hide: 'hidden' }[b.action];
      if (!status) throw new Oops(400, 'Action must be keep or hide.');
      db.prepare(`UPDATE ${kind}s SET status = ? WHERE id = ?`).run(status, id);
      db.prepare('DELETE FROM reports WHERE kind = ? AND target_id = ?').run(kind, id);
      return { ok: true };
    }],
  ];

  return createServer(async (req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (!pathname.startsWith('/api/')) return await serveFile(req, res, pathname);

      const forwarded = trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim();
      req.ipHash = hash(forwarded || req.socket.remoteAddress || '');
      req.visitor = visitor(req, res);
      res.setHeader('Cache-Control', 'no-store');

      const route = routes.find(([m, re]) => m === req.method && re.test(pathname));
      if (!route) throw new Oops(404, 'Nothing at that address.');
      const body = req.method === 'POST' ? await readJson(req, /houses$|\/photo$/.test(pathname) ? 3_000_000 : 16_384) : null;
      const out = route[2](req, pathname.match(route[1]).slice(1), body);
      if (out instanceof Picture) {
        res.writeHead(200, { 'Content-Type': out.type, 'Cache-Control': 'public, max-age=300' });
        return res.end(out.bytes);
      }
      send(res, 200, out);
    } catch (e) {
      if (!(e instanceof Oops)) console.error(e);
      if (res.headersSent) return res.destroy();
      send(res, e.status ?? 500, { error: e instanceof Oops ? e.message : 'Something broke on our end. Try again in a minute.' });
    }
  });

  function visitor(req, res) {
    const found = /(?:^|;\s*)visitor=([0-9a-f-]{36})(?:;|$)/.exec(req.headers.cookie ?? '');
    if (found) return hash(found[1]);
    const id = randomUUID();
    res.setHeader('Set-Cookie', `visitor=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secureCookies ? '; Secure' : ''}`);
    return hash(id);
  }
}

// --- helpers -------------------------------------------------------------------------
function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readJson(req, max) {
  // Browsers can't send this content type across sites without asking first, which blocks forged posts.
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new Oops(415, 'Send JSON.');
  const parts = [];
  let size = 0;
  for await (const part of req) {
    if ((size += part.length) > max) throw new Oops(413, 'That\'s too long.');
    parts.push(part);
  }
  let b;
  try { b = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new Oops(400, 'That wasn\'t valid JSON.'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Oops(400, 'Send a JSON object.');
  return b;
}

async function serveFile(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new Oops(405, 'Not allowed.');
  let path;
  try { path = normalize(join(PUBLIC, decodeURIComponent(pathname))); } catch { throw new Oops(400, 'Bad address.'); }
  if (!path.startsWith(PUBLIC + sep) || path.includes('\0')) path = join(PUBLIC, 'index.html');
  const isPage = !extname(path);
  if (isPage) path = join(PUBLIC, 'index.html'); // the browser-side router takes it from here
  let file;
  try { file = await readFile(path); } catch { throw new Oops(404, 'File not found.'); }
  res.writeHead(200, {
    'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
    'Cache-Control': /[\\/](fonts|vendor)[\\/]/.test(path) ? 'public, max-age=604800' : 'no-cache',
  });
  res.end(req.method === 'HEAD' ? undefined : file);
}

function text(v, label, min, max) {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (s.length < min) throw new Oops(400, `${label} is missing or too short.`);
  if (s.length > max) throw new Oops(400, `${label} is too long. Keep it under ${max} characters.`);
  return s;
}

// Contact details and links never go up.
function checkSpeech(s) {
  if (/https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|info|biz|ru|xyz)\b/i.test(s)) throw new Oops(400, 'Links aren\'t allowed in comments.');
  if (/\S+@\S+\.\S+/.test(s) || /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}\b|\b\d{10}\b/.test(s)) {
    throw new Oops(400, 'Leave out phone numbers and emails. Keep it about the house and the price.');
  }
}

class Picture { constructor({ type, bytes }) { this.type = type; this.bytes = bytes; } }

/** The browser shrinks photos and re-saves them as JPEG, which also drops location data. */
function checkPhoto(b) {
  if (!b.photo) return null;
  if (typeof b.photo !== 'string' || !b.photo.startsWith('data:image/jpeg;base64,')) throw new Oops(400, 'That photo didn\'t come through. Try another file.');
  const bytes = Buffer.from(b.photo.slice(23), 'base64');
  if (bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Oops(400, 'That file isn\'t a photo we can read.');
  return { type: 'image/jpeg', bytes, credit: text(b.credit, 'Photo credit', 2, 80) };
}

export function checkHouse(b) {
  const number = (v, label, min, max, optional) => {
    if (optional && (v === '' || v == null)) return null;
    const n = Number(v);
    if (v === '' || v == null || !Number.isFinite(n) || n < min || n > max) {
      throw new Oops(400, `${label} should be a number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`);
    }
    return n;
  };
  const today = new Date().toISOString().slice(0, 10);
  const date = (v, label) => {
    const ok = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
      && new Date(v).toISOString().startsWith(v);
    if (!ok || v < '1900-01-01') throw new Oops(400, `${label} isn't a valid date.`);
    if (v > today) throw new Oops(400, `${label} can't be in the future.`);
    return v;
  };
  const h = {
    address: text(b.address, 'Street address', 5, 100), city: text(b.city, 'City', 2, 60),
    state: text(b.state, 'State', 2, 2).toUpperCase(), zip: text(b.zip, 'ZIP code', 5, 10),
    beds: number(b.beds, 'Beds', 0, 50, true), baths: number(b.baths, 'Baths', 0, 50, true),
    sqft: number(b.sqft, 'Square feet', 100, 100_000, true), yearBuilt: number(b.yearBuilt, 'Year built', 1600, 2100, true),
    purchasePrice: Math.round(number(b.purchasePrice, 'Purchase price', 10_000, 500_000_000)),
    purchaseDate: date(b.purchaseDate, 'Purchase date'),
    askPrice: Math.round(number(b.askPrice, 'Asking price', 10_000, 500_000_000)),
    listedDate: date(b.listedDate, 'Listing date'),
    link: null,
  };
  if (!/^[A-Z]{2}$/.test(h.state)) throw new Oops(400, 'State should be two letters, like AZ.');
  if (!/^\d{5}(-\d{4})?$/.test(h.zip)) throw new Oops(400, 'ZIP code should be five digits.');
  if (h.listedDate <= h.purchaseDate) throw new Oops(400, 'The listing date has to come after the purchase date.');
  let link;
  try { link = new URL(text(b.link, 'Source link', 10, 500)); } catch { throw new Oops(400, 'Add a link to where you found these numbers.'); }
  if (link.protocol !== 'https:') throw new Oops(400, 'The source link has to start with https://.');
  h.link = link.href;

  h.basis = b.basis ?? 'sale';
  if (!['sale', 'list', 'assessed'].includes(h.basis)) throw new Oops(400, 'Pick where the starting price comes from.');
  h.photo = checkPhoto(b);
  const assessed = number(b.assessed, 'Tax-assessed value', 1000, 500_000_000, true);
  const keys = Array.isArray(b.improvements) ? b.improvements : [];
  h.improvements = CATALOG.map((c) => c.key).filter((k) => keys.includes(k));
  h.prices = [
    { kind: { sale: 'sale', list: 'ask', assessed: 'assessed' }[h.basis], date: h.purchaseDate, price: h.purchasePrice },
    { kind: 'ask', date: h.listedDate, price: h.askPrice },
    ...(assessed ? [{ kind: 'assessed', date: `${today.slice(0, 4)}-01-01`, price: Math.round(assessed) }] : []),
  ];
  return h;
}
