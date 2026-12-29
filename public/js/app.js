import { h, fill, api, money, short, monthYear, plural, held } from './dom.js';
import { houseArt } from './house-art.js';
import { priceChart } from './chart.js';
import { receipt } from './math.js';
import { readStreetLink } from './camera.js';
import { placeMap, drawPins, fitAll, scenery, mapEl, heat, tag, placed } from './atlas.js';

const main = document.getElementById('main');
const pages = [
  [/^\/$/, home], [/^\/house\/(\d+)$/, housePage], [/^\/post$/, postPage], [/^\/math$/, mathPage], [/^\/admin$/, adminPage],
];

let visit = 0;
let homeScroll = 0;            // where the front page was, so Back lands in the same spot
let known = [];                // houses from the last front page, so a listing can fly to one before it loads
history.scrollRestoration = 'manual';

async function go(push) {
  const fromHome = main.className === 'home';
  if (fromHome) homeScroll = scrollY;
  if (push) history.pushState({ inside: true }, '', push);
  const mine = ++visit;
  const [re, page] = pages.find(([r]) => r.test(location.pathname)) ?? [null, lost];
  const args = re ? location.pathname.match(re).slice(1) : [];
  try {
    let flight = false;
    const target = page === housePage && fromHome && push && known.find((x) => String(x.id) === args[0]);
    const loading = Promise.resolve(page(...args));
    if (placed(target)) {
      // The front page goes first: its photos and the map can't share a screen.
      const mapOpen = mapEl.isConnected;
      main.className = 'over';
      main.replaceChildren();
      scrollTo(0, 0);
      flight = scenery.fly(target, known, mapOpen);
    }
    const [view, flew] = await Promise.all([loading, flight]);
    if (mine !== visit) return;
    document.title = view.title ? `${view.title} | Realty vs. Reality` : 'Realty vs. Reality';
    main.className = view.cls ?? '';
    main.replaceChildren(...view.nodes);
    if (page !== housePage) scenery.leave();
    view.ready?.(flew);
  } catch (e) {
    if (mine !== visit) return;
    scenery.leave();
    main.className = '';
    main.replaceChildren(h('div', { class: 'page' }, h('h1', {}, 'That didn\'t load'), h('p', {}, e.message), h('a', { href: '/', 'data-link': true }, 'Back to the houses')));
  }
  scrollTo(0, page === home && !push ? homeScroll : 0);
  if (push) main.focus({ preventScroll: true });
}
new ResizeObserver(([bar]) => document.documentElement.style.setProperty('--head', `${bar.target.offsetHeight}px`)).observe(document.querySelector('.top'));
addEventListener('popstate', () => go());
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});

// Where the starting number came from. Sale prices are private in some states, Idaho included.
const BASIS = {
  sale: { did: 'Bought for', card: 'Bought' },
  list: { did: 'Listed at', card: 'Listed' },
  assessed: { did: 'County assessed at', card: 'Assessed' },
};
/** The number Reality grows from, in words. */
const startWords = ({ kind, date, price }) => (kind === 'estimate' ? `${money(price)} in early 2020 (estimate)` : `${money(price)} in ${monthYear(date)}`);
const change = (pct) => `${pct < 0 ? 'Down' : 'Up'} ${Math.abs(Math.round(pct))}%`;
const picture = (house, opts = {}) => (house.photoCredit
  ? h('img', { class: 'art photo', src: `/api/houses/${house.id}/photo`, alt: `Photo of ${house.address}`, loading: 'lazy' })
  : houseArt(house.id, { flipped: house.verdict.quickFlip, ...opts }));

// Google Maps link that needs no key. With coordinates it opens Street View facing the house.
const streetLink = (house) => (house.lat == null
  ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${house.address}, ${house.city}, ${house.state} ${house.zip}`)}`
  : `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${house.lat},${house.lng}`);

