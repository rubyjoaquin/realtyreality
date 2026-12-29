// The API: takes a web Request, gives back a web Response. Runs the same on Node (node-server.js)
// and Cloudflare (worker.js).
import { createHmac, createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { listHouses, getHouse, saveHouse, savePhoto, salt, OFFERS, REPORTS_TO_HIDE } from './db.js';
import { CATALOG, BY_KEY } from './catalog.js';
import { streetView, bearing } from './streetview.js';

// Google's first 10,000 photos a month are free. 300 a day can't reach that.
export const STREET_VIEWS_A_DAY = 300;

// Pages get the same headers on Cloudflare from public/_headers. A test keeps the two in step.
export const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; "
    + "style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

class Oops extends Error { constructor(status, msg) { super(msg); this.status = status; } }

export function createApi(db, { adminToken = '', secureCookies = false, streetViewKey = '', fetchFn } = {}) {
  let key;
  const street = streetViewKey ? streetView(streetViewKey, fetchFn) : null;
  const hash = (s) => createHmac('sha256', key).update(s).digest('hex').slice(0, 32);

  async function limit(req, what, max, minutes, who = req.ipHash) {
    const now = Date.now();
    if (Math.random() < 0.02) await db.prepare('DELETE FROM hits WHERE until < ?').run(now);
    const { n } = await db.prepare(`INSERT INTO hits VALUES (?1, 1, ?2) ON CONFLICT(k) DO UPDATE SET
      n = CASE WHEN until < ?3 THEN 1 ELSE n + 1 END, until = CASE WHEN until < ?3 THEN ?2 ELSE until END
      RETURNING n`).get(`${what}:${who}`, now + minutes * 6e4, now);
    if (n > max) throw new Oops(429, 'Too many tries. Wait a few minutes and try again.');
  }

  async function visible(kind, id) {
    const sql = kind === 'house' ? "SELECT id FROM houses WHERE id = ? AND status = 'visible'"
      : "SELECT c.id FROM comments c JOIN houses h ON h.id = c.house_id WHERE c.id = ? AND c.status != 'hidden' AND h.status = 'visible'";
    if (!await db.prepare(sql).get(id)) throw new Oops(404, `That ${kind} isn't here any more.`);
  }

  // Camera settings live in the meta table, so older databases need no change.
  async function place(id) {
    const h = await db.prepare(`SELECT address, city, state, zip, lat, lng,
      (SELECT value FROM meta WHERE key = 'camera:' || houses.id) AS camera FROM houses WHERE id = ?`).get(id);
    return h && { ...h, camera: h.camera ? JSON.parse(h.camera) : null };
  }

  async function requireAdmin(req) {
    if (!adminToken) throw new Oops(403, 'Admin is switched off. Set ADMIN_TOKEN to turn it on.');
    await limit(req, 'admin', 120, 10);
    const sha = (s) => createHash('sha256').update(s).digest();
    const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!timingSafeEqual(sha(given), sha(adminToken))) throw new Oops(401, 'Wrong admin password.');
  }

  // --- routes ----------------------------------------------------------------------
  const routes = [
    ['GET', /^\/api\/houses$/, async () => (await listHouses(db)).map((h) => ({ ...h, streetView: !!street }))],
    ['GET', /^\/api\/houses\/(\d+)\/photo$/, async (req, [id]) => {
      await visible('house', id);
      const p = await db.prepare('SELECT type, bytes FROM photos WHERE house_id = ?').get(id);
      if (!p) throw new Oops(404, 'No photo for that house.');
      return new Picture(p);
    }],
    ['GET', /^\/api\/catalog$/, () => CATALOG],
    ['GET', /^\/api\/houses\/(\d+)$/, async (req, [id]) => {
      const house = await getHouse(db, id, req.visitor, req.ipHash);
      if (!house) throw new Oops(404, 'We can\'t find that house.');
      return { ...house, streetView: !!street };
    }],
    // Street View: first ask if there's a photo (free), then get it (counts toward Google's free amount).
    ['GET', /^\/api\/houses\/(\d+)\/street$/, async (req, [id]) => {
      await visible('house', id);
      await limit(req, 'street', 120, 10);
      const house = await place(id);
      const found = house.camera?.off ? null : await street?.find(house);
      if (!found) throw new Oops(404, 'No street photo for that house.');
      return { date: found.date, credit: found.credit };
    }],
    ['GET', /^\/api\/houses\/(\d+)\/street\.jpg$/, async (req, [id]) => {
      await visible('house', id);
      const house = await place(id);
      if (!street || house.camera?.off) throw new Oops(404, 'No street photo for that house.');
      await limit(req, 'street-photo', 60, 60);
      await limit(req, 'street-photo-all', STREET_VIEWS_A_DAY, 1440, 'everyone');
      return new Picture(await street.image(house));
    }],

    ['POST', /^\/api\/houses$/, async (req, _, b) => {
      await limit(req, 'post-house', 5, 60);
      await saveHouse(db, { ...checkHouse(b), source: 'community', status: 'pending' });
      return { ok: true };
    }],

    ['POST', /^\/api\/houses\/(\d+)\/comments$/, async (req, [id], b) => {
      await visible('house', id);
      const name = text(b.name, 'Name', 2, 40);
      const body = text(b.body, 'Comment', 2, 600);
      checkSpeech(`${name} ${body}`);
      await limit(req, 'comment', 6, 10);
      await db.prepare('INSERT INTO comments (house_id, name, body, created_at) VALUES (?,?,?,?)')
        .run(id, name, body, new Date().toISOString());
      return getHouse(db, id, req.visitor, req.ipHash);
    }],

    ['POST', /^\/api\/houses\/(\d+)\/spots$/, async (req, [id], b) => {
      await visible('house', id);
      if (!BY_KEY.has(b.key)) throw new Oops(400, 'Pick an improvement from the list.');
      await limit(req, 'spot', 40, 10);
      // Tied to the network, not the cookie, so clearing cookies can't fake a second witness.
      const undone = await db.prepare('DELETE FROM spots WHERE house_id = ? AND key = ? AND who = ?').run(id, b.key, req.ipHash);
      if (!undone.changes) await db.prepare('INSERT INTO spots VALUES (?,?,?)').run(id, b.key, req.ipHash);
      return getHouse(db, id, req.visitor, req.ipHash);
    }],

    // What this visitor would pay. One price each: posting again replaces it.
    ['POST', /^\/api\/houses\/(\d+)\/offers$/, async (req, [id], b) => {
      await visible('house', id);
      const { ask } = await db.prepare('SELECT ask_price AS ask FROM houses WHERE id = ?').get(id);
      // Joke prices would wreck the average, so stay between a tenth of the asking price and double it.
      const [low, high] = [Math.ceil(ask / 10), ask * 2];
      if (!Number.isInteger(b.price) || b.price < low || b.price > high) {
        throw new Oops(400, `Enter a price from $${low.toLocaleString('en-US')} to $${high.toLocaleString('en-US')}.`);
      }
      await limit(req, `offer-${id}`, 10, 1440); // stops one person from clearing cookies to vote all day
      await db.prepare('INSERT OR REPLACE INTO offers VALUES (?,?,?,?)').run(id, req.visitor, b.price, new Date().toISOString());
      return getHouse(db, id, req.visitor, req.ipHash);
    }],

    ['POST', /^\/api\/comments\/(\d+)\/like$/, async (req, [id]) => {
      await visible('comment', id);
      await limit(req, 'like', 60, 10);
      const undone = await db.prepare('DELETE FROM likes WHERE comment_id = ? AND who = ?').run(id, req.visitor);
      if (!undone.changes) await db.prepare('INSERT INTO likes VALUES (?,?)').run(id, req.visitor);
      return { liked: !undone.changes, likes: (await db.prepare('SELECT COUNT(*) AS n FROM likes WHERE comment_id = ?').get(id)).n };
    }],

    ['POST', /^\/api\/(house|comment)s\/(\d+)\/report$/, async (req, [kind, id]) => {
      await visible(kind, id);
      await limit(req, 'report', 10, 60);
      await db.prepare('INSERT OR IGNORE INTO reports VALUES (?,?,?)').run(kind, id, req.ipHash);
      const { n } = await db.prepare('SELECT COUNT(*) AS n FROM reports WHERE kind = ? AND target_id = ?').get(kind, id);
      // Comments hide themselves; houses wait for an admin. 'approved' comments stay up.
      if (kind === 'comment' && n >= REPORTS_TO_HIDE) {
        await db.prepare("UPDATE comments SET status = 'hidden' WHERE id = ? AND status = 'visible'").run(id);
      }
      return { ok: true };
    }],

    ['GET', /^\/api\/admin\/queue$/, async (req) => {
      await requireAdmin(req);
      const reports = (kind, t) => `(SELECT COUNT(*) FROM reports r WHERE r.kind = '${kind}' AND r.target_id = ${t}.id)`;
      const photo = db.prepare('SELECT type, bytes, credit FROM photos WHERE house_id = ?');
      return {
        houses: await Promise.all((await db.prepare(`SELECT id, address, city, state, zip, purchase_price AS purchasePrice, purchase_date AS purchaseDate,
          ask_price AS askPrice, listed_date AS listedDate, link, status, ${reports('house', 'h')} AS reports
          FROM houses h WHERE status = 'pending' OR (status = 'visible' AND reports > 0) ORDER BY reports DESC, id`).all())
          .map(async (h) => { const p = await photo.get(h.id); return p ? { ...h, photoCredit: p.credit, photo: `data:${p.type};base64,${Buffer.from(p.bytes).toString('base64')}` } : h; })),
        comments: await db.prepare(`SELECT id, house_id AS houseId, name, body, status, ${reports('comment', 'c')} AS reports
          FROM comments c WHERE reports > 0 ORDER BY reports DESC, id`).all(),
      };
    }],

    ['POST', /^\/api\/admin\/houses\/(\d+)\/photo$/, async (req, [id], b) => {
      await requireAdmin(req);
      if (!await db.prepare('SELECT id FROM houses WHERE id = ?').get(id)) throw new Oops(404, 'No house with that number.');
      const photo = checkPhoto(b);
      if (!photo) throw new Oops(400, 'Choose a photo.');
      await savePhoto(db, id, photo);
      return { ok: true };
    }],

    // Aim the Street View camera. Leave heading out to face the house. Send { reset: true } to undo,
    // or { off: true } to show the drawing instead.
    ['POST', /^\/api\/admin\/houses\/(\d+)\/camera$/, async (req, [id], b) => {
      await requireAdmin(req);
      const house = await place(id);
      if (!house) throw new Oops(404, 'No house with that number.');
      if (!street) throw new Oops(400, 'Street View is switched off. Set STREETVIEW_KEY to turn it on.');
      if (b.reset) {
        await db.prepare("DELETE FROM meta WHERE key = 'camera:' || ?").run(String(Number(id)));
        return { ok: true };
      }
      if (b.off) {
        await db.prepare("INSERT OR REPLACE INTO meta VALUES ('camera:' || ?, ?)").run(String(Number(id)), '{"off":true}');
        return { ok: true };
      }
      const camera = checkCamera(b);
      const found = await street.find({ ...house, camera });
      if (!found) throw new Oops(400, 'Google has no street photo within 150 meters of the house from there.');
      if (camera.heading == null) {
        if (house.lat == null || !found.spot) throw new Oops(400, 'Add a direction for this house.');
        camera.heading = bearing(found.spot, house);
      }
      await db.prepare("INSERT OR REPLACE INTO meta VALUES ('camera:' || ?, ?)").run(String(Number(id)), JSON.stringify(camera));
      return { ok: true, camera, spot: found.spot, date: found.date };
    }],

    ['POST', /^\/api\/admin\/(house|comment)s\/(\d+)$/, async (req, [kind, id], b) => {
      await requireAdmin(req);
      const status = { keep: kind === 'house' ? 'visible' : 'approved', hide: 'hidden' }[b.action];
      if (!status) throw new Oops(400, 'Action must be keep or hide.');
      await db.prepare(`UPDATE ${kind}s SET status = ? WHERE id = ?`).run(status, id);
      await db.prepare('DELETE FROM reports WHERE kind = ? AND target_id = ?').run(kind, id);
      return { ok: true };
    }],
  ];

  /** @param {Request} request  @param {string} ip  the visitor's network address */
  return async function handle(request, ip) {
    const headers = new Headers({ ...HEADERS, 'Cache-Control': 'no-store' });
    try {
      if (!key) {
        await db.prepare(OFFERS).run();
        key = await salt(db);
      }
      const hash = (v) => createHmac('sha256', key).update(v).digest('hex').slice(0, 32);
      const { pathname } = new URL(request.url);
      const known = /(?:^|;\s*)visitor=([0-9a-f-]{36})(?:;|$)/.exec(request.headers.get('cookie') ?? '')?.[1];
      const visitor = known ?? randomUUID();
      if (!known) headers.set('Set-Cookie', `visitor=${visitor}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secureCookies ? '; Secure' : ''}`);
      const req = { headers: request.headers, ipHash: hash(network(ip)), visitor: hash(visitor) };

      const route = routes.find(([m, re]) => m === request.method && re.test(pathname));
      if (!route) throw new Oops(404, 'Nothing at that address.');
      const body = request.method === 'POST' ? await readJson(request, /houses$|\/photo$/.test(pathname) ? 2_100_000 : 16_384) : null;
      const out = await route[2](req, pathname.match(route[1]).slice(1), body);
      if (out instanceof Picture) {
        headers.delete('Set-Cookie');
        headers.set('Content-Type', out.type);
        headers.set('Cache-Control', out.cache);
        return new Response(out.bytes, { headers });
      }
      return Response.json(out, { headers });
    } catch (e) {
      if (!(e instanceof Oops)) console.error(e);
      return Response.json({ error: e instanceof Oops ? e.message : 'Something broke on our end. Try again in a minute.' },
        { status: e instanceof Oops ? e.status : 500, headers });
    }
  };
}

