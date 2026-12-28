// All the math. Imported by both the server and the browser.
// A house's starting number (purchasePrice, purchaseDate) is usually its last sale. Where sales are
// private, as in Idaho, `basis` says it is a past list price ('list') or assessed value ('assessed').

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
  const { purchasePrice, purchaseDate, askPrice, listedDate, basis = 'sale', priorAsk, soldDate } = house;
  const years = yearsBetween(purchaseDate, today);
  const reality = grow(purchasePrice, years);
  const gap = askPrice - reality;
  const overPct = (gap / reality) * 100;

  // How long 4% a year would need, starting at the purchase, to reach the asking price.
  const yearsNeeded = Math.max(0, Math.log(askPrice / purchasePrice) / Math.log(1 + RATE));
  const catchUpYear = new Date(new Date(purchaseDate).getTime() + yearsNeeded * YEAR_MS).getUTCFullYear();

  const bought = basis === 'sale' ? purchaseDate : soldDate;
  const monthsHeld = Math.max(0, Math.round(yearsBetween(bought ?? purchaseDate, listedDate) * 12));

  return {
    years, reality, gap, overPct, catchUpYear, monthsHeld,
    low: grow(purchasePrice, years, RATE_LOW),
    high: grow(purchasePrice, years, RATE_HIGH),
    // Over reality, and either resold fast or relisted within two years for at least 15% more.
    quickFlip: gap > 0 && Boolean((bought && monthsHeld < QUICK_FLIP_MONTHS)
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
