// Talks to RentCast (https://www.rentcast.io/api): active listings, recorded sales, tax assessments.
// Runs on the server only. The key travels in a request header and is never logged or stored.
const BASE = 'https://api.rentcast.io/v1';
const NOMINAL_SALE = 10_000; // deeds "sold" for $10 are family transfers, not purchases

export function client(key, { fetchFn = fetch, maxCalls = 20 } = {}) {
  let calls = 0;
  const get = async (path, params) => {
    if (calls >= maxCalls) throw new Error(`Stopped: reached the limit of ${maxCalls} API calls for this run.`);
    calls++;
    const res = await fetchFn(`${BASE}${path}?${new URLSearchParams(params)}`, {
      headers: { 'X-Api-Key': key, Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 404) return []; // RentCast's "no results"
    if (res.status === 401 || res.status === 403) {
      const { error } = await res.json().catch(() => ({}));
      throw new Error(error === 'billing/subscription-inactive'
        ? 'The RentCast key works, but the account has no active plan. Choose one at https://app.rentcast.io/app/api.'
        : 'RentCast refused the API key. Check RENTCAST_API_KEY in .env.');
    }
    if (res.status === 429) throw new Error('RentCast says the request limit is used up. Try again later.');
    if (!res.ok) throw new Error(`RentCast answered with an error (${res.status}).`);
    const body = await res.json();
    return Array.isArray(body) ? body : [body];
  };
  return {
    listings: (params) => get('/listings/sale', { status: 'Active', ...params }),
    record: async (address) => (await get('/properties', { address }))[0] ?? null,
    get calls() { return calls; },
  };
}

const day = (d) => (d ? String(d).slice(0, 10) : null);

/**
 * Turn one listing + one property record into a house, or say why we can't.
 * `since` (a year) allows starting prices from that year on, best first: the last public sale price, the list
 * price just before a private sale, a list price from that year, the earliest assessed value. That's how houses in private-sale states like Idaho get a starting price.
 * Owner names and agent contacts are in RentCast's data. They are deliberately never copied.
 */
export function toHouse(listing, record, { since } = {}) {
  const askPrice = listing?.price;
  const listedDate = day(listing?.listedDate);
  if (!askPrice || !listedDate) return { skip: 'no asking price or listing date' };
  if (!record) return { skip: 'no public record found' };

  const sales = new Map();
  for (const [key, e] of Object.entries(record.history ?? {})) {
    if (e?.event === 'Sale' && e.price >= NOMINAL_SALE) sales.set(day(e.date ?? key), e.price);
  }
  if (record.lastSalePrice >= NOMINAL_SALE && record.lastSaleDate) {
    sales.set(day(record.lastSaleDate), record.lastSalePrice);
  }
  const past = [...sales].filter(([d]) => d < listedDate).sort(([a], [b]) => a.localeCompare(b));
  if ([...sales.keys()].some((d) => d >= listedDate)) return { skip: 'already sold since it was listed' };
  let basis = 'sale';
  let start = past.at(-1);
  let soldDate = null;
  if (since) {
    const from = `${since}-01-01`;
    const lists = Object.entries(listing.history ?? {}).map(([k, e]) => [day(e?.listedDate ?? k), e?.price])
      .filter(([d, p]) => p && d < listedDate).sort(([a], [b]) => a.localeCompare(b));
    // The house changed hands but the price is private: use what it was listed for just before.
    const sold = [record.lastSaleDate, ...Object.values(record.history ?? {}).filter((e) => e?.event === 'Sale').map((e) => e.date)]
      .map(day).filter((d) => d && d >= from && d < listedDate).sort().at(-1);
    const beforeSale = sold && lists.filter(([d]) => d >= from && d <= sold && Date.parse(sold) - Date.parse(d) < 548 * 864e5).at(-1);
    const thatYear = lists.find(([d]) => d.startsWith(since));
    const tax = Object.entries(record.taxAssessments ?? {}).map(([y, t]) => ({ ...t, year: String(t?.year ?? y) }))
      .filter((t) => t.value && t.improvements !== 0 && t.year >= String(since) && `${t.year}-01-01` < listedDate)
      .sort((a, b) => a.year - b.year)[0];

    start = past.filter(([d]) => d >= from).at(-1);
    // A newer private sale outranks an older public one.
    if (start && sold > start[0] && beforeSale) start = null;
    if (!start && beforeSale) { start = beforeSale; basis = 'list'; soldDate = sold; }
    if (!start && thatYear) { start = thatYear; basis = 'list'; }
    if (!start && tax) { start = [`${tax.year}-01-01`, tax.value]; basis = 'assessed'; }
    if (!start) return { skip: `no sale, list price or assessed value from ${since} on` };
  }
  if (!start) return { skip: 'no recorded sale price (some states, like Texas, keep these private)' };

  const [purchaseDate, purchasePrice] = start;
  const asks = new Map();
  for (const [key, e] of Object.entries(listing.history ?? {})) {
    const d = day(e?.listedDate ?? key);
    if (e?.price && d >= purchaseDate) asks.set(d, e.price);
  }
  asks.set(listedDate, asks.get(listedDate) ?? askPrice);

  return {
    house: {
      source: 'rentcast', sourceId: listing.id ?? listing.formattedAddress,
      address: listing.addressLine1 ?? listing.formattedAddress,
      city: listing.city, state: listing.state, zip: listing.zipCode ?? '',
      lat: listing.latitude, lng: listing.longitude,
      beds: listing.bedrooms ?? record.bedrooms, baths: listing.bathrooms ?? record.bathrooms,
      sqft: listing.squareFootage ?? record.squareFootage, yearBuilt: listing.yearBuilt ?? record.yearBuilt,
      mls: listing.mlsName ?? null,
      lot: listing.lotSize ?? record.lotSize, soldDate, basis, purchasePrice, purchaseDate, askPrice, listedDate,
      prices: [
        ...past.map(([date, price]) => ({ kind: 'sale', date, price })),
        ...[...asks].map(([date, price]) => ({ kind: 'ask', date, price })),
        ...Object.entries(record.taxAssessments ?? {}).filter(([, a]) => a?.value)
          .map(([year, a]) => ({ kind: 'assessed', date: `${a.year ?? year}-01-01`, price: a.value })),
      ],
    },
  };
}

const lastAsk = (l) => Object.entries(l.history ?? {})
  .filter(([d, e]) => e?.price && d < day(l.listedDate)).sort(([a], [b]) => a.localeCompare(b)).at(-1)?.[1].price;

/** Best candidates first: relisted for more, biggest jump on top. Then the rest, taking turns by city. */
export function rank(listings) {
  const seen = new Set();
  const used = listings.filter((l) => l.price && l.listedDate && l.listingType !== 'New Construction'
    && l.yearBuilt && l.yearBuilt < new Date().getUTCFullYear() - 4 && !seen.has(l.id) && seen.add(l.id));
  const jump = (l) => { const before = lastAsk(l); return before ? l.price / before : 0; };
  const raised = used.filter((l) => jump(l) > 1).sort((a, b) => jump(b) - jump(a));
  const byCity = new Map();
  for (const l of used) if (jump(l) <= 1) byCity.set(l.city, [...(byCity.get(l.city) ?? []), l]);
  const rest = [];
  for (let i = 0; rest.length < used.length - raised.length; i++) {
    for (const group of byCity.values()) if (group[i]) rest.push(group[i]);
  }
  return [...raised, ...rest];
}
