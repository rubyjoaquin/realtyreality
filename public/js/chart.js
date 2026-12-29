// Realty (what was paid, then asked) against Reality (4% a year, with the 3-5% range around it).
import { h, s, money, short, monthYear } from './dom.js';
import { grow, yearsBetween, RATE_LOW, RATE_HIGH } from './math.js';

/** The card-sized graph: starting price to today, asking price against 4% a year. */
export function sparkline(house) {
  const from = house.purchasePrice; const { reality } = house.verdict; const ask = house.askPrice;
  const all = [from, reality, ask];
  const low = Math.min(...all); const span = Math.max(...all) - low || 1;
  const y = (v) => 158 - ((v - low) / span) * 104;
  const x0 = 24; const x1 = 296;
  const over = ask > reality;
  const text = (x, yy, anchor, t) => s('text', { x, y: yy, 'text-anchor': anchor, class: 'tick' }, t);
  return s('svg', { viewBox: '0 0 320 200', class: 'art spark', role: 'img',
    'aria-label': `Graph: ${money(from)} in ${monthYear(house.purchaseDate)}. Asking ${money(ask)}, against ${money(reality)} at 4% a year.` },
  [54, 106, 158].map((gy) => s('line', { x1: x0, x2: x1, y1: gy, y2: gy, class: 'grid' })),
  s('path', { d: `M${x0} ${y(from)}L${x1} ${y(ask)}V${y(reality)}Z`, class: over ? 'gap over' : 'gap' }),
  s('path', { d: `M${x0} ${y(from)}L${x1} ${y(reality)}`, class: 'line reality' }),
  s('path', { d: `M${x0} ${y(from)}L${x1} ${y(ask)}`, class: 'line realty' }),
  s('circle', { cx: x1, cy: y(reality), r: 5, class: 'dot reality' }), s('circle', { cx: x1, cy: y(ask), r: 5, class: 'dot realty' }),
  text(x0, 184, 'start', `${monthYear(house.purchaseDate)}, ${short(from)}`), text(x1, 184, 'end', 'Today'));
}

const DAY = 864e5;
const M = { top: 26, right: 96, bottom: 30, left: 52 };