// Every Street View photo costs one pull from the daily allowance, so a photo that has loaded is reused until the tab closes.
const streetPhotos = new Map();
const noPhoto = new Set(); // houses Google has nothing for, or that we asked about after the daily limit
const hasStreet = (house) => house.streetView && house.source !== 'sample' && !house.photoCredit;
function streetPhoto(house) {
  if (!streetPhotos.has(house.id)) {
    const wait = api(`/houses/${house.id}/street`).then((info) => new Promise((done, fail) => {
      const img = h('img', { class: 'art photo', alt: `Street view of ${house.address}`, onload: () => done({ ...info, img }), onerror: fail });
      img.src = `/api/houses/${house.id}/street.jpg`;
    }));
    wait.catch(() => noPhoto.add(house.id));
    streetPhotos.set(house.id, wait);
  }
  return streetPhotos.get(house.id);
}

/** The big picture on a house page: an uploaded photo, else Street View, else the drawing.
 *  Google doesn't allow Street View on the same screen as another company's map. So the map behind the listing fades
 *  out before the photo comes in, and the photo makes way for the drawing before the map comes back. */
function mainPicture(house) {
  const note = h('figcaption', { class: 'dim' });
  const drawing = picture(house, { slider: true });
  const real = house.source !== 'sample';
  const figure = h('figure', {}, drawing, note,
    real ? h('a', { class: 'btn ghost street', href: streetLink(house), target: '_blank', rel: 'noopener' }, house.lat == null ? 'See it on Google Maps' : 'See it on Google Street View') : null);
  const toggle = h('button', { class: 'btn ghost', hidden: true, onclick: () => show(toggle.dataset.showing !== 'photo') }, 'Show map');
  let photo;

  const caption = () => fill(note, house.photoCredit ? `Photo: ${house.photoCredit}` : 'Drawing, not a photo of this house.');
  async function show(asPhoto) {
    toggle.dataset.showing = asPhoto ? 'photo' : 'map';
    toggle.textContent = asPhoto ? 'Show map' : 'Show photo';
    if (!asPhoto) {
      figure.firstChild.replaceWith(drawing);
      caption();
      scenery.map(house);
      return;
    }
    await scenery.paint();
    if (!figure.isConnected || toggle.dataset.showing !== 'photo') return;
    figure.firstChild.replaceWith(photo.img);
    fill(note, `${photo.credit}${photo.date ? `, ${monthYear(photo.date)}` : ''}. The camera may be off or the photo out of date. `,
      h('a', { href: 'https://policies.google.com/privacy', target: '_blank', rel: 'noopener' }, 'Google privacy policy'));
  }
  caption();

  return { figure, toggle, async ready(flew) {
    if (!hasStreet(house)) { if (!flew) scenery.map(house); return; }
    if (!flew) scenery.paint();
    try {
      [photo] = await Promise.all([streetPhoto(house), new Promise((done) => { setTimeout(done, flew ? 1500 : 0); })]);
      if (!figure.isConnected) return;
      toggle.hidden = !placed(house);
      show(true);
    } catch { if (figure.isConnected && !flew) scenery.map(house); } // no photo there, or today's limit is used up: keep the drawing
  } };
}

const overText = (v) => (v.overPct > 0 ? `${Math.round(v.overPct)}% over reality` : `${Math.abs(Math.round(v.overPct))}% under reality`);

// --- browse --------------------------------------------------------------------------
let mapOn = true; // the front page opens with the map; Hide map sticks until the page is reloaded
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
  return h('a', { class: `card ${heat(v.overPct)}`, href: `/house/${house.id}`, 'data-link': true, 'data-id': house.id },
    h('div', { class: `shot${house.photoCredit ? ' own' : hasStreet(house) && !noPhoto.has(house.id) ? '' : ' none'}` },
      house.photoCredit ? picture(house) : null, h('b', { class: 'flag' }, tag(v.overPct))),
    h('div', { class: 'card-body' },
      h('h3', {}, house.address),
      h('p', { class: 'dim' }, `${house.city}, ${house.state} ${house.zip}`, house.source === 'sample' ? h('span', { class: 'sample' }, 'Made-up sample') : null),
      bar('realty', 'Realty', house.askPrice), bar('reality', 'Reality', v.reality),
      h('p', { class: 'sum' }, h('b', {}, overText(v)), h('br'), `${v.start.kind === 'estimate' ? 'Early 2020 estimate:' : `${BASIS[v.start.kind].card} ${monthYear(v.start.date)} at`} ${money(v.start.price)}. ${v.start.covid ? `${change(v.rise)} since. ` : ''}${plural(house.comments, 'comment')}.`),
      house.offerCount ? h('p', { class: 'crowd' }, 'Users would pay ', h('b', {}, money(house.offerAverage))) : null));
}

