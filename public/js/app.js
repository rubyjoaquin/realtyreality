import { h, fill, api, money, monthYear, plural, held } from './dom.js';
import { houseArt } from './house-art.js';
import { priceChart } from './chart.js';
import { receipt } from './math.js';

const main = document.getElementById('main');
const pages = [
  [/^\/$/, home], [/^\/house\/(\d+)$/, housePage], [/^\/post$/, postPage], [/^\/math$/, mathPage], [/^\/admin$/, adminPage],
];

let visit = 0;
async function go(push) {
  if (push) history.pushState({}, '', push);
  const mine = ++visit;
  const [re, page] = pages.find(([r]) => r.test(location.pathname)) ?? [null, lost];
  try {
    const view = await page(...(re ? location.pathname.match(re).slice(1) : []));
    if (mine !== visit) return;
    document.title = view.title ? `${view.title} | Realty vs. Reality` : 'Realty vs. Reality';
    main.className = view.cls ?? '';
    main.replaceChildren(...view.nodes);
    view.ready?.();
  } catch (e) {
    if (mine === visit) main.replaceChildren(h('div', { class: 'page' }, h('h1', {}, 'That didn\'t load'), h('p', {}, e.message), h('a', { href: '/', 'data-link': true }, 'Back to the houses')));
  }
  if (push) { scrollTo(0, 0); main.focus({ preventScroll: true }); }
}
addEventListener('popstate', () => go());
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});
go();

const overText = (v) => (v.overPct > 0 ? `${Math.round(v.overPct)}% over reality` : `${Math.abs(Math.round(v.overPct))}% under reality`);

// --- browse --------------------------------------------------------------------------
const filters = { q: '', flips: false, sort: 'over' };
const sorts = {
  over: ['Furthest from reality', (a, b) => b.verdict.overPct - a.verdict.overPct],
  gap: ['Biggest dollar gap', (a, b) => b.verdict.gap - a.verdict.gap],
  fast: ['Fastest flip', (a, b) => a.verdict.monthsHeld - b.verdict.monthsHeld],
  sane: ['Closest to reality', (a, b) => Math.abs(a.verdict.overPct) - Math.abs(b.verdict.overPct)],
  talk: ['Most comments', (a, b) => b.comments - a.comments],
};

function card(house) {
  const v = house.verdict;
  const max = Math.max(house.askPrice, v.reality);
  const bar = (cls, name, n) => h('div', { class: `duel ${cls}` }, h('span', {}, name), h('b', {}, money(n)),
    h('i', { vars: { '--w': `${(n / max) * 100}%` } }));
  return h('a', { class: 'card', href: `/house/${house.id}`, 'data-link': true, 'data-id': house.id },
    houseArt(house.id, { flipped: v.overPct > 5 }),
    h('div', { class: 'card-body' },
      h('h3', {}, house.address),
      h('p', { class: 'dim' }, `${house.city}, ${house.state} ${house.zip}`, house.source === 'sample' ? h('span', { class: 'sample' }, 'Made-up sample') : null),
      bar('realty', 'Realty', house.askPrice), bar('reality', 'Reality', v.reality),
      h('p', { class: 'sum' }, h('b', {}, overText(v)), h('br'), `Owned for ${held(v.monthsHeld)}. ${plural(house.comments, 'comment')}.`)));
}

