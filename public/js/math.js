// The whole argument of the site, in one file. Imported by both the server and the browser
// so the two can never disagree.

export const RATE = 0.04;       // "Reality"
export const RATE_LOW = 0.03;   // the ordinary range
export const RATE_HIGH = 0.05;
export const QUICK_FLIP_MONTHS = 24;

const YEAR_MS = 365.2425 * 864e5;

export const yearsBetween = (from, to) =>
  Math.max(0, (new Date(to) - new Date(from)) / YEAR_MS);

export const grow = (price, years, rate = RATE) => price * (1 + rate) ** years;

/**
 * Compare an asking price with ordinary growth from the last purchase.
 * @param {{purchasePrice:number, purchaseDate:string, askPrice:number, listedDate:string}} house
 * @param {string|Date} today
 */
export function verdict(house, today = new Date()) {
  const { purchasePrice, purchaseDate, askPrice, listedDate } = house;
  const years = yearsBetween(purchaseDate, today);
  const reality = grow(purchasePrice, years);
  const gap = askPrice - reality;
  const overPct = (gap / reality) * 100;

  // How long 4% a year would need, starting at the purchase, to reach the asking price.
  const yearsNeeded = Math.max(0, Math.log(askPrice / purchasePrice) / Math.log(1 + RATE));
  const catchUpYear = new Date(new Date(purchaseDate).getTime() + yearsNeeded * YEAR_MS).getUTCFullYear();

  const monthsHeld = Math.max(0, Math.round(yearsBetween(purchaseDate, listedDate) * 12));

  return {
    years, reality, gap, overPct, catchUpYear, monthsHeld,
    low: grow(purchasePrice, years, RATE_LOW),
    high: grow(purchasePrice, years, RATE_HIGH),
    quickFlip: monthsHeld < QUICK_FLIP_MONTHS && askPrice > purchasePrice,
    label: labelFor(overPct),
  };
}

export function labelFor(overPct) {
  if (overPct <= 0) return 'Actually reasonable';
  if (overPct <= 5) return 'Basically reality';
  if (overPct <= 15) return 'Optimistic';
  if (overPct <= 35) return 'Dreaming';
  if (overPct <= 75) return 'Delusional';
  return 'Another planet';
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