/** The numbers above the list. They cover whatever the search and filters show. */
function overview(shown) {
  if (!shown.length) return [];
  const total = (f) => shown.reduce((n, x) => n + f(x), 0);
  const pcts = shown.map((x) => x.verdict.overPct).sort((a, b) => a - b);
  const mid = (a) => (a[Math.floor(a.length / 2)] + a[Math.ceil(a.length / 2) - 1]) / 2;
  const rises = shown.filter((x) => x.verdict.start.covid).map((x) => x.verdict.rise).sort((a, b) => a - b);
  const stat = (name, value, cls) => h('div', {}, h('dt', {}, name), h('dd', { class: cls }, value));

  return [h('dl', { class: 'stats' }, stat('Realty, total asking', short(total((x) => x.askPrice)), 'realty'), stat('Reality, total at 4%', short(total((x) => x.verdict.reality)), 'reality'),
    stat('Median vs. reality', tag(mid(pcts))),
    rises.length ? stat('Median rise since 2020 (est.)', tag(mid(rises))) : stat('Over reality', `${pcts.filter((p) => p > 0).length} of ${pcts.length}`))];
}

async function home() {
  const all = await api('/houses');
  known = all;
  const list = h('div', { class: 'cards' });
  const count = h('p', { class: 'count', 'aria-live': 'polite' });
  const split = h('div', { class: `split${mapOn && window.L ? ' mapped' : ''}` });
  const summary = h('section', { class: 'summary', 'aria-label': 'All houses at a glance' });
  let fitted = '';

  // Google doesn't allow Street View on the same screen as another company's map. So street photos stay
  // off the cards while the map is on or near the screen, and come in once it has scrolled away. A photo is only pulled when its card is in view.
  const mapped = () => split.classList.contains('mapped');
  const cardOf = (x) => list.querySelector(`[data-id="${x.id}"]`);
  let shown = [];
  let mapNear = mapOn && !!window.L;
  const seen = new IntersectionObserver((entries) => {
    if (mapNear) return;
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      seen.unobserve(target);
      streetPhoto(all.find((x) => String(x.id) === target.dataset.id)).then(({ img }) => {
        if (target.isConnected && !mapNear) target.querySelector('.shot').prepend(img);
      }).catch(() => target.querySelector('.shot').classList.add('none'));
    }
  });
  // Cards beside the map can never show a street photo, so they skip the empty space for one.
  const tuck = () => {
    const columns = getComputedStyle(list).gridTemplateColumns.split(' ').length;
    const beside = mapped() && mapEl.parentNode === list && columns > 2 ? (columns - 2) * 2 : 0;
    [...list.querySelectorAll('.card')].forEach((c, i) => c.classList.toggle('beside', i < beside));
  };
  const lookForPhotos = () => { seen.disconnect(); for (const x of shown.filter(hasStreet)) seen.observe(cardOf(x)); };
  // Runs on every scroll, which the browser does before it draws, so the two never share even one frame.
  const checkMap = () => {
    if (!split.isConnected) { removeEventListener('scroll', checkMap); removeEventListener('resize', checkMap); removeEventListener('resize', tuck); return; }
    const near = mapped() && mapEl.getBoundingClientRect().bottom > -160;
    if (near === mapNear) return;
    mapNear = near;
    if (near) for (const x of shown.filter(hasStreet)) cardOf(x).querySelector('img')?.remove();
    lookForPhotos();
  };

  const render = () => {
    const q = filters.q.trim().toLowerCase();
    shown = all.filter((x) => (!filters.flips || x.verdict.quickFlip)
      && `${x.address} ${x.city} ${x.state} ${x.zip}`.toLowerCase().includes(q)).sort(sorts[filters.sort][1]);
    count.textContent = plural(shown.length, 'house');
    for (const el of [...list.children]) if (el !== mapEl) el.remove(); // the map sits among the cards; leave it be
    list.append(...(shown.length ? shown.map(card)
      : [h('p', { class: 'empty' }, all.length ? 'No houses match.' : 'No houses yet.')]));
    lookForPhotos();
    if (mapped()) placeMap(list);
    tuck();
    pin();
    fill(summary, ...overview(shown));
  };

  function pin() {
    if (!mapped() || !placeMap(list)) return;
    drawPins(shown, { on: (type, x) => {
      if (type === 'click') go(`/house/${x.id}`);
      else cardOf(x)?.classList.toggle('lit', type === 'mouseover');
    } });
    const ids = shown.filter(placed).map((x) => x.id).sort().join();
    if (ids && ids !== fitted) { fitAll(shown); fitted = ids; }
  }

  const showMap = h('button', { class: 'btn ghost map-toggle', 'aria-pressed': String(mapOn), onclick: () => {
    const on = mapOn = split.classList.toggle('mapped');
    showMap.textContent = on ? 'Hide map' : 'Show map';
    showMap.setAttribute('aria-pressed', on);
    if (!on) mapEl.remove();
    fitted = ''; mapNear = on; render(); checkMap();
  } }, mapOn ? 'Hide map' : 'Show map');

  split.append(
    h('section', { class: 'list' },
      h('h1', { class: 'sr' }, 'Houses'),
      h('div', { class: 'tools' },
        h('input', { type: 'search', placeholder: 'Street, city or ZIP', 'aria-label': 'Search by street, city or ZIP', value: filters.q, oninput: (e) => { filters.q = e.target.value; render(); } }),
        h('select', { 'aria-label': 'Sort by', onchange: (e) => { filters.sort = e.target.value; render(); } },
          Object.entries(sorts).map(([k, [name]]) => h('option', { value: k, selected: k === filters.sort }, name))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: filters.flips, onchange: (e) => { filters.flips = e.target.checked; render(); } }), 'Quick flips only'),
        showMap),
      count, list));

  return { cls: 'home', nodes: [summary, split], ready() { render(); addEventListener('scroll', checkMap, { passive: true }); addEventListener('resize', checkMap); addEventListener('resize', tuck); } };
}