// --- helpers -------------------------------------------------------------------------
/** One home connection owns a whole block of IPv6 addresses, so only the first half counts. */
function network(ip) {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.split('::');
  const left = head.split(':');
  const right = tail ? tail.split(':') : [];
  const all = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return all.slice(0, 4).join(':');
}

async function readJson(request, max) {
  // Browsers can't send this content type across sites without asking first, which blocks forged posts.
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) throw new Oops(415, 'Send JSON.');
  const parts = [];
  let size = 0;
  for await (const part of request.body ?? []) {
    if ((size += part.length) > max) throw new Oops(413, 'That\'s too long.');
    parts.push(part);
  }
  let b;
  try { b = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new Oops(400, 'That wasn\'t valid JSON.'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Oops(400, 'Send a JSON object.');
  return b;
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

class Picture { constructor({ type, bytes, cache = 'public, max-age=300' }) { this.type = type; this.cache = cache; this.bytes = new Uint8Array(bytes); } }

/** The browser shrinks photos and re-saves them as JPEG, which also drops location data. */
function checkPhoto(b) {
  if (!b.photo) return null;
  if (typeof b.photo !== 'string' || !b.photo.startsWith('data:image/jpeg;base64,')) throw new Oops(400, 'That photo didn\'t come through. Try another file.');
  const bytes = Buffer.from(b.photo.slice(23), 'base64');
  if (bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Oops(400, 'That file isn\'t a photo we can read.');
  if (bytes.length > 1_500_000) throw new Oops(400, 'That photo is too big. Try a smaller one.');
  return { type: 'image/jpeg', bytes, credit: text(b.credit, 'Photo credit', 2, 80) };
}

function checkCamera(b) {
  const n = (v, label, min, max, fallback) => {
    if (v == null && fallback !== undefined) return fallback;
    if (typeof v !== 'number' || !(v >= min && v <= max)) throw new Oops(400, `${label} should be a number from ${min} to ${max}.`);
    return v;
  };
  return { lat: n(b.lat, 'Latitude', -90, 90), lng: n(b.lng, 'Longitude', -180, 180),
    heading: n(b.heading, 'Direction', 0, 360, null), pitch: n(b.pitch, 'Tilt', -90, 90, 0), fov: n(b.fov, 'Zoom', 10, 120, 90) };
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
