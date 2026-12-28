// The improvements people can tag on a house.
// `cost` is a rough guess at materials plus labor on an average-size house. Edit freely:
// these numbers drive the receipt on every house page.
// `chip` is the paint-chip color, `ink` the text color that stays readable on it.
const list = [
  ['gray-paint', 'Painted it gray', 3800, '#8f9499', '#111', 'Every wall. One gray. The house has been put on mute.'],
  ['gray-lvp', 'Gray vinyl plank floors', 5200, '#a7a59f', '#111', 'The hardwood underneath sends its regards.'],
  ['white-shaker', 'White shaker cabinets', 7500, '#f1f1ee', '#111', 'Soft-close doors, for closing softly on your savings.'],
  ['quartz', 'White quartz counters', 4200, '#dfe1e3', '#111', 'Gray veins included, so it matches everything else.'],
  ['black-hardware', 'Matte black hardware', 450, '#26282b', '#fff', 'Forty cabinet pulls and a dream.'],
  ['stainless', 'Stainless appliances', 3600, '#b9bec3', '#111', 'The cheapest set in the store, still wearing the stickers.'],
  ['subway-tile', 'Subway tile backsplash', 1300, '#e8ebec', '#111', 'Bringing the charm of public transit home.'],
  ['open-concept', 'Knocked out a wall', 8500, '#cfcac2', '#111', 'Now you can smell dinner from every room.'],
  ['barn-door', 'Sliding barn door', 600, '#7a5a3f', '#fff', 'On the bathroom. No lock. No secrets.'],
  ['led-lights', 'Recessed LED lights', 1800, '#fdf6d8', '#111', 'Thirty of them. The living room is cleared for landing.'],
  ['house-numbers', 'Modern house numbers', 90, '#1b1c1e', '#fff', 'In that font. You know the font.'],
  ['landscaping', 'Gravel and one grass', 2400, '#b4a68f', '#111', 'They removed a tree to install a rock.'],
  ['bath-refresh', 'Bathroom refresh', 6500, '#c9d1d3', '#111', 'New vanity. Same plumbing. Good luck.'],
  ['painted-brick', 'Painted the brick white', 4500, '#f7f6f2', '#111', 'A century of no upkeep, ended in a weekend.'],
  ['new-roof', 'New roof', 12000, '#4d4a48', '#fff', 'Credit where due. This one is a real thing.'],
  ['new-hvac', 'New heating and air', 9500, '#6c8794', '#111', 'An actual improvement. We checked twice.'],
];

export const CATALOG = list.map(([key, name, cost, chip, ink, roast]) => ({ key, name, cost, chip, ink, roast }));
export const BY_KEY = new Map(CATALOG.map((c) => [c.key, c]));