// --- one house -----------------------------------------------------------------------
async function housePage(id) {
  let house = await api(`/houses/${id}`);
  const catalog = await api('/catalog');
  const work = h('section', { class: 'work' }); const thread = h('div');
  const shot = mainPicture(house); const crowd = h('div', { class: 'side users' }); const tally = h('div', { class: 'tally' });
  const v = house.verdict;
  const facts = [house.beds != null && plural(house.beds, 'bed'), house.baths != null && plural(house.baths, 'bath'),
    house.sqft && `${house.sqft.toLocaleString('en-US')} sq ft`, house.lot && (house.lot >= 21780 ? `${(house.lot / 43560).toFixed(1)} acre lot` : `${house.lot.toLocaleString('en-US')} sq ft lot`), house.yearBuilt && `built ${house.yearBuilt}`].filter(Boolean).join(', ');
  const update = (fresh) => { house = fresh; drawWork(); drawThread(); drawOffers(); };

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
          h('dl', {}, h('div', {}, h('dt', {}, 'Likely cost'), h('dd', {}, money(i.cost))),
            v.gap > 0 ? h('div', { class: 'up' }, h('dt', {}, 'They want'), h('dd', {}, money(i.pricedAt))) : null)))),
        h('p', { class: 'punch' }, `Likely cost of the work: ${money(r.cost)}. Asking price ${v.gap > 0 ? 'over' : 'under'} reality: ${money(Math.abs(v.gap))}.`),
        h('p', { class: 'dim' }, 'Costs are estimates. "They want" is the amount over reality, split across the work by cost.'),
      ] : h('p', {}, 'No work tagged yet.'),
      waiting.length ? h('p', { class: 'dim' }, `Needs a second person to confirm: ${waiting.map((i) => i.name.toLowerCase()).join(', ')}.`) : null,
      h('details', { class: 'spot', open: wasOpen || !counted.length }, h('summary', {}, 'Tag work'),
        h('p', { class: 'dim' }, 'Tags count once two people agree.'),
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
    }) : [h('p', { class: 'dim' }, 'No comments yet.')]));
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
  h('p', { class: 'dim' }, 'No owner names, phone numbers or links.'), err, h('button', { class: 'btn' }, 'Post comment'));

  // --- what people would pay
  const payErr = h('p', { class: 'err', role: 'alert' });
  const price = h('input', { name: 'price', inputmode: 'numeric', required: true, autocomplete: 'off', maxlength: 12, value: house.myOffer?.toLocaleString('en-US'),
    oninput: () => { const n = price.value.split('.')[0].replace(/\D/g, ''); price.value = n && Number(n).toLocaleString('en-US'); } });
  const payBtn = h('button', { class: 'btn' });
  const payForm = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    payBtn.disabled = true; payErr.textContent = '';
    try { update(await api(`/houses/${id}/offers`, { price: Number(price.value.replace(/\D/g, '')) })); } catch (e2) { payErr.textContent = e2.message; }
    payBtn.disabled = false;
  } }, h('label', {}, 'I would pay', h('span', { class: 'cash' }, price)), payBtn, payErr);
  const pay = h('section', { class: 'pay' }, h('h2', {}, 'What would you pay?'), h('div', { class: 'pay-grid' }, payForm, tally));

  function drawOffers() {
    const { offers, offerCount: count, offerAverage: avg } = house;
    const people = `Average of ${plural(count, 'price')}`;
    payBtn.textContent = house.myOffer == null ? 'Post my price' : 'Change my price';
    fill(crowd, h('span', {}, 'Users would pay'), count ? [h('strong', {}, money(avg)), h('small', {}, people)]
      : h('button', { type: 'button', class: 'btn', onclick: () => { pay.scrollIntoView({ behavior: 'smooth', block: 'center' }); price.focus({ preventScroll: true }); } }, 'Post the first price'));
    if (!count) { fill(tally, h('p', {}, 'No prices posted yet.')); return; }
    const off = avg - house.askPrice;
    const ends = [...offers, house.askPrice, v.reality];
    const [low, high] = [Math.min(...ends), Math.max(...ends)];
    const at = (n) => ({ '--x': `${high > low ? ((n - low) / (high - low)) * 100 : 50}%` });
    const mark = (cls, name, n) => h('div', { class: `mark ${cls}${n > (low + high) / 2 ? ' flip' : ''}`, vars: at(n) }, h('span', {}, `${name} ${short(n)}`));
    fill(tally, h('p', { class: 'dim' }, people), h('p', { class: 'answer', 'aria-live': 'polite' }, money(avg)),
      h('p', {}, Math.abs(off) < 1 ? 'Right at the asking price.' : `${money(Math.abs(off))} ${off < 0 ? 'below' : 'above'} asking.`),
      h('div', { class: 'line-up', role: 'img', 'aria-label': `Prices posted run from ${money(offers[0])} to ${money(offers.at(-1))}.` },
        offers.map((n) => h('i', { vars: at(n), class: n === house.myOffer ? 'me' : null })), mark('realty', 'Realty', house.askPrice), mark('reality', 'Reality', v.reality)));
  }

  const back = h('button', { class: 'btn back', onclick: async () => {
    sheet.classList.add('sink');
    await new Promise((done) => { setTimeout(done, 220); });
    if (history.state?.inside) history.back(); else go('/');
  } }, 'Back');

  drawWork(); drawThread(); drawOffers();
  const sales = house.prices.filter((p) => p.kind === 'sale');
  const taxes = house.prices.filter((p) => p.kind === 'assessed');
  const asks = house.prices.filter((p) => p.kind === 'ask');
  const since = house.askPrice - house.purchasePrice;

  const sheet = h('article', { class: 'sheet' },
    house.source === 'sample' ? h('p', { class: 'notice' }, 'Sample house. The address and numbers are made up.') : null,
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, house.address), h('p', { class: 'dim' }, `${house.city}, ${house.state} ${house.zip}${facts ? `. ${facts}` : ''}`)), h('b', { class: `stamp ${heat(v.overPct)}` }, overText(v))),
    h('div', { class: 'hero' },
      shot.figure,
      h('div', { class: 'verdict' },
        h('div', { class: 'side realty' }, h('span', {}, 'Realty'), h('strong', {}, money(house.askPrice)), h('small', {}, 'Asking price')),
        h('div', { class: 'side reality' }, h('span', {}, 'Reality'), h('strong', {}, money(v.reality)), h('small', {}, `${startWords(v.start)}, plus 4% a year`)),
        crowd)),
    pay,
    v.start.covid ? sinceCovid(house) : null,
    h('section', {}, h('h2', {}, house.basis === 'sale' ? 'What they paid' : v.start.covid ? 'Last known price' : 'Starting price'),
      h('p', { class: 'punch' }, `${BASIS[house.basis].did} `, h('b', {}, money(house.purchasePrice)), ` in ${monthYear(house.purchaseDate)}${house.soldDate ? `, then sold in ${monthYear(house.soldDate)}` : ''}. Listed ${held(v.monthsHeld)} later, ${since < 0 ? 'down' : 'up'} ${money(Math.abs(since))}.`),
      house.basis === 'sale' ? null : h('p', { class: 'dim' }, house.soldDate ? 'The sale price isn\'t public, so this uses the last list price before the sale.' : 'No recent sale price is public for this house.'),
      h('div', { class: 'facts' },
        sales.length > 0 && h('dl', {}, h('dt', {}, 'Sales on record'), ...sales.map((p) => h('dd', {}, `${money(p.price)}, ${monthYear(p.date)}`))),
        taxes.length ? h('dl', {}, h('dt', {}, 'Tax-assessed value'), taxes.slice(-4).map((t) => h('dd', {}, `${money(t.price)} in ${t.date.slice(0, 4)}`))) : null,
        h('dl', {}, h('dt', {}, 'List prices'), asks.map((p) => h('dd', {}, `${money(p.price)}, ${monthYear(p.date)}`)),
          asks.at(-1)?.price !== house.askPrice ? h('dd', {}, `${money(house.askPrice)} now`) : null, house.mls ? h('dd', { class: 'dim' }, `via ${house.mls}`) : null))),
    work,
    h('section', { class: 'history' }, h('h2', {}, 'Price history'), priceChart(house)),
    h('section', { class: 'should' }, h('h2', {}, 'At 4% a year'),
      h('p', { class: 'answer' }, money(v.reality)),
      h('p', {}, `At 3%: ${money(v.low)}. At 5%: ${money(v.high)}.`),
      v.catchUpYear > new Date().getUTCFullYear() ? h('p', { class: 'punch' }, 'Reaches the asking price in ', h('b', {}, String(v.catchUpYear)), '.') : null),
    h('section', { class: 'talk' }, h('h2', {}, 'Comments'), form, thread),
    h('p', { class: 'dim foot' }, `Numbers last updated ${monthYear(house.updatedAt)}. `, reportButton('houses', house.id, 'Report a problem')));
  return { title: house.address, cls: 'over', nodes: [h('div', { class: 'corner' }, shot.toggle, back), sheet],
    ready(flew) { if (flew) sheet.classList.add('rise'); shot.ready(flew); } };
}

