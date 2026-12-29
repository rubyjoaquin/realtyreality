// Draws a house twice: the way somebody lived in it, and the way a flipper left it.
// Drawings stand in for listing photos, which belong to the photographers who took them.
import { s, h } from './dom.js';

const LIVED = [
  { wall: '#e9b84a', trim: '#fff6e0', roof: '#8a4b34', door: '#00897b', bloom: '#d9431e' },
  { wall: '#7fb7a6', trim: '#fdf8ea', roof: '#6b4a3d', door: '#d98a1e', bloom: '#e8729a' },
  { wall: '#d98468', trim: '#fff1e4', roof: '#4f5b52', door: '#24576b', bloom: '#f2c230' },
  { wall: '#8fb4d6', trim: '#ffffff', roof: '#84503d', door: '#c23b2a', bloom: '#f2c230' },
  { wall: '#c8cf7a', trim: '#fffbe6', roof: '#7a5138', door: '#7b3f61', bloom: '#d9431e' },
];
const FLIPPED = { wall: '#8f9499', trim: '#26282b', roof: '#3c3f43', door: '#1b1c1e' };

const r = (x, y, width, height, fill, extra) => s('rect', { x, y, width, height, fill, ...extra });
const p = (d, fill, extra) => s('path', { d, fill, ...extra });

function windowAt(x, y, w, ht, c, flipped) {
  return [
    r(x - 4, y - 4, w + 8, ht + 8, c.trim), r(x, y, w, ht, flipped ? '#d5dadd' : '#fbe7a8'),
    flipped ? null : [r(x + w / 2 - 1.5, y, 3, ht, c.trim), r(x, y + ht / 2 - 1.5, w, 3, c.trim),
      r(x - 15, y - 4, 9, ht + 8, c.door), r(x + w + 6, y - 4, 9, ht + 8, c.door)],
  ];
}

function shell(kind, c, flipped) {
  if (kind === 0) { // ranch
    return [r(96, 150, 288, 90, c.wall), p('M80 152 L126 98 H354 L400 152Z', c.roof),
      windowAt(130, 172, 52, 34, c, flipped), windowAt(302, 172, 52, 34, c, flipped), door(222, 172, 34, 68, c, flipped)];
  }
  if (kind === 1) { // two storey
    return [r(140, 104, 200, 136, c.wall), p('M124 106 L240 44 L356 106Z', c.roof),
      windowAt(170, 122, 36, 32, c, flipped), windowAt(274, 122, 36, 32, c, flipped),
      windowAt(170, 184, 36, 32, c, flipped), windowAt(274, 184, 36, 32, c, flipped), door(224, 176, 32, 64, c, flipped)];
  }
  return [r(116, 142, 248, 98, c.wall), p('M100 144 L240 66 L380 144Z', c.roof), // bungalow
    r(150, 152, 11, 88, c.trim), r(319, 152, 11, 88, c.trim), r(140, 142, 200, 11, c.trim),
    windowAt(182, 174, 28, 34, c, flipped), windowAt(284, 174, 28, 34, c, flipped), door(228, 172, 32, 68, c, flipped)];
}

function door(x, y, w, ht, c, flipped) {
  return [r(x - 4, y - 4, w + 8, ht + 4, c.trim), r(x, y, w, ht, c.door),
    flipped ? [8, 22, 36, 50].map((d) => r(x + 7, y + d, w - 14, 6, '#d5dadd'))
      : [s('circle', { cx: x + w / 2, cy: y + 17, r: 7, fill: '#fbe7a8' }), s('circle', { cx: x + w - 6, cy: y + 38, r: 2.5, fill: '#f2c230' })]];
}

