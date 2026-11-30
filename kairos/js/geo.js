// Location engine for the map: place text → coordinates, travel times, routes.
// Lookups: built-in TUM rooms → NavigaTUM (nav.tum.de) → OpenStreetMap Nominatim.
// Routes: OSM routing servers (routing.openstreetmap.de); without them, distance-based estimates.

export const MODES = {
  walk: { label: 'Walk', icon: 'walk', profile: 'routed-foot', mpm: 80, detour: 1.3, gmaps: 'walking', apple: 'w' },
  bike: { label: 'Bike', icon: 'bike', profile: 'routed-bike', mpm: 260, detour: 1.25, gmaps: 'bicycling', apple: 'w' },
  transit: { label: 'Transit', icon: 'bus', profile: null, mpm: 400, detour: 1.45, extra: 8, gmaps: 'transit', apple: 'r' },
  car: { label: 'Car', icon: 'car', profile: 'routed-car', mpm: 500, detour: 1.35, extra: 3, gmaps: 'driving', apple: 'd' },
};

// TUM Garching rooms and buildings used in the WiSe 2026/27 timetable (from NavigaTUM, Oct 2026).
const TUM_ROOMS = {
  '5101.EG.501': [48.267355, 11.675380, 'Rudolf-Mößbauer-Hörsaal', 'Physik I'],
  '5101.EG.502': [48.267340, 11.675917, 'Physik Hörsaal 2', 'Physik I'],
  '5101.EG.503': [48.267236, 11.675865, 'Physik Hörsaal 3', 'Physik I'],
  '5101.01.343': [48.267200, 11.676214, 'Handbibliothek Theorie', 'Physik I'],
  '5115.EG.001': [48.268291, 11.676534, 'Seminarraum 0.001', 'ZNN'],
  '5117.EG.103': [48.267994, 11.676297, 'Besprechung 2.103', 'Paula-Hahn-Weinheimer-Str. 1'],
  '5416.01.003': [48.267280, 11.669550, 'Hörsaal 2 "Interims II"', 'Interimshörsäle II'],
};
const TUM_BUILDINGS = {
  '5101': [48.267221, 11.675895, 'Physik I'],
  '5112': [48.268695, 11.675805, 'Walter-Schottky-Institut'],
  '5115': [48.268454, 11.676693, 'Zentrum für Nanotechnologie (ZNN)'],
  '5117': [48.267713, 11.676629, 'Paula-Hahn-Weinheimer-Str. 1'],
  '5128': [48.269051, 11.677594, 'Zentrum für Quantum Engineering'],
  '5140': [48.267038, 11.677120, 'Physik I Container'],
  '5304': [48.267990, 11.672160, 'Mensa Garching'],
  '5416': [48.267280, 11.669550, 'Interimshörsäle II'],
  '5606': [48.262147, 11.668633, 'Mathematik/Informatik'],
};

const R = 6371008.8;
const rad = d => (d * Math.PI) / 180;

