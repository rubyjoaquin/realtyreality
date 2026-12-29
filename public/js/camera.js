/** Read the camera out of a Google Street View link: ...maps/@43.57,-116.38,3a,75y,210.5h,90t/... Null if it isn't one. */
export function readStreetLink(link) {
  const m = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),3a,([^/]*)/.exec(link);
  if (!m) return null;
  const get = (unit) => { const v = new RegExp(`(?:^|,)(-?\\d+(?:\\.\\d+)?)${unit}(?:,|$)`).exec(m[3]); return v ? Number(v[1]) : null; };
  const tilt = get('t') ?? 90; // Google's links call level 90; its photo service calls level 0
  return { lat: Number(m[1]), lng: Number(m[2]), heading: get('h') ?? 0,
    pitch: Math.max(-90, Math.min(90, Math.round(tilt - 90))), fov: Math.max(10, Math.min(120, Math.round(get('y') ?? 90))) };
}