/** Early 2020 to now: this house, the Boise area, and 4% a year. */
function sinceCovid(house) {
  const v = house.verdict; const { kind, from, date, price } = v.start;
  const rows = [['realty', 'This house', v.rise], ['area', 'Boise area', v.market], ['reality', '4% a year', (v.reality / price - 1) * 100]].filter((r) => r[2] != null);
  const most = Math.max(...rows.map((r) => r[2]), 1);
  return h('section', { class: 'covid' }, h('h2', {}, 'Since before Covid'),
    h('p', { class: 'punch' }, h('b', {}, money(price)), kind === 'estimate' ? ' in early 2020 (estimate). ' : ` in ${monthYear(date)}, assessed by the county. `, 'Asking ', h('b', {}, money(house.askPrice)), ' now.'),
    rows.map(([cls, name, pct]) => h('div', { class: `duel ${cls}` }, h('span', {}, name), h('b', {}, tag(pct)), h('i', { vars: { '--w': `${(Math.max(pct, 0) / most) * 100}%` } }))),
    kind === 'estimate' ? h('p', { class: 'dim' }, `The estimate takes the county's ${from.date.slice(0, 4)} assessment of ${money(from.price)} and moves it back to early 2020 using Boise-area price changes. It can't see remodels or additions, and this house may have been worth more or less. `,
      h('a', { href: '/math', 'data-link': true }, 'How it works')) : null);
}