export function priceChart(house) {
  const bought = Date.parse(house.purchaseDate);
  const now = Math.max(Date.now(), Date.parse(house.listedDate));
  const start = bought - Math.min(Math.max(now - bought, 540 * DAY), 3650 * DAY) * 0.6;
  const at = (t, rate) => grow(house.purchasePrice, yearsBetween(house.purchaseDate, new Date(t)), rate);

  const points = [
    ...house.prices.filter((p) => p.kind !== 'assessed').map((p) => ({ t: Date.parse(p.date), v: p.price, kind: p.kind })),
    ...(house.basis === 'assessed' ? [{ t: bought, v: house.purchasePrice, kind: 'start' }] : []),
    { t: now, v: house.askPrice, kind: 'ask' },
  ].filter((p) => p.t >= start && p.t <= now).sort((a, b) => a.t - b.t);
  const assessed = house.prices.filter((p) => p.kind === 'assessed').map((p) => ({ t: Date.parse(p.date), v: p.price })).filter((p) => p.t >= start && p.t <= now);

  const rough = Math.max(...points.map((p) => p.v), at(now, RATE_HIGH), ...assessed.map((p) => p.v)) * 1.05;
  const mag = 10 ** Math.floor(Math.log10(rough / 4));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => rough / k <= 5);
  const top = Math.ceil(rough / step) * step;

  const holder = h('div', { class: 'chart' });
  const tip = h('div', { class: 'tip', hidden: true });
  const plot = h('div', { class: 'plot', tabindex: 0, role: 'group', 'aria-label': 'Price chart. Use the left and right arrow keys to read values.' }, tip);
  const key = (cls, label) => h('span', {}, h('i', { class: `key ${cls}` }), label);
  holder.append(
    h('div', { class: 'legend' }, key('realty', 'Realty: asking price'), key('reality', 'Reality: 4% a year'),
      key('range', '3–5% a year'), assessed.length ? key('assessed', 'Tax-assessed value') : null),
    plot, table());

  let W = 0;
  const draw = () => {
    const width = Math.round(plot.clientWidth);
    if (!width || width === W) return;
    W = width;
    const H = W < 560 ? 280 : 360;
    const right = W < 560 ? 74 : M.right;
    const x = (t) => M.left + ((t - start) / (now - start)) * (W - M.left - right);
    const y = (v) => H - M.bottom - (v / top) * (H - M.top - M.bottom);
    const line = (ps) => ps.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
    const curve = (rate) => Array.from({ length: 41 }, (_, i) => { const t = bought + ((now - bought) * i) / 40; return { t, v: at(t, rate) }; });

    const svg = s('svg', { width: W, height: H, 'aria-hidden': 'true' });
    for (let v = 0; v <= top + 1; v += step) {
      svg.append(s('line', { x1: M.left, x2: W - right, y1: y(v), y2: y(v), class: v ? 'grid' : 'axis' }),
        s('text', { x: M.left - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'tick' }, v ? short(v) : '$0'));
    }
    // Date ticks: years for long holds, months for quick flips.
    const room = Math.max(2, Math.floor((W - M.left - right) / 76));
    const span = Math.ceil((now - start) / (30.44 * DAY));
    const every = [1, 2, 3, 6, 12, 24, 36, 60, 120].find((k) => span / k <= room) ?? 240;
    const first = new Date(start);
    for (let i = Math.ceil((first.getUTCFullYear() * 12 + first.getUTCMonth() + 1) / every) * every; ; i += every) {
      const t = Date.UTC(Math.floor(i / 12), i % 12, 1);
      if (t > now) break;
      svg.append(s('text', { x: x(t), y: H - 8, 'text-anchor': 'middle', class: 'tick' }, every >= 12 ? String(Math.floor(i / 12)) : monthYear(t)));
    }

    svg.append(
      s('path', { d: `${line(curve(RATE_HIGH))}${line(curve(RATE_LOW).reverse()).replace('M', 'L')}Z`, class: 'range' }),
      ...assessed.map((p) => s('circle', { cx: x(p.t), cy: y(p.v), r: 4, class: 'assessed' })),
      s('path', { d: line(curve()), class: 'line reality' }),
      s('path', { d: line(points), class: 'line realty' }),
      s('circle', { cx: x(now), cy: y(at(now)), r: 5, class: 'dot reality' }),
      ...points.map((p) => s('circle', { cx: x(p.t), cy: y(p.v), r: 5, class: 'dot realty' })));

    // Purchase label, then the two end labels, pushed apart if the prices nearly agree.
    const tight = x(bought) - M.left < 100;
    svg.append(s('text', { x: x(bought) - (tight ? 0 : 4), y: y(house.purchasePrice) + (tight ? 21 : -12), 'text-anchor': tight ? 'middle' : 'end', class: 'label' }, `${{ sale: 'Bought', list: 'Listed', assessed: 'Assessed' }[house.basis]} ${short(house.purchasePrice)}`));
    const ends = [['Realty', house.askPrice], ['Reality', at(now)]].map(([name, v]) => ({ name, v, y: y(v) })).sort((a, b) => a.y - b.y);
    const gap = 34 - (ends[1].y - ends[0].y);
    if (gap > 0) { ends[0].y -= gap / 2; ends[1].y += gap / 2; }
    for (const e of ends) {
      svg.append(s('text', { x: W - right + 12, y: e.y - 1, class: 'label' }, e.name),
        s('text', { x: W - right + 12, y: e.y + 15, class: 'label big' }, short(e.v)));
    }

    const cross = s('line', { y1: M.top, y2: H - M.bottom, class: 'cross', visibility: 'hidden' });
    svg.append(cross);
    plot.querySelector('svg')?.remove();
    plot.prepend(svg);

    // Crosshair: snaps to the nearest month.
    const months = Math.max(1, Math.round((now - start) / (30.44 * DAY)));
    let m = months;
    const show = (i) => {
      m = Math.min(months, Math.max(0, i));
      const t = start + ((now - start) * m) / months;
      const last = points.filter((p) => p.t <= t + 15 * DAY).at(-1);
      const tax = assessed.filter((p) => p.t <= t).at(-1);
      const rows = [
        last && ['realty', money(last.v), { ask: 'Asking', sale: 'Last sold for', start: 'Assessed' }[last.kind]],
        t >= bought - 15 * DAY && ['reality', money(at(t)), '4% a year'],
        t >= bought - 15 * DAY && ['range', `${short(at(t, RATE_LOW))}–${short(at(t, RATE_HIGH))}`, '3–5% range'],
        tax && ['assessed', money(tax.v), 'Tax-assessed'],
      ].filter(Boolean);
      tip.replaceChildren(h('div', { class: 'when' }, monthYear(t)),
        ...rows.map(([c, v, l]) => h('div', {}, h('i', { class: `key ${c}` }), h('b', {}, v), ' ', l)));
      tip.hidden = false;
      const px = x(t);
      cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
      const w = tip.offsetWidth;
      tip.style.left = `${Math.max(0, px + 14 + w > W ? px - w - 14 : px + 14)}px`;
    };
    const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
    plot.onpointermove = (e) => {
      const px = e.clientX - plot.getBoundingClientRect().left;
      show(Math.round(((px - M.left) / (W - M.left - right)) * months));
    };
    plot.onpointerleave = hide;
    plot.onfocus = () => { if (plot.matches(':focus-visible')) show(m); };
    plot.onblur = hide;
    plot.onkeydown = (e) => {
      const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (d) { e.preventDefault(); show(m + d); }
    };
  };
  new ResizeObserver(draw).observe(plot);
  return holder;

  function table() {
    const names = { sale: 'Sold', ask: 'Listed', assessed: 'Tax-assessed' };
    return h('details', {}, h('summary', {}, 'See the numbers as a table'),
      h('div', { class: 'scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, ...['Date', 'What happened', 'Price', '4% a year says'].map((t) => h('th', {}, t)))),
        h('tbody', {}, house.prices.map((p) => h('tr', {}, h('td', {}, monthYear(p.date)), h('td', {}, names[p.kind]),
          h('td', {}, money(p.price)), h('td', {}, p.date >= house.purchaseDate ? money(at(Date.parse(p.date))) : '–'))),
        h('tr', {}, h('td', {}, 'Today'), h('td', {}, 'Asking'), h('td', {}, money(house.askPrice)), h('td', {}, money(at(now)))))))
    );
  }
}
