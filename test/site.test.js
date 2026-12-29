import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { once } from 'node:events';
import { verdict, receipt, startOf } from '../public/js/math.js';
import { client, toHouse, rank } from '../server/rentcast.js';
import { saveHouse, listHouses } from '../server/db.js';
import { openDb } from '../server/open.js';
import { HEADERS, STREET_VIEWS_A_DAY, createApi } from '../server/app.js';
import { createApp } from '../server/node-server.js';
import { seed } from '../server/seed.js';
import { bearing } from '../server/streetview.js';
import { readStreetLink } from '../public/js/camera.js';

const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} is not close to ${b}`);

test('reality is 4% a year, compounded', () => {
  const v = verdict({ purchasePrice: 200000, purchaseDate: '2020-01-01', askPrice: 400000, listedDate: '2021-01-01' }, '2030-01-01');
  near(v.reality, 200000 * 1.04 ** 10, 60);
  assert.ok(v.low < v.reality && v.reality < v.high);
  assert.equal(v.monthsHeld, 12);
  assert.equal(v.quickFlip, true);
  assert.equal(v.catchUpYear, 2037); // doubling at 4% takes 17.7 years
});

test('receipt splits the whole gap and nothing more', () => {
  const r = receipt([{ cost: 1000 }, { cost: 3000 }], 80000);
  assert.deepEqual(r.items.map((i) => i.pricedAt), [20000, 60000]);
  assert.equal(r.unexplained, 76000);
  assert.equal(receipt([{ cost: 1000 }], -500).items[0].pricedAt, 0);
  assert.equal(receipt([], 500).cost, 0);
});

const listing = { id: 'x1', formattedAddress: '1 Test St, Phoenix, AZ 85004', addressLine1: '1 Test St', city: 'Phoenix', state: 'AZ',
  zipCode: '85004', latitude: 33, longitude: -112, price: 390000, listedDate: '2026-06-01T00:00:00.000Z', listingAgent: { name: 'SECRET AGENT' } };
const record = { lastSaleDate: '2025-10-01T00:00:00.000Z', lastSalePrice: 210000, owner: { names: ['SECRET OWNER'] },
  history: { '2010-01-01': { event: 'Sale', date: '2010-01-01T00:00:00.000Z', price: 99000 }, '2025-11-01': { event: 'Sale', date: '2025-11-01T00:00:00.000Z', price: 10 } },
  taxAssessments: { 2024: { year: 2024, value: 150000 } } };

test('RentCast data: finds the real purchase, skips $10 deeds, drops people\'s names', () => {
  const { house } = toHouse(listing, record);
  assert.equal(house.purchasePrice, 210000);
  assert.equal(house.purchaseDate, '2025-10-01');
  assert.ok(house.prices.some((p) => p.kind === 'assessed' && p.price === 150000));
  assert.ok(!JSON.stringify(house).includes('SECRET'));
});

test('RentCast data: explains why a house is skipped', () => {
  assert.match(toHouse(listing, {}).skip, /no recorded sale/);
  assert.match(toHouse(listing, null).skip, /no public record/);
  assert.match(toHouse(listing, { lastSaleDate: '2026-07-01', lastSalePrice: 380000 }).skip, /already sold/);
});

test('RentCast data: --since falls back to a list price, then the assessed value', () => {
  const idaho = { taxAssessments: { 2022: { year: 2022, value: 410000 } } };
  const taxed = toHouse(listing, idaho, { since: '2022' }).house;
  assert.deepEqual([taxed.basis, taxed.purchasePrice, taxed.purchaseDate], ['assessed', 410000, '2022-01-01']);
  const again = { ...listing, history: { '2022-05-01': { event: 'Sale Listing', listedDate: '2022-05-01T00:00:00Z', price: 450000 } } };
  const listed = toHouse(again, idaho, { since: '2022' }).house;
  assert.deepEqual([listed.basis, listed.purchasePrice], ['list', 450000]);
  assert.match(toHouse(listing, {}, { since: '2022' }).skip, /from 2022 on/);
});

test('RentCast data: --since uses the earliest assessment after that year when it has to', () => {
  const later = { taxAssessments: { 2024: { value: 460000 }, 2023: { value: 440000 }, 2021: { value: 300000 } } };
  const { house } = toHouse(listing, later, { since: '2022' });
  assert.deepEqual([house.purchasePrice, house.purchaseDate], [440000, '2023-01-01']);
});

test('RentCast data: a private sale starts from the list price just before it', () => {
  const l = { ...listing, history: { '2026-01-05': { price: 150000 } } };
  const { house } = toHouse(l, { lastSaleDate: '2026-02-10T00:00:00Z', lastSalePrice: null, taxAssessments: { 2023: { value: 300000 } } }, { since: '2022' });
  assert.deepEqual([house.basis, house.purchasePrice, house.soldDate], ['list', 150000, '2026-02-10']);
});

test('ranking puts relisted-for-more first and drops new builds and repeats', () => {
  const l = (id, price, before, extra) => ({ id, city: 'Boise', price, yearBuilt: 1980, listedDate: '2026-06-01',
    history: before ? { '2026-01-01': { price: before } } : {}, ...extra });
  const out = rank([l('plain', 1), l('small', 110, 100), l('big', 200, 100), l('big', 200, 100), l('new', 5, 1, { yearBuilt: 2026 })]);
  assert.deepEqual(out.map((x) => x.id), ['big', 'small', 'plain']);
});

test('RentCast client sends the key as a header and stops at its call limit', async () => {
  let seen;
  const api = client('k', { maxCalls: 1, fetchFn: async (url, o) => { seen = { url, o }; return Response.json([listing]); } });
  assert.equal((await api.listings({ city: 'Phoenix', state: 'AZ' })).length, 1);
  assert.equal(seen.o.headers['X-Api-Key'], 'k');
  assert.ok(!seen.url.includes('k='));
  await assert.rejects(api.record('x'), /limit/);
});

test('importing the same house twice updates the price instead of duplicating it', async () => {
  const db = openDb(':memory:');
  await saveHouse(db, toHouse(listing, record).house);
  await saveHouse(db, toHouse({ ...listing, price: 360000 }, record).house);
  assert.deepEqual((await listHouses(db)).map((h) => h.askPrice), [360000]);
});

test('the site', async (t) => {
  const db = openDb(':memory:');
  await seed(db);
  const server = createApp(db, { adminToken: 'letmein', trustProxy: true }).listen(0);
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;
  const call = async (path, body, { ip = '1.1.1.1', ...headers } = {}) => {
    const r = await fetch(base + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'x-forwarded-for': ip, ...(body && { 'Content-Type': 'application/json' }), ...headers } });
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  const admin = { Authorization: 'Bearer letmein' };

  await t.test('lists the houses', async () => assert.equal((await call('/api/houses')).data.length, 9));

  await t.test('takes comments but not contact details, links or empty ones', async () => {
    assert.equal((await call('/api/houses/1/comments', { name: 'Bob', body: '<img src=x> $389,000? In 2026?' })).status, 200);
    for (const body of ['call 602-555-0100', 'a@b.co', 'see www.example.com', '']) {
      assert.equal((await call('/api/houses/1/comments', { name: 'Bob', body })).status, 400, body);
    }
  });

  await t.test('slows down spam', async () => {
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await call('/api/houses/2/comments', { name: 'Spam', body: 'again' }, { ip: '9.9.9.9' })).status);
    assert.equal(codes.at(-1), 429);
  });

  await t.test('a tag counts after two different people', async () => {
    const tag = (ip) => call('/api/houses/6/spots', { key: 'barn-door' }, { ip });
    const find = (r) => r.data.improvements.find((i) => i.key === 'barn-door');
    assert.equal(find(await tag('2.2.2.2')).counts, false);
    assert.equal(find(await tag('3.3.3.3')).counts, true);
  });

  await t.test('people post what they would pay, one price each, and the average follows', async () => {
    const ask = (await call('/api/houses/2')).data.askPrice;
    const me = { Cookie: 'visitor=11111111-1111-4111-8111-111111111111' };
    const you = { Cookie: 'visitor=22222222-2222-4222-8222-222222222222' };
    const pay = (price, who) => call('/api/houses/2/offers', { price }, { ip: '6.6.6.6', ...who });
    for (const bad of [1, ask * 3, 'lots', 200000.5, null]) assert.equal((await pay(bad, me)).status, 400);
    await pay(ask, me);
    await pay(ask - 50000, me); // changes my price, doesn't add another
    const { data } = await pay(ask - 100000, you);
    assert.deepEqual([data.offerCount, data.offerAverage, data.myOffer], [2, ask - 75000, ask - 100000]);
    assert.deepEqual(data.offers, [ask - 100000, ask - 50000]);
    assert.equal((await call('/api/houses')).data.find((x) => x.id === 2).offerAverage, ask - 75000);
    for (let i = 0; i < 10; i++) await pay(ask, me);
    assert.equal((await pay(ask, me)).status, 429);
  });

  await t.test('three reports hide a comment, and an admin can bring it back', async () => {
    const id = (await call('/api/houses/3/comments', { name: 'Ann', body: 'Too much.' }, { ip: '4.4.4.9' })).data.thread[0].id;
    for (const ip of ['4.4.4.1', '4.4.4.1', '4.4.4.2']) await call(`/api/comments/${id}/report`, {}, { ip });
    assert.equal((await call('/api/houses/3')).data.thread.length, 1);
    await call(`/api/comments/${id}/report`, {}, { ip: '4.4.4.3' });
    assert.equal((await call('/api/houses/3')).data.thread.length, 0);
    await call(`/api/admin/comments/${id}`, { action: 'keep' }, admin);
    assert.equal((await call('/api/houses/3')).data.thread.length, 1);
  });

  await t.test('posted houses wait for an admin', async () => {
    const h = { address: '5 New Street', city: 'Mesa', state: 'az', zip: '85201', purchasePrice: '200000', purchaseDate: '2024-01-01',
      askPrice: '350000', listedDate: '2024-09-01', link: 'https://example.com/x', improvements: ['quartz', 'nonsense'],
      photo: `data:image/jpeg;base64,${Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(200)]).toString('base64')}`, credit: 'Me' };
    assert.equal((await call('/api/houses', { ...h, photo: `data:image/jpeg;base64,${btoa('<script>'.repeat(40))}` })).status, 400);
    assert.equal((await call('/api/houses', { ...h, link: 'javascript:alert(1)' })).status, 400);
    assert.equal((await call('/api/houses', { ...h, listedDate: '2023-01-01' })).status, 400);
    assert.equal((await call('/api/houses', h)).status, 200);
    assert.equal((await call('/api/houses')).data.length, 9);
    const { houses } = (await call('/api/admin/queue', null, admin)).data;
    assert.equal((await call(`/api/houses/${houses[0].id}`)).status, 404);
    assert.equal((await call(`/api/houses/${houses[0].id}/photo`)).status, 404);
    await call(`/api/admin/houses/${houses[0].id}`, { action: 'keep' }, admin);
    assert.equal((await call('/api/houses')).data.length, 10);
    assert.equal((await fetch(`${base}/api/houses/${houses[0].id}/photo`)).headers.get('content-type'), 'image/jpeg');
    assert.ok(!JSON.stringify((await call(`/api/houses/${houses[0].id}`)).data).includes('example.com'));
  });

  await t.test('admin needs the password', async () => {
    assert.equal((await call('/api/admin/queue')).status, 401);
    assert.equal((await call('/api/admin/houses/1', { action: 'hide' }, { Authorization: 'Bearer nope' })).status, 401);
  });

  await t.test('server files and secrets can\'t be fetched', async () => {
    for (const p of ['/.env', '/..%2f.env', '/..%2fserver%2fdb.js', '/server/db.js', '/data/realty.db']) {
      const r = await fetch(base + p);
      const body = await r.text();
      assert.ok(r.status === 404 || body.startsWith('<!doctype html>'), p);
    }
  });
});

test('Street View: shows photos, hides the key, and stops at the daily limit', async () => {
  const db = openDb(':memory:');
  await seed(db);
  db.exec('UPDATE houses SET lat = 43.6, lng = -116.2');
  let meta = { status: 'OK', date: '2024-05', copyright: '© Google', location: { lat: 43.6001, lng: -116.2 } };
  let photos = 0;
  const fetchFn = async (url) => {
    if (url.includes('/metadata')) return Response.json(meta);
    photos++;
    return new Response(new Uint8Array([255, 216, 255]), { headers: { 'content-type': 'image/jpeg' } });
  };
  const api = createApi(db, { streetViewKey: 'SECRETKEY', fetchFn });
  const get = (p, ip = '1.1.1.1') => api(new Request(`http://x/api/houses/1${p}`), ip);
  assert.equal((await (await get('')).json()).streetView, true);
  assert.equal((await (await api(new Request('http://x/api/houses'), '1.1.1.1')).json())[0].streetView, true);
  assert.deepEqual(await (await get('/street')).json(), { date: '2024-05', credit: '© Google' });
  const img = await get('/street.jpg');
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.match(img.headers.get('cache-control'), /no-store/);

  for (const bad of [{ status: 'ZERO_RESULTS' }, { ...meta, location: { lat: 43.7, lng: -116.2 } }]) {
    meta = bad;
    assert.equal((await get('/street')).status, 404);
  }
  meta = { status: 'REQUEST_DENIED', error_message: 'SECRETKEY' };
  const log = console.error; console.error = () => {};
  const denied = await get('/street');
  console.error = log;
  assert.equal(denied.status, 500);
  assert.ok(!(await denied.text()).includes('SECRETKEY'));

  for (let i = 0; i < STREET_VIEWS_A_DAY + 20; i++) await get('/street.jpg', `2.2.${i >> 4}.${i}`);
  assert.equal(photos, STREET_VIEWS_A_DAY);
  const off = createApi(db);
  assert.equal((await off(new Request('http://x/api/houses/1/street'), '1.1.1.1')).status, 404);
  assert.ok(STREET_VIEWS_A_DAY * 31 < 10_000);
});