function remembered() { try { return localStorage.getItem('name') ?? ''; } catch { return ''; } }

function reportButton(kind, id, label = 'Report') {
  const b = h('button', { type: 'button', class: 'link', onclick: async () => {
    try { await api(`/${kind}/${id}/report`, {}); b.textContent = 'Reported'; b.disabled = true; } catch (e) { b.textContent = e.message; }
  } }, label);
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
      await api('/houses', { ...Object.fromEntries(f), improvements: f.getAll('improvements'), photo: await shrink(f.get('photo')) });
      form.replaceWith(h('div', { class: 'done' }, h('h2', {}, 'Sent'), h('p', {}, 'It goes up once the numbers are checked.'), h('a', { href: '/', 'data-link': true, class: 'btn' }, 'Back to the houses')));
    } catch (e2) { err.textContent = e2.message; btn.disabled = false; }
  } },
  h('fieldset', {}, h('legend', {}, 'Where it is'), h('div', { class: 'grid' },
    field('address', 'Street address', { class: 'wide', maxlength: 100 }), field('city', 'City', { maxlength: 60 }), field('state', 'State', { maxlength: 2, placeholder: 'AZ' }), field('zip', 'ZIP code', { maxlength: 10, inputmode: 'numeric' }))),
  h('fieldset', {}, h('legend', {}, 'The money'), h('div', { class: 'grid' },
    h('label', { }, 'Starting price is a', h('select', { name: 'basis' }, [['sale', 'Sale price'], ['list', 'Past list price'], ['assessed', 'Tax-assessed value']].map(([v, t]) => h('option', { value: v }, t)))), h('span'),
    field('purchasePrice', 'Starting price ($)', num(10000)), field('purchaseDate', 'Starting date', { type: 'date' }),
    field('askPrice', 'They\'re asking ($)', num(10000)), field('listedDate', 'Listed on', { type: 'date' }),
    field('assessed', 'Tax-assessed value ($, optional)', { ...num(1000), required: false }),
    field('link', 'Link to the listing or county record', { type: 'url', placeholder: 'https://' }))),
  h('fieldset', {}, h('legend', {}, 'The house (optional)'), h('div', { class: 'grid' },
    field('beds', 'Beds', { ...num(0), required: false }), field('baths', 'Baths', { ...num(0), step: 0.5, required: false }),
    field('sqft', 'Square feet', { ...num(100), required: false }), field('yearBuilt', 'Year built', { ...num(1600), required: false }))),
  h('fieldset', {}, h('legend', {}, 'What they did to it'), h('div', { class: 'tags' }, catalog.map((c) =>
    h('label', { class: 'tag' }, h('input', { type: 'checkbox', name: 'improvements', value: c.key }), c.name)))),
  h('fieldset', {}, h('legend', {}, 'Photo (optional)'), photoFields()),
  err, h('button', { class: 'btn' }, 'Send it in'));
  return { title: 'Post a house', cls: 'page narrow', nodes: [h('h1', {}, 'Post a house'), form] };
}