async function home() {
  const all = await api('/houses');
  const list = h('div', { class: 'cards' });
  const count = h('p', { class: 'count', 'aria-live': 'polite' });
  const mapEl = h('div', { id: 'map', 'aria-label': 'Map of houses' });
  const split = h('div', { class: 'split' });
  let map; let pins; let fitted = '';

  const render = () => {
    const q = filters.q.trim().toLowerCase();
    const shown = all.filter((x) => (!filters.flips || x.verdict.quickFlip)
      && `${x.address} ${x.city} ${x.state} ${x.zip}`.toLowerCase().includes(q)).sort(sorts[filters.sort][1]);
    count.textContent = plural(shown.length, 'house');
    list.replaceChildren(...(shown.length ? shown.map(card)
      : [h('p', { class: 'empty' }, all.length ? 'No houses match. Try a different search, or turn off "Quick flips only".' : 'No houses yet. Post the first one.')]));
    drawPins(shown);
  };

  function drawPins(shown) {
    if (!map) return;
    pins.clearLayers();
    const placed = shown.filter((x) => x.lat != null && x.lng != null);
    for (const x of placed) {
      const pct = Math.round(x.verdict.overPct);
      const label = h('span', { class: x.verdict.overPct > 5 ? 'realty' : 'reality' }, `${pct > 0 ? '+' : ''}${pct}%`);
      L.marker([x.lat, x.lng], { title: `${x.address}, ${overText(x.verdict)}`, alt: x.address, riseOnHover: true,
        icon: L.divIcon({ className: 'pin', html: label, iconSize: [52, 26], iconAnchor: [26, 32] }) })
        .on('click', () => go(`/house/${x.id}`))
        .on('mouseover mouseout', (e) => list.querySelector(`[data-id="${x.id}"]`)?.classList.toggle('lit', e.type === 'mouseover'))
        .addTo(pins);
    }
    const ids = placed.map((x) => x.id).sort().join();
    if (placed.length && ids !== fitted) { map.fitBounds(placed.map((x) => [x.lat, x.lng]), { padding: [45, 45], maxZoom: 14 }); fitted = ids; }
  }

  const showMap = h('button', { class: 'btn ghost map-toggle', 'aria-pressed': 'false', onclick: () => {
    const on = split.classList.toggle('mapped');
    showMap.textContent = on ? 'Show list' : 'Show map';
    showMap.setAttribute('aria-pressed', on);
    map?.invalidateSize(); fitted = ''; render();
  } }, 'Show map');

  split.append(
    h('section', { class: 'list' },
      h('div', { class: 'pitch' },
        h('h1', {}, h('span', { class: 'realty' }, 'Realty'), ' is what they\'re asking. ', h('span', { class: 'reality' }, 'Reality'), ' is what they paid, plus 4% a year.')),
      h('div', { class: 'tools' },
        h('input', { type: 'search', placeholder: 'Street, city or ZIP', 'aria-label': 'Search by street, city or ZIP', value: filters.q, oninput: (e) => { filters.q = e.target.value; render(); } }),
        h('select', { 'aria-label': 'Sort by', onchange: (e) => { filters.sort = e.target.value; render(); } },
          Object.entries(sorts).map(([k, [name]]) => h('option', { value: k, selected: k === filters.sort }, name))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: filters.flips, onchange: (e) => { filters.flips = e.target.checked; render(); } }), 'Quick flips only'),
        showMap),
      count, list),
    mapEl);

  return { cls: 'home', nodes: [split], ready() {
    if (window.L) {
      map = L.map(mapEl, { scrollWheelZoom: true }).setView([39.5, -98.35], 4);
      map.attributionControl.setPrefix(false);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
      pins = L.layerGroup().addTo(map);
    }
    render();
  } };
}