function scene(id, flipped) {
  const c = flipped ? FLIPPED : LIVED[id % LIVED.length];
  const kind = id % 3;
  return s('g', {},
    r(0, 0, 480, 300, flipped ? '#dde1e3' : '#cfe8ee'),
    flipped ? null : s('circle', { cx: 60, cy: 54, r: 22, fill: '#f7d25c' }),
    r(0, 236, 480, 64, flipped ? '#bdbab4' : '#8cb35f'),
    flipped ? null : [ // the tree they removed
      r(418, 168, 14, 74, '#7a5a3f'), s('circle', { cx: 425, cy: 132, r: 46, fill: '#4f8a4b' }), s('circle', { cx: 396, cy: 158, r: 28, fill: '#5f9a55' })],
    shell(kind, c, flipped),
    p('M222 240 H258 L276 300 H204Z', flipped ? '#9b9c9d' : '#d8c6a4'),
    flipped
      ? [ // the one grass
        ...[-16, -9, -3, 4, 10, 17].map((dx) => s('path', { d: `M418 262 Q${418 + dx / 2} 236 ${418 + dx} 218`, stroke: '#6d6b52', 'stroke-width': 3, fill: 'none', 'stroke-linecap': 'round' })),
        ...[30, 74, 122, 168, 322, 366, 452].map((x, i) => s('ellipse', { cx: x, cy: 262 + (i % 3) * 11, rx: 11, ry: 5, fill: '#a5a29b' }))]
      : [60, 84, 110, 136, 162, 320, 346, 372].map((x, i) => [
        s('path', { d: `M${x} 254 v-13`, stroke: '#4f8a4b', 'stroke-width': 3 }), s('circle', { cx: x, cy: 238 + (i % 2) * 3, r: 6, fill: c.bloom })]),
  );
}

/** A street of houses. Every third one has been flipped. Sky and lawn colors come from the stylesheet. */
export function streetscape() {
  const tree = (x, k) => s('g', { transform: `translate(${x} 232) scale(${k})` }, r(-7, -74, 14, 74, '#7a5a3f'),
    s('circle', { cx: 0, cy: -104, r: 46, fill: '#3f8f5a' }), s('circle', { cx: -28, cy: -78, r: 28, fill: '#55a568' }));
  const cloud = (x, y, k) => p('M0 0h120a24 24 0 0 0-8-46 38 38 0 0 0-70-10A28 28 0 0 0 0 0z', '#fff', { transform: `translate(${x} ${y}) scale(${k})`, opacity: 0.9 });
  const homes = Array.from({ length: 10 }, (_, i) => {
    const flipped = i % 3 === 2;
    return s('g', { transform: `translate(${i * 262 - 60} 71) scale(.68)` }, shell((i * 2 + 1) % 3, flipped ? FLIPPED : LIVED[(i * 3) % LIVED.length], flipped));
  });
  return s('svg', { viewBox: '0 0 2500 260', preserveAspectRatio: 'xMidYMax slice', class: 'streetscape', 'aria-hidden': 'true' },
    s('circle', { cx: 1545, cy: 48, r: 26, fill: '#ffc83d' }), cloud(420, 70, 0.8), cloud(980, 52, 0.6), cloud(1290, 78, 0.7), cloud(1900, 60, 0.9),
    p('M0 200 Q300 110 640 180 T1240 170 T1880 175 T2500 160 V260 H0Z', '#9ed3b0'),
    r(0, 226, 2500, 34, '#6db56f'),
    [0, 1, 3, 4, 6, 7, 9].map((i) => tree(i * 262 + 235, 0.62 + (i % 3) * 0.12)), homes);
}

let n = 0;
/** One drawing, split down the middle: lived-in on the left, flipped on the right. Only quick flips get the split. */
export function houseArt(id, { slider = false, flipped = true } = {}) {
  if (!flipped) return s('svg', { viewBox: '0 0 480 300', class: 'art', role: 'img', 'aria-label': 'Drawing of a colorful house with a tree and flowers' }, scene(id, false));
  const clip = `clip${++n}`;
  const cut = s('rect', { x: 240, y: 0, width: 240, height: 300 });
  const line = s('rect', { x: 238.5, y: 0, width: 3, height: 300, fill: '#fff' });
  const svg = s('svg', { viewBox: '0 0 480 300', class: 'art', role: 'img', 'aria-label': 'Drawing of a house, colorful on the left and flipper gray on the right' },
    s('clipPath', { id: clip }, cut), scene(id, false), s('g', { 'clip-path': `url(#${clip})` }, scene(id, true)), line);
  if (!slider) return svg;
  const move = (e) => {
    const x = 480 * (e.target.value / 100);
    cut.setAttribute('x', x); cut.setAttribute('width', 480 - x); line.setAttribute('x', x - 1.5);
  };
  return h('div', { class: 'art-slider' }, svg,
    h('span', { class: 'art-tag left' }, 'Before'), h('span', { class: 'art-tag right' }, 'After'),
    h('input', { type: 'range', min: 0, max: 100, value: 50, 'aria-label': 'Slide between before and after', oninput: move }));
}