const photoFields = () => h('div', { class: 'grid' },
  h('label', {}, 'Photo', h('input', { type: 'file', name: 'photo', accept: 'image/*' })),
  h('label', {}, 'Who took it', h('input', { name: 'credit', maxlength: 80 })));

/** Shrink a photo and re-save it as JPEG. This also removes the location phones store in photos. */
async function shrink(file) {
  if (!file?.size) return null;
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('That file isn\'t a photo this browser can read.'); }
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = h('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

// --- the math ------------------------------------------------------------------------
function mathPage() {
  const sec = (t, ...ps) => h('section', {}, h('h2', {}, t), ...ps.map((p) => h('p', {}, p)));
  return { title: 'The math', cls: 'page narrow', nodes: [h('h1', {}, 'The math'),
    sec('Reality', 'The starting price, grown 4% a year to today. The shaded band on each graph is 3% to 5%.'),
    sec('Realty', 'The asking price.'),
    sec('Starting price', 'Boise-area houses start in early 2020, right before Covid. If the county\'s 2019 or 2020 tax assessment is on file, the site uses it.',
      'If not, the number is an estimate, and it says so. It takes the earliest assessment after 2020 and moves it back using the change in Boise-area prices. For example, prices there rose 53% from early 2020 to early 2024, so a house assessed at $459,000 in 2024 gets a 2020 estimate of $301,000.',
      h('span', {}, 'The price changes come from the ', h('a', { href: 'https://fred.stlouisfed.org/series/ATNHPIUS14260Q', target: '_blank', rel: 'noopener noreferrer' }, 'federal house price index for Boise'), '. An estimate assumes the house moved with the area. It can\'t see a remodel, an addition or a rezoning.'),
      'Houses elsewhere, and houses built in 2020 or later, start from the last sale, list price or assessment. Each page says which.'),
    sec('Cost of the work', 'Each improvement has an estimated cost for an average house. The amount over reality is split across the work in proportion to cost.'),
    sec('Limits', 'Local markets move faster or slower than 4%, and hidden repairs may not show up here. These are not appraisals.')] };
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
        x.photo ? h('img', { class: 'art photo', src: x.photo, alt: '' }) : null, x.photo ? h('p', { class: 'dim' }, `Photo: ${x.photoCredit}`) : null,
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
  const aimed = h('p', { role: 'status' });
  const aim = async (e, instead) => {
    e.preventDefault();
    const form = e.target.closest('form');
    const f = new FormData(form);
    try {
      const camera = instead ?? readStreetLink(f.get('link'));
      if (!camera) throw new Error('That isn\'t a full Street View link. Copy it from the address bar, not the Share button.');
      if (!f.get('id')) throw new Error('Add the house number.');
      await api(`/admin/houses/${f.get('id')}/camera`, camera, auth());
      fill(aimed, instead?.off ? 'Showing the drawing. ' : instead ? 'Back to Google\'s own angle. ' : 'Saved. ', h('a', { href: `/house/${f.get('id')}`, 'data-link': true }, 'See the house'));
    } catch (e2) { aimed.textContent = e2.message; }
  };
  return { title: 'Admin', cls: 'page narrow', nodes: [h('h1', {}, 'Admin'),
    h('form', { class: 'say', onsubmit: (e) => { e.preventDefault(); load(); } }, h('label', {}, 'Admin password', pass), err, h('button', { class: 'btn' }, 'Open the queue')), out,
    h('h2', {}, 'Add a photo to a house'), h('form', { class: 'say', onsubmit: async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await api(`/admin/houses/${f.get('id')}/photo`, { photo: await shrink(f.get('photo')), credit: f.get('credit') }, auth());
        e.target.reset(); err.textContent = 'Photo saved.';
      } catch (e2) { err.textContent = e2.message; }
    } }, h('label', {}, 'House number (the number in its page address)', h('input', { name: 'id', type: 'number', min: 1, required: true })), photoFields(), h('button', { class: 'btn' }, 'Save photo')),
    h('h2', {}, 'Aim the Street View camera'),
    h('p', {}, 'Open the house in Google Street View on a computer, turn and zoom until it looks right, then copy the link from the address bar.'),
    h('form', { class: 'say', onsubmit: (e) => aim(e) },
      h('label', {}, 'House number (the number in its page address)', h('input', { name: 'id', type: 'number', min: 1, required: true })),
      h('label', {}, 'Street View link', h('input', { name: 'link', autocomplete: 'off' })), aimed,
      h('div', { class: 'pair' }, h('button', { class: 'btn' }, 'Save camera'), h('button', { type: 'button', class: 'btn ghost', onclick: (e) => aim(e, { reset: true }) }, 'Use Google\'s angle'),
        h('button', { type: 'button', class: 'btn ghost', onclick: (e) => aim(e, { off: true }) }, 'Use the drawing')))] };
}

function lost() {
  return { title: 'Not found', cls: 'page', nodes: [h('h1', {}, 'Nothing at this address'), h('a', { href: '/', 'data-link': true }, 'Back to the houses')] };
}

go(); // last, so everything above is ready
