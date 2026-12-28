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
    if (res.status === 401 || res.status === 403) throw new Error('RentCast refused the API key. Check RENTCAST_API_KEY in .env.');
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
 * Owner names and agent contacts are in RentCast's data. They are deliberately never copied.
 */
export function toHouse(listing, record) {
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
  if (!past.length) return { skip: 'no recorded sale price (some states, like Texas, keep these private)' };

  const [purchaseDate, purchasePrice] = past.at(-1);
  const asks = new Map();
  for (const [key, e] of Object.entries(listing.history ?? {})) {
    const d = day(e?.listedDate ?? key);
    if (e?.price && d > purchaseDate) asks.set(d, e.price);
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
      purchasePrice, purchaseDate, askPrice, listedDate,
      prices: [
        ...past.map(([date, price]) => ({ kind: 'sale', date, price })),
        ...[...asks].map(([date, price]) => ({ kind: 'ask', date, price })),
        ...Object.entries(record.taxAssessments ?? {}).filter(([, a]) => a?.value)
          .map(([year, a]) => ({ kind: 'assessed', date: `${a.year ?? year}-01-01`, price: a.value })),
      ],
    },
  };
}