// --- one house -----------------------------------------------------------------------
async function housePage(id) {
  let house = await api(`/houses/${id}`);
  const catalog = await api('/catalog');
  const work = h('section'); const thread = h('div');
  const v = house.verdict;
  const facts = [house.beds != null && plural(house.beds, 'bed'), house.baths != null && plural(house.baths, 'bath'),
    house.sqft && `${house.sqft.toLocaleString('en-US')} sq ft`, house.yearBuilt && `built ${house.yearBuilt}`].filter(Boolean).join(', ');
  const update = (fresh) => { house = fresh; drawWork(); drawThread(); };

  function drawWork() {
    const counted = house.improvements.filter((i) => i.counts);
    const waiting = house.improvements.filter((i) => !i.counts);
    const r = receipt(counted, v.gap);
    const mine = new Set(house.improvements.filter((i) => i.mine).map((i) => i.key));
    const wasOpen = work.querySelector('details')?.open;
    const err = h('p', { class: 'err', role: 'alert' });

    fill(work,
      h('h2', {}, 'What they did to it'),
      counted.length ? [
        h('div', { class: 'chips' }, r.items.map((i) => h('article', { class: 'chip' },
          h('div', { class: 'paint', vars: { '--chip': i.chip, '--ink': i.ink } }, h('h3', {}, i.name)),
          h('p', {}, i.roast),
          h('dl', {}, h('div', {}, h('dt', {}, 'Likely cost'), h('dd', {}, money(i.cost))),
            v.gap > 0 ? h('div', { class: 'up' }, h('dt', {}, 'They want'), h('dd', {}, money(i.pricedAt))) : null)))),
        v.gap <= 0 ? h('p', { class: 'punch' }, 'All that, and the price is still at or below reality. Respect.')
          : r.unexplained > 0 ? h('p', { class: 'punch' }, `The work likely cost about ${money(r.cost)}. The price is ${money(v.gap)} over reality. That leaves `, h('b', {}, money(r.unexplained)), ' for vibes.')
            : h('p', { class: 'punch' }, `The work likely cost about ${money(r.cost)}, which covers the whole ${money(v.gap)} gap. Fair is fair.`),
        h('p', { class: 'dim' }, 'Costs are ballpark guesses. "They want" splits the gap over reality across the work by cost. The seller hasn\'t itemized any of this.'),
      ] : h('p', {}, 'Nobody has tagged any work on this house yet. Seen the listing? Tag what you spotted.'),
      waiting.length ? h('p', { class: 'dim' }, `Waiting for a second person to spot: ${waiting.map((i) => i.name.toLowerCase()).join(', ')}.`) : null,
      h('details', { class: 'spot', open: wasOpen || !counted.length }, h('summary', {}, 'Tag work you spotted'),
        h('p', { class: 'dim' }, 'It counts once two people have tagged it.'),
        h('div', { class: 'tags' }, catalog.map((c) => h('button', { type: 'button', 'aria-pressed': String(mine.has(c.key)), onclick: async () => {
          try { update(await api(`/houses/${id}/spots`, { key: c.key })); } catch (e) { err.textContent = e.message; }
        } }, c.name))), err));
  }

  function drawThread() {
    thread.replaceChildren(...(house.thread.length ? house.thread.map((c) => {
      const like = h('button', { type: 'button', 'aria-pressed': String(c.liked), onclick: async () => {
        try { const r = await api(`/comments/${c.id}/like`, {}); like.textContent = `Same (${r.likes})`; like.setAttribute('aria-pressed', r.liked); } catch (e) { like.textContent = e.message; }
      } }, `Same (${c.likes})`);
      return h('article', { class: 'comment' }, h('p', { class: 'by' }, h('b', {}, c.name), ` ${ago(c.createdAt)}`), h('p', {}, c.body),
        h('div', { class: 'acts' }, like, reportButton('comments', c.id)));
    }) : [h('p', { class: 'dim' }, 'No comments yet. Say what everyone\'s thinking.')]));
  }

  const err = h('p', { class: 'err', role: 'alert' });
  const form = h('form', { class: 'say', onsubmit: async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true; err.textContent = '';
    try {
      const f = new FormData(form);
      const fresh = await api(`/houses/${id}/comments`, { name: f.get('name'), body: f.get('body') });
      try { localStorage.setItem('name', f.get('name')); } catch { /* private mode */ }
      form.elements.body.value = '';
      update(fresh);
    } catch (e2) { err.textContent = e2.message; }
    btn.disabled = false;
  } },
  h('label', {}, 'Name', h('input', { name: 'name', required: true, maxlength: 40, autocomplete: 'nickname', value: remembered() })),
  h('label', {}, 'Comment', h('textarea', { name: 'body', required: true, maxlength: 600, rows: 3 })),
  h('p', { class: 'dim' }, 'Roast the price, not the person. No names, phone numbers or links.'), err, h('button', { class: 'btn' }, 'Post comment'));

  drawWork(); drawThread();
  const sales = house.prices.filter((p) => p.kind === 'sale');
  const tax = house.prices.filter((p) => p.kind === 'assessed').at(-1);
  const priceWord = house.askPrice >= house.purchasePrice ? 'up' : 'down';

  return { title: house.address, cls: 'page', nodes: [
    house.source === 'sample' ? h('p', { class: 'notice' }, 'This house, its numbers and its comments are made up, to show how the site works.') : null,
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, house.address), h('p', { class: 'dim' }, `${house.city}, ${house.state} ${house.zip}${facts ? `. ${facts}` : ''}`))),
    h('div', { class: 'hero' },
      h('figure', {}, houseArt(house.id, { slider: true, flipped: v.overPct > 5 }), h('figcaption', { class: 'dim' }, 'Artist\'s impression, not a photo of this house.')),
      h('div', { class: 'verdict' },
        h('div', { class: 'side realty' }, h('span', {}, 'Realty'), h('strong', {}, money(house.askPrice)), h('small', {}, 'What they\'re asking')),
        h('div', { class: 'side reality' }, h('span', {}, 'Reality'), h('strong', {}, money(v.reality)), h('small', {}, 'What they paid, plus 4% a year')),
        h('p', { class: 'stamp' }, h('b', {}, v.label), overText(v)))),
    h('section', {}, h('h2', {}, 'What they paid'),
      h('p', { class: 'punch' }, 'Bought for ', h('b', {}, money(house.purchasePrice)), ` in ${monthYear(house.purchaseDate)}. Back on the market ${held(v.monthsHeld)} later, ${priceWord} ${money(Math.abs(house.askPrice - house.purchasePrice))}.`),
      h('div', { class: 'facts' },
        h('dl', {}, h('dt', {}, 'Sales on record'), ...sales.map((p) => h('dd', {}, `${money(p.price)}, ${monthYear(p.date)}`))),
        tax ? h('dl', {}, h('dt', {}, 'Tax-assessed value'), h('dd', {}, `${money(tax.price)} in ${tax.date.slice(0, 4)}`), h('dd', { class: 'dim' }, 'Usually set below market price')) : null,
        h('dl', {}, h('dt', {}, 'Listed'), h('dd', {}, monthYear(house.listedDate)), house.mls ? h('dd', { class: 'dim' }, `via ${house.mls}`) : null))),
    work,
    h('section', {}, h('h2', {}, 'The price vs. ordinary growth'), priceChart(house)),
    h('section', { class: 'should' }, h('h2', {}, 'What it should cost'),
      h('p', { class: 'answer' }, money(v.reality)),
      h('p', {}, `That's 4% a year since ${monthYear(house.purchaseDate)}. At 3% it's ${money(v.low)}. At 5% it's ${money(v.high)}.`),
      v.catchUpYear > new Date().getUTCFullYear() ? h('p', { class: 'punch' }, 'At 4% a year, this asking price makes sense in ', h('b', {}, String(v.catchUpYear)), '.') : null),
    h('section', {}, h('h2', {}, 'The neighbors have thoughts'), form, thread),
    h('p', { class: 'dim foot' }, `Numbers last updated ${monthYear(house.updatedAt)}. Something wrong, or is this your house? `, reportButton('houses', house.id)),
  ].filter(Boolean) };
}