/** Distance in metres between two {lat, lng}. */
export function haversine(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Travel estimate from straight-line distance (used offline, for transit, and until a route arrives). */
export function estimate(a, b, mode = 'walk') {
  const m = MODES[mode] || MODES.walk;
  const d = haversine(a, b);
  if (d < 40) return { meters: Math.round(d), minutes: 0, estimate: true };
  const meters = d * m.detour;
  let minutes = meters / m.mpm + (m.extra || 0);
  if (mode === 'transit' && meters < 1500) minutes = meters / MODES.walk.mpm;
  return { meters: Math.round(meters), minutes: Math.max(1, Math.round(minutes)), estimate: true };
}

/** Gap, spare time and "leave by" between two stops. Minutes since midnight. */
export function connection(prevEnd, nextStart, travel) {
  const gap = nextStart - prevEnd;
  const slack = gap - travel;
  let status = 'ok';
  if (travel === 0) status = 'same';
  else if (gap < 0) status = 'overlap';
  else if (slack < 0) status = 'late';
  else if (slack < 5) status = 'tight';
  return { gap, slack, leaveBy: nextStart - travel, status };
}

export function fmtDist(m) {
  if (m < 950) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`;
}

export function normKey(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').replace(/[\s.,;]+$/, '').trim();
}

/** Stable id for a place key, identical on every device. */
export function placeId(key) {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `pl-${h.toString(36)}${key.length.toString(36)}`;
}

/** Coordinates written in the text, e.g. "48.2672, 11.6759" or a Google Maps link with @lat,lng. */
export function parseCoords(text) {
  const m = String(text || '').match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
  if (!m) return null;
  const lat = +m[1], lng = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

export function tumCode(text) {
  const m = String(text || '').match(/\b(\d{4})\.([A-Za-z0-9]{1,3})\.(\d{2,4}[A-Za-z]?)\b/);
  return m ? { room: `${m[1]}.${m[2].toUpperCase()}.${m[3].toUpperCase()}`, building: m[1] } : null;
}

/** Offline lookup of the TUM rooms and buildings above. */
export function builtinTum(text) {
  const c = tumCode(text);
  if (!c) return null;
  const r = TUM_ROOMS[c.room];
  if (r) return { lat: r[0], lng: r[1], label: r[2], detail: `TUM ${r[3]}`, src: 'tum' };
  const b = TUM_BUILDINGS[c.building];
  if (b) return { lat: b[0], lng: b[1], label: b[2], detail: `TUM building ${c.building}`, src: 'tum', approx: true };
  return null;
}

/** Texts worth asking NavigaTUM (TUM's room finder) about before the general address search. */
export function looksTum(text) {
  return /(^|[^\p{L}])(tum|hörsaal|horsaal|hs ?\d+|seminarraum|tutorraum|übungsraum|besprechung\S*|interims\S*|physik\S*|chemie\S*|mensa|stucafe|wsi|lrz|mw ?\d+|mi ?hs ?\d*|magistrale)(?![\p{L}])/iu.test(String(text || '')) || !!tumCode(text);
}

// ---------------------------------------------------------------- polite request pacing

function pacer(gapMs) {
  let next = 0;
  return () => {
    const now = Date.now();
    const wait = Math.max(0, next - now);
    next = Math.max(now, next) + gapMs;
    return new Promise(r => setTimeout(r, wait));
  };
}
const nomSlot = pacer(1100);   // Nominatim asks for at most one request per second
const routeSlot = pacer(600);   // the free OSM routing servers ask for light use

const clean = s => String(s || '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();

async function navLocation(id, f) {
  const r = await f(`https://nav.tum.de/api/locations/${encodeURIComponent(id)}`);
  if (!r.ok) return null;
  const j = await r.json();
  if (!j.coords) return null;
  const parents = (j.parent_names || []).map(clean).filter(Boolean);
  return { lat: +j.coords.lat, lng: +j.coords.lon, label: clean(j.name).replace(/^\d{4}\.\S+ \((.*)\)$/, '$1'), detail: `TUM ${parents[parents.length - 1] || ''}`.trim(), src: 'tum', approx: j.coords.accuracy === 'building' };
}

async function navSearch(q, f) {
  const r = await f(`https://nav.tum.de/api/search?q=${encodeURIComponent(q)}&limit_all=3`);
  if (!r.ok) return null;
  const j = await r.json();
  const e = (j.sections || []).flatMap(s => s.entries || [])[0];
  return e ? navLocation(e.id, f) : null;
}

async function nominatim(q, bias, f) {
  await nomSlot();
  let u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=en&q=${encodeURIComponent(q)}`;
  if (bias) { const d = 0.35; u += `&viewbox=${bias.lng - d},${bias.lat + d},${bias.lng + d},${bias.lat - d}`; }
  const r = await f(u);
  if (!r.ok) throw Object.assign(new Error(`Nominatim ${r.status}`), { status: r.status });
  const x = (await r.json())[0];
  if (!x) return null;
  const parts = String(x.display_name || '').split(',').map(s => s.trim());
  return { lat: +x.lat, lng: +x.lon, label: x.name || parts[0], detail: parts.slice(1, 3).join(', '), src: 'osm' };
}

/** Online lookup. Returns {lat, lng, label, detail, src} or null when nothing matched. Throws when offline. */
export async function resolveOnline(text, { bias = null, f = fetch } = {}) {
  const q = clean(text);
  if (!q) return null;
  const c = tumCode(q);
  if (c) {
    const hit = await navLocation(c.room, f).catch(() => null);
    if (hit) return hit;
    const b = builtinTum(q);
    if (b) return b;
  }
  if (looksTum(q)) {
    const hit = await navSearch(q.replace(/\(([^)]*)\)/g, ' $1 '), f).catch(() => null);
    if (hit) return hit;
  }
  const simplified = q.replace(/\([^)]*\)/g, ' ').replace(/^[\d.]+,\s*/, '').replace(/\s+/g, ' ').trim();
  return (await nominatim(q, bias, f)) || (simplified && simplified !== q ? await nominatim(simplified, bias, f) : null);
}

// ---------------------------------------------------------------- routes

const ROUTE_KEY = 'kairos:routes';
const routeCache = new Map();
try {
  const raw = JSON.parse(globalThis.localStorage.getItem(ROUTE_KEY) || '[]');
  for (const [k, v] of raw) routeCache.set(k, v);
} catch { /* no storage */ }
function saveRoutes() {
  try { globalThis.localStorage.setItem(ROUTE_KEY, JSON.stringify([...routeCache].slice(-150))); } catch { /* full or blocked */ }
}

const r5 = n => Number(n).toFixed(5);
export const legKey = (a, b, mode) => `${mode}|${r5(a.lat)},${r5(a.lng)}|${r5(b.lat)},${r5(b.lng)}`;

function thin(coords, max) {
  if (coords.length <= max) return coords;
  const step = (coords.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => coords[Math.round(i * step)]);
}

/** A cached real route, if there is one. */
export function peekRoute(a, b, mode) { return routeCache.get(legKey(a, b, mode)) || null; }

/** Real route along streets, or an estimate when routing is unavailable. keep: false skips the saved cache. */
export async function route(a, b, mode = 'walk', f = fetch, { keep = true } = {}) {
  const m = MODES[mode] || MODES.walk;
  const est = estimate(a, b, mode);
  if (!m.profile || est.meters < 80) return est;
  const key = legKey(a, b, mode);
  if (routeCache.has(key)) return routeCache.get(key);
  try {
    await routeSlot();
    const r = await f(`https://routing.openstreetmap.de/${m.profile}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`);
    if (!r.ok) return est;
    const rt = ((await r.json()).routes || [])[0];
    if (!rt) return est;
    let minutes = rt.duration / 60;
    if (mode === 'walk') minutes = rt.distance / m.mpm;
    if (mode === 'bike') minutes = Math.max(minutes, rt.distance / m.mpm);
    if (mode === 'car') minutes = minutes * 1.15 + m.extra;
    const res = { meters: Math.round(rt.distance), minutes: Math.max(1, Math.round(minutes)), coords: thin(rt.geometry.coordinates.map(([x, y]) => [+y.toFixed(6), +x.toFixed(6)]), 240), estimate: false };
    if (keep) { routeCache.set(key, res); saveRoutes(); }
    return res;
  } catch { return est; }
}

export function clearRouteCache() { routeCache.clear(); saveRoutes(); }

/** Links that open turn-by-turn directions in other apps. */
export function directionsLinks(p, mode = 'walk') {
  const m = MODES[mode] || MODES.walk;
  const ll = `${p.lat},${p.lng}`;
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=${m.gmaps}`,
    apple: `https://maps.apple.com/?daddr=${ll}&dirflg=${m.apple}`,
    osm: `https://www.openstreetmap.org/directions?route=%3B${p.lat}%2C${p.lng}`,
  };
}
