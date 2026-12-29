// The one map on the site. The front page borrows it for "Show map", and a listing opens by flying it down to
// the house. Behind a listing it sits on #stage, in front of a plain roofline.
import { h } from './dom.js';
import { streetscape } from './house-art.js';

const HOUSE_ZOOM = 17;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

export const mapEl = h('div', { id: 'map', 'aria-label': 'Map of houses' });
const stage = h('div', { id: 'stage', hidden: true }, h('div', { class: 'strip' }, streetscape()));
document.body.prepend(stage);

export const heat = (pct) => (pct > 50 ? 'hot' : pct > 5 ? 'warm' : 'cool');
export const tag = (pct) => `${Math.round(pct) > 0 ? '+' : ''}${Math.round(pct) || 0}%`;
export const placed = (x) => x?.lat != null && x.lng != null;

let map; let pins;
/** Put the map inside `parent`. False if Leaflet didn't load. */
export function placeMap(parent, corner = 'bottomright') {
  if (!window.L) return false;
  if (mapEl.parentNode !== parent) parent.append(mapEl);
  if (!map) {
    // The map scrolls with the page, so the wheel and one finger move the page. Zoom with the buttons or two fingers.
    map = L.map(mapEl, { scrollWheelZoom: false, dragging: !matchMedia('(pointer: coarse)').matches }).setView([39.5, -98.35], 4);
    map.attributionControl.setPrefix(false);
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    // OpenStreetMap's servers are free and shared, so a flight only loads every other zoom level.
    Object.defineProperty(tiles.options, 'updateWhenZooming', { get: () => Math.round(map.getZoom()) % 2 === 1 });
    pins = L.layerGroup().addTo(map);
  }
  map.attributionControl.setPosition(corner);
  map.invalidateSize({ pan: false });
  return true;
}

/** Draw a pin per house. `here` is the open listing; `on` handles clicks and hovers. */
export function drawPins(houses, { here, on } = {}) {
  pins.clearLayers();
  for (const x of houses.filter(placed)) {
    const pct = x.verdict.overPct;
    const mark = L.marker([x.lat, x.lng], { title: x.address, alt: x.address, riseOnHover: true, interactive: !!on, keyboard: !!on,
      zIndexOffset: x.id === here ? 1000 : 0,
      icon: L.divIcon({ className: x.id === here ? 'pin here' : 'pin', html: h('span', { class: heat(pct) }, tag(pct)), iconSize: [56, 28], iconAnchor: [28, 35] }) });
    if (on) for (const type of ['click', 'mouseover', 'mouseout']) mark.on(type, () => on(type, x));
    mark.addTo(pins);
  }
}

export function fitAll(houses) {
  const spots = houses.filter(placed).map((x) => [x.lat, x.lng]);
  if (spots.length) map.fitBounds(spots, { padding: [45, 45], maxZoom: 14, animate: false });
}

/** Center the house in the strip of stage that shows above the listing. */
function aim(house) {
  const strip = stage.querySelector('.strip').getBoundingClientRect();
  const middle = strip.top + strip.height * 0.62;
  const at = map.project([house.lat, house.lng], HOUSE_ZOOM).add([0, map.getSize().y / 2 - middle]);
  return map.unproject(at, HOUSE_ZOOM);
}

export const scenery = {
  map(house, houses = [house]) {
    stage.hidden = false;
    if (!placed(house) || !placeMap(stage, 'topleft')) return false;
    drawPins(houses, { here: house.id });
    map.setView(aim(house), HOUSE_ZOOM, { animate: false });
    stage.classList.add('mapped');
    return true;
  },
  /** Fade the map away and show the plain roofline. Resolves once the map is completely gone. */
  async paint() {
    stage.hidden = false;
    if (!stage.classList.contains('mapped')) return;
    stage.classList.remove('mapped');
    await wait(calm() ? 0 : 450);
  },
  /** Fly down to this house, from where the map already was if it was open, or else from a view of every house. */
  async fly(house, houses, wasOpen) {
    if (calm()) return this.map(house, houses);
    stage.hidden = false;
    if (!placed(house) || !placeMap(stage, 'topleft')) return false;
    stage.classList.add('mapped');
    drawPins(houses, { here: house.id });
    if (!wasOpen) fitAll(houses);
    await wait(wasOpen ? 50 : 350); // a beat to see where it is
    await new Promise((done) => {
      map.once('moveend', done);
      setTimeout(done, 2800); // background tabs pause animation
      map.flyTo(aim(house), HOUSE_ZOOM, { duration: 1.7, easeLinearity: 0.2 });
    });
    return true;
  },
  leave() { map?.stop(); stage.hidden = true; stage.classList.remove('mapped'); },
};
