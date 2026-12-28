// The improvements people can tag on a house.
// `cost` is a rough guess at materials plus labor on an average-size house. Edit freely:
// these numbers drive the receipt on every house page.
// `chip` is the paint-chip color, `ink` the text color that stays readable on it.
const list = [
  ['gray-paint', 'Painted it gray', 3800, '#8f9499', '#111'],
  ['gray-lvp', 'Gray vinyl plank floors', 5200, '#a7a59f', '#111'],
  ['white-shaker', 'White shaker cabinets', 7500, '#f1f1ee', '#111'],
  ['quartz', 'White quartz counters', 4200, '#dfe1e3', '#111'],
  ['black-hardware', 'Matte black hardware', 450, '#26282b', '#fff'],
  ['stainless', 'Stainless appliances', 3600, '#b9bec3', '#111'],
  ['subway-tile', 'Subway tile backsplash', 1300, '#e8ebec', '#111'],
  ['open-concept', 'Knocked out a wall', 8500, '#cfcac2', '#111'],
  ['barn-door', 'Sliding barn door', 600, '#7a5a3f', '#fff'],
  ['led-lights', 'Recessed LED lights', 1800, '#fdf6d8', '#111'],
  ['house-numbers', 'Modern house numbers', 90, '#1b1c1e', '#fff'],
  ['landscaping', 'Gravel front yard', 2400, '#b4a68f', '#111'],
  ['bath-refresh', 'Bathroom refresh', 6500, '#c9d1d3', '#111'],
  ['painted-brick', 'Painted the brick white', 4500, '#f7f6f2', '#111'],
  ['new-roof', 'New roof', 12000, '#4d4a48', '#fff'],
  ['new-hvac', 'New heating and air', 9500, '#6c8794', '#111'],
];

export const CATALOG = list.map(([key, name, cost, chip, ink]) => ({ key, name, cost, chip, ink }));
export const BY_KEY = new Map(CATALOG.map((c) => [c.key, c]));
