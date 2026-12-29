// All the math. Imported by both the server and the browser.
// A house's starting number (purchasePrice, purchaseDate) is usually its last sale. Where sales are
// private, as in Idaho, `basis` says it is a past list price ('list') or assessed value ('assessed').

export const RATE = 0.04;       // "Reality"
export const RATE_LOW = 0.03;   // the ordinary range
export const RATE_HIGH = 0.05;
export const QUICK_FLIP_MONTHS = 24;

// House prices in the Boise metro (Ada, Canyon, Gem, Boise and Owyhee counties), first quarter of each year.
// Source: FHFA All-Transactions House Price Index, https://fred.stlouisfed.org/series/ATNHPIUS14260Q
// Add a line each spring, and update `latest`.
export const BOISE = {
  2019: 277.06, 2020: 307.72, 2021: 366.20, 2022: 462.91, 2023: 451.00, 2024: 469.56, 2025: 495.67, 2026: 508.63,
  latest: { value: 518.29, when: '2026-07-01' },
};
const inBoise = ({ state, lat, lng }) => state === 'ID' && lat > 43.2 && lat < 44 && lng > -117 && lng < -115.9;

const YEAR_MS = 365.2425 * 864e5;

export const yearsBetween = (from, to) =>
  Math.max(0, (new Date(to) - new Date(from)) / YEAR_MS);

export const grow = (price, years, rate = RATE) => price * (1 + rate) ** years;

/**
 * The number Reality grows from. Best first:
 *   1. a real tax assessment from 2020 or 2019 (`tax2020`)
 *   2. an estimate for early 2020: the earliest later assessment (`taxFirst`), moved back with the Boise price index
 *   3. the last sale, list price or assessment (outside the Boise area, or built in 2020 or later)
 */
export function startOf(house) {
  const { tax2020, taxFirst, yearBuilt, purchasePrice, purchaseDate, basis = 'sale' } = house;
  if (tax2020) return { ...tax2020, kind: 'assessed', covid: true };
  const index = BOISE[taxFirst?.date.slice(0, 4)];
  if (index && inBoise(house) && yearBuilt && yearBuilt < 2020) {
    return { price: Math.round((taxFirst.price * BOISE[2020]) / index / 1000) * 1000, date: '2020-01-01', kind: 'estimate', covid: true, from: taxFirst };
  }
  return { price: purchasePrice, date: purchaseDate, kind: basis, covid: false };
}

/**
 * Compare an asking price with ordinary growth from the starting number.
 * @param {{purchasePrice:number, purchaseDate:string, askPrice:number, listedDate:string}} house
 * @param {string|Date} today
 */
export function verdict(house, today = new Date()) {
  const { purchasePrice, purchaseDate, askPrice, listedDate, basis = 'sale', priorAsk, soldDate } = house;
  const start = startOf(house);
  const years = yearsBetween(start.date, today);
  const reality = grow(start.price, years);
  const gap = askPrice - reality;
  const overPct = (gap / reality) * 100;

  // How long 4% a year would need, from the starting number, to reach the asking price.
  const yearsNeeded = Math.max(0, Math.log(askPrice / start.price) / Math.log(1 + RATE));
  const catchUpYear = new Date(new Date(start.date).getTime() + yearsNeeded * YEAR_MS).getUTCFullYear();

  const bought = basis === 'sale' ? purchaseDate : soldDate;
  const monthsHeld = Math.max(0, Math.round(yearsBetween(bought ?? purchaseDate, listedDate) * 12));

  return {
    start, rise: (askPrice / start.price - 1) * 100,
    market: start.covid && inBoise(house) ? (BOISE.latest.value / BOISE[start.date.slice(0, 4)] - 1) * 100 : null,
    years, reality, gap, overPct, catchUpYear, monthsHeld,
    low: grow(start.price, years, RATE_LOW),
    high: grow(start.price, years, RATE_HIGH),
    // Judged from the last price, not from 2020: asking more than 4% a year since then, and either resold fast or relisted within two years for at least 15% more.
    quickFlip: askPrice > grow(purchasePrice, yearsBetween(purchaseDate, today)) && Boolean((bought && monthsHeld < QUICK_FLIP_MONTHS)
      || (priorAsk > 0 && askPrice >= priorAsk * 1.15)),
  };
}

/**
 * Split the gap over the improvements in proportion to what each one likely cost.
 * Nobody publishes a per-item markup, so this is our arithmetic, and the page says so.
 */
export function receipt(improvements, gap) {
  const cost = improvements.reduce((s, i) => s + i.cost, 0);
  const spread = Math.max(0, gap);
  return {
    cost,
    unexplained: gap - cost,
    items: improvements.map((i) => ({ ...i, pricedAt: cost ? (spread * i.cost) / cost : 0 })),
  };
}
