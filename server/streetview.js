// Curbside photos from Google Street View. The key stays on the server: the browser asks us, we ask Google.
// Google's terms don't allow saving its images, so nothing here is stored.
const API = 'https://maps.googleapis.com/maps/api/streetview';
const TOO_FAR = 150; // meters between the camera and the house before we assume it's the wrong place

// A camera set in /admin wins: stand here, face this way. Otherwise Google finds the address and picks the angle.
const where = (h) => (h.camera ? `${h.camera.lat},${h.camera.lng}` : `${h.address}, ${h.city}, ${h.state} ${h.zip}`);

function meters(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(x, b.lat - a.lat) * rad * 6_371_000;
}

/** Compass direction from a to b, 0 to 360. */
export function bearing(a, b) {
  const rad = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lng - a.lng) * rad);
  return Math.round(((Math.atan2(y, x) / rad) + 360) % 360);
}

export function streetView(key, fetchFn = (...a) => fetch(...a)) {
  // Errors never include the address we called, because the key is in it.
  async function ask(path, house, extra = {}) {
    const q = new URLSearchParams({ location: where(house), source: 'outdoor', key, ...extra });
    try { return await fetchFn(`${API}${path}?${q}`); } catch { throw new Error('Could not reach Google Street View.'); }
  }
  return {
    /** Is there a photo, and when was it taken? Null if there isn't one near the house. */
    async find(house) {
      const res = await ask('/metadata', house);
      const m = res.ok ? await res.json() : { status: `HTTP ${res.status}` };
      if (m.status === 'ZERO_RESULTS' || m.status === 'NOT_FOUND') return null;
      if (m.status !== 'OK') throw new Error(`Google Street View said ${m.status}.`);
      if (house.lat != null && m.location && meters(house, m.location) > TOO_FAR) return null;
      return { date: m.date ?? null, credit: m.copyright ?? '© Google', spot: m.location ?? null };
    },
    /** The photo itself. Google points the camera at the address. */
    async image(house) {
      const { heading, pitch, fov } = house.camera ?? {};
      const res = await ask('', house, { size: '640x400', return_error_code: 'true', ...(house.camera && { heading, pitch, fov }) });
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || !type.startsWith('image/')) throw new Error(`Google Street View said HTTP ${res.status}.`);
      return { type, bytes: await res.arrayBuffer(), cache: 'private, no-store' };
    },
  };
}
