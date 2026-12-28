// Ada County, Idaho publishes this year's assessed values as open data. No key needed.
const URL_ = 'https://services2.arcgis.com/dgGjZc6xAH5m5JyP/arcgis/rest/services/Parcels/FeatureServer/5/query';

/** The current assessed value for a parcel, or null. Asks only for the year and value, never owner details. */
export async function assessedNow(parcel, fetchFn = fetch) {
  if (!/^[A-Z0-9]{5,20}$/.test(parcel ?? '')) return null;
  const q = new URLSearchParams({ where: `PARCEL='${parcel}'`, outFields: 'PROPYEAR,TOTALVALUE', returnGeometry: 'false', f: 'json' });
  const res = await fetchFn(`${URL_}?${q}`, { signal: AbortSignal.timeout(20_000) });
  const a = res.ok ? (await res.json()).features?.[0]?.attributes : null;
  return a?.TOTALVALUE > 0 ? { kind: 'assessed', date: `${a.PROPYEAR}-01-01`, price: Math.round(a.TOTALVALUE) } : null;
}