function remembered() { try { return localStorage.getItem('name') ?? ''; } catch { return ''; } }

function reportButton(kind, id) {
  const b = h('button', { type: 'button', class: 'link', onclick: async () => {
    try { await api(`/${kind}/${id}/report`, {}); b.textContent = 'Reported'; b.disabled = true; } catch (e) { b.textContent = e.message; }
  } }, 'Report');
  return b;
}

function ago(iso) {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 6e4));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${plural(mins, 'minute')} ago`;
  if (mins < 1440) return `${plural(Math.floor(mins / 60), 'hour')} ago`;
  return `${plural(Math.floor(mins / 1440), 'day')} ago`;
}

// --- post a house --------------------------------------------------------------------
async function postPage() {
  const catalog = await api('/catalog');
  const field = (name, label, props = {}) => h('label', {}, label, h('input', { name, required: true, ...props }));
  const num = (min) => ({ type: 'number', min, inputmode: 'numeric' });
  const err = h('p', { class: 'err', role: 'alert' });
  const form = h('form', { class: 'post', onsubmit: async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button.btn');
    const f = new FormData(form);
    btn.disabled = true; err.textContent = '';
    try {
      await api('/houses', { ...Object.fromEntries(f), improvements: f.getAll('improvements') });
      form.replaceWith(h('div', { class: 'done' }, h('h2', {}, 'Got it'), h('p', {}, 'We check the numbers before a house goes up. Come back soon to see it.'), h('a', { href: '/', 'data-link': true, class: 'btn' }, 'Back to the houses')));
    } catch (e2) { err.textContent = e2.message; btn.disabled = false; }
  } },
  h('fieldset', {}, h('legend', {}, 'Where it is'), h('div', { class: 'grid' },
    field('address', 'Street address', { class: 'wide', maxlength: 100 }), field('city', 'City', { maxlength: 60 }), field('state', 'State', { maxlength: 2, placeholder: 'AZ' }), field('zip', 'ZIP code', { maxlength: 10, inputmode: 'numeric' }))),
  h('fieldset', {}, h('legend', {}, 'The money'), h('div', { class: 'grid' },
    field('purchasePrice', 'They paid ($)', num(10000)), field('purchaseDate', 'Bought on', { type: 'date' }),
    field('askPrice', 'They\'re asking ($)', num(10000)), field('listedDate', 'Listed on', { type: 'date' }),
    field('assessed', 'Tax-assessed value ($, optional)', { ...num(1000), required: false }),
    field('link', 'Link to the listing or county record', { type: 'url', placeholder: 'https://' }))),
  h('fieldset', {}, h('legend', {}, 'The house (optional)'), h('div', { class: 'grid' },
    field('beds', 'Beds', { ...num(0), required: false }), field('baths', 'Baths', { ...num(0), step: 0.5, required: false }),
    field('sqft', 'Square feet', { ...num(100), required: false }), field('yearBuilt', 'Year built', { ...num(1600), required: false }))),
  h('fieldset', {}, h('legend', {}, 'What they did to it'), h('div', { class: 'tags' }, catalog.map((c) =>
    h('label', { class: 'tag' }, h('input', { type: 'checkbox', name: 'improvements', value: c.key }), c.name)))),
  err, h('button', { class: 'btn' }, 'Send it in'));
  return { title: 'Post a house', cls: 'page narrow', nodes: [h('h1', {}, 'Post a house'),
    h('p', {}, 'Found a flip with a price from another planet? County records usually show what it last sold for.'), form] };
}

// --- the math ------------------------------------------------------------------------
function mathPage() {
  const sec = (t, ...ps) => h('section', {}, h('h2', {}, t), ...ps.map((p) => h('p', {}, p)));
  return { title: 'The math', cls: 'page narrow', nodes: [h('h1', {}, 'The math'),
    sec('Reality', 'We take the last recorded purchase price and grow it 4% a year until today. Homes typically gain somewhere around 3 to 5% a year over the long run, so 4% sits in the middle, and the shaded band on each graph shows the whole range.'),
    sec('Realty', 'That\'s the asking price. We don\'t adjust it. It does that by itself.'),
    sec('What the work "costs"', 'Each improvement has a ballpark cost for an average house. We split the gap between Realty and Reality across the work in proportion to those costs. It\'s our arithmetic, not the seller\'s.'),
    sec('What this leaves out', 'Real markets jump around. A neighborhood can beat 4% for good reasons, a house can sell cheap because it was falling down, and big hidden repairs may not show up here. This is a joke with a calculator, not an appraisal.'),
    sec('House rules', 'Roast the price, not the person. We never show owner or agent names. If a house here is yours and something\'s wrong, use the report button on its page.')] };
}

// --- admin ---------------------------------------------------------------------------
function adminPage() {
  const out = h('div'); const err = h('p', { class: 'err', role: 'alert' });
  const pass = h('input', { type: 'password', required: true, autocomplete: 'current-password' });
  const auth = () => ({ Authorization: `Bearer ${pass.value}` }); // kept in this tab's memory only
  async function load() {
    err.textContent = '';
    try {
      const q = await api('/admin/queue', undefined, auth());
      const row = (kind, x, title, detail) => h('article', { class: 'comment' }, h('b', {}, title), h('p', {}, detail),
        x.link ? h('p', {}, h('a', { href: x.link, target: '_blank', rel: 'noopener noreferrer nofollow' }, x.link)) : null,
        h('p', { class: 'dim' }, `Status: ${x.status}. ${plural(x.reports, 'report')}.`),
        h('div', { class: 'acts' }, ...['keep', 'hide'].map((action) => h('button', { onclick: async () => {
          try { await api(`/admin/${kind}/${x.id}`, { action }, auth()); load(); } catch (e) { err.textContent = e.message; }
        } }, action === 'hide' ? 'Hide' : x.status === 'pending' ? 'Publish' : 'Keep up'))));
      out.replaceChildren(h('h2', {}, 'Houses'), ...(q.houses.length ? q.houses.map((x) => row('houses', x, `${x.address}, ${x.city}, ${x.state} ${x.zip}`,
        `Paid ${money(x.purchasePrice)} on ${x.purchaseDate}. Asking ${money(x.askPrice)}, listed ${x.listedDate}.`)) : [h('p', { class: 'dim' }, 'Nothing waiting.')]),
      h('h2', {}, 'Reported comments'), ...(q.comments.length ? q.comments.map((x) => row('comments', x, x.name, x.body)) : [h('p', { class: 'dim' }, 'Nothing waiting.')]));
    } catch (e) { err.textContent = e.message; out.replaceChildren(); }
  }
  return { title: 'Admin', cls: 'page narrow', nodes: [h('h1', {}, 'Admin'),
    h('form', { class: 'say', onsubmit: (e) => { e.preventDefault(); load(); } }, h('label', {}, 'Admin password', pass), err, h('button', { class: 'btn' }, 'Open the queue')), out] };
}

function lost() {
  return { title: 'Not found', cls: 'page', nodes: [h('h1', {}, 'Nothing at this address'), h('a', { href: '/', 'data-link': true }, 'Back to the houses')] };
}