test('Street View: an admin can aim the camera and undo it', async () => {
  assert.deepEqual([[1, 0], [0, 1], [-1, 0], [0, -1]].map(([lat, lng]) => bearing({ lat: 0, lng: 0 }, { lat, lng })), [0, 90, 180, 270]);
  assert.deepEqual(readStreetLink('https://www.google.com/maps/@43.6001,-116.2,3a,75y,210.5h,95t/data=!3m7'), { lat: 43.6001, lng: -116.2, heading: 210.5, pitch: 5, fov: 75 });
  assert.equal(readStreetLink('https://maps.app.goo.gl/abc'), null);
  assert.equal(readStreetLink('https://www.google.com/maps/@43.6,-116.2,15z'), null);

  const db = openDb(':memory:');
  await seed(db);
  db.exec('UPDATE houses SET lat = 43.6, lng = -116.2');
  let last;
  const fetchFn = async (url) => {
    last = new URL(url).searchParams;
    return url.includes('/metadata') ? Response.json({ status: 'OK', location: { lat: 43.5995, lng: -116.2 } })
      : new Response(new Uint8Array([255, 216, 255]), { headers: { 'content-type': 'image/jpeg' } });
  };
  const api = createApi(db, { streetViewKey: 'k', adminToken: 'pw', fetchFn });
  const aim = (b, pw = 'pw') => api(new Request('http://x/api/admin/houses/1/camera', { method: 'POST', body: JSON.stringify(b),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${pw}` } }), '1.1.1.1');
  const photo = () => api(new Request('http://x/api/houses/1/street.jpg'), '1.1.1.1');

  assert.equal((await aim({ lat: 43.5995, lng: -116.2 }, 'nope')).status, 401);
  assert.equal((await aim({ lat: 'x', lng: -116.2 })).status, 400);
  assert.equal((await aim({ lat: 43.5995, lng: -116.2, fov: 500 })).status, 400);
  await photo();
  assert.match(last.get('location'), /Sample Street/);
  assert.equal(last.get('heading'), null);
  assert.equal((await (await aim({ lat: 43.5995, lng: -116.2, fov: 40 })).json()).camera.heading, 0); // house is due north
  await photo();
  assert.deepEqual(['location', 'heading', 'fov'].map((k) => last.get(k)), ['43.5995,-116.2', '0', '40']);
  assert.equal((await aim({ off: true })).status, 200);
  assert.equal((await photo()).status, 404);
  assert.equal((await api(new Request('http://x/api/houses/1/street'), '1.1.1.1')).status, 404);
  await aim({ reset: true });
  await photo();
  assert.match(last.get('location'), /Sample Street/);
});

test('the server adds the offers table to a database that was set up before it existed', async () => {
  const db = openDb(':memory:');
  await seed(db);
  db.exec('DROP TABLE offers');
  assert.equal((await createApi(db)(new Request('http://x/api/houses/1'), '1.1.1.1')).status, 200);
});

test('nothing in the browser code mentions a secret', () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(`${d}/${f}`).isDirectory() ? walk(`${d}/${f}`) : [`${d}/${f}`]));
  for (const f of walk('public').filter((x) => /\.(js|html|css)$/.test(x))) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /RENTCAST|X-Api-Key|ADMIN_TOKEN|STREETVIEW_KEY|process\.env/, f);
  }
});

test('Cloudflare serves pages with the same security headers', () => {
  const file = readFileSync('public/_headers', 'utf8');
  for (const [k, v] of Object.entries(HEADERS)) assert.ok(file.includes(`  ${k}: ${v}\n`), k);
});

test('Reality starts before Covid: a real assessment first, then a labeled estimate, then the last price', () => {
  const house = { state: 'ID', lat: 43.6, lng: -116.3, yearBuilt: 1945, basis: 'list', purchasePrice: 500000, purchaseDate: '2025-05-01',
    askPrice: 899900, listedDate: '2026-04-24', taxFirst: { date: '2024-01-01', price: 413000 } };
  const est = startOf(house);
  assert.deepEqual([est.kind, est.price, est.date], ['estimate', 271000, '2020-01-01']);
  assert.equal(Math.round(verdict(house, '2026-12-29').rise), 232);
  assert.deepEqual(startOf({ ...house, tax2020: { date: '2020-01-01', price: 300000 } }), { kind: 'assessed', covid: true, date: '2020-01-01', price: 300000 });
  for (const other of [{ yearBuilt: 2020 }, { yearBuilt: null }, { state: 'AZ' }, { lat: null }, { taxFirst: null }]) {
    assert.deepEqual([startOf({ ...house, ...other }).kind, startOf({ ...house, ...other }).price], ['list', 500000]);
  }
  // A flip is judged from the last price, so a house listed again for the same money isn't one.
  assert.equal(verdict({ ...house, soldDate: '2025-05-14', purchasePrice: 899900 }, '2026-12-29').quickFlip, false);
});
