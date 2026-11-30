// Connects location texts to map coordinates: saved places (synced), built-in TUM rooms,
// coordinates typed into the text, and background lookups for everything else.
import { store } from './store.js';
import * as G from './geo.js';

const MISS_KEY = 'kairos:geo-miss';
const MISS_TTL = 3 * 24 * 3600 * 1000;
let misses = (() => { try { return JSON.parse(localStorage.getItem(MISS_KEY) || '{}'); } catch { return {}; } })();
const saveMisses = () => { try { localStorage.setItem(MISS_KEY, JSON.stringify(misses)); } catch { /* blocked */ } };
const pending = new Set();
const failedAt = new Map();          // network errors: wait a few minutes before trying again
const RETRY_MS = 5 * 60 * 1000;

export const HOME_ID = 'pl-home';

/** Online meetings and links: never looked up, never on the map. */
export function isVirtual(text) {
  const t = String(text || '');
  return /^\s*(https?:\/\/|www\.)/i.test(t) || /\b(zoom|ms teams|teams meeting|google meet|meet\.google\.com|webex|online|virtual|discord|skype|jitsi|big ?blue ?button)\b/i.test(t);
}

/** Coordinates for a location text right now (no network), or null. */
export function placeFor(text) {
  const key = G.normKey(text);
  if (!key || isVirtual(text)) return null;
  const pl = store.placeByKey(key);
  if (pl) return pl;
  const c = G.parseCoords(text);
  if (c) return { ...c, key, label: 'Map point', detail: `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`, src: 'coords' };
  const t = G.builtinTum(text);
  return t ? { ...t, key } : null;
}

export function home() { return store.place(HOME_ID); }

/** Where lookups should look first: home, else the middle of the places already known. */
export function bias() {
  const h = home();
  if (h) return h;
  const ps = store.places().filter(p => p.id !== HOME_ID);
  if (!ps.length) return null;
  return { lat: ps.reduce((s, p) => s + p.lat, 0) / ps.length, lng: ps.reduce((s, p) => s + p.lng, 0) / ps.length };
}

export function isPending(text) { return pending.has(G.normKey(text)); }
export function isMissed(text) { const t = misses[G.normKey(text)]; return !!t && Date.now() - t < MISS_TTL; }

/** 'found' | 'pending' | 'missing' | 'retry' | 'unknown' | 'virtual' | 'empty' plus the place when found. */
export function describe(text) {
  if (!String(text || '').trim()) return { state: 'empty' };
  if (isVirtual(text)) return { state: 'virtual' };
  const p = placeFor(text);
  if (p) return { state: 'found', place: p };
  if (isPending(text)) return { state: 'pending' };
  if (isMissed(text)) return { state: 'missing' };
  if (Date.now() - (failedAt.get(G.normKey(text)) || 0) < RETRY_MS) return { state: 'retry' };
  return { state: 'unknown' };
}

/** True when a text has no coordinates yet, or only the building from the built-in TUM list. */
function needsLookup(t) {
  if (isVirtual(t) || isPending(t) || isMissed(t)) return false;
  if (Date.now() - (failedAt.get(G.normKey(t)) || 0) < RETRY_MS) return false;
  const p = placeFor(t);
  return !p || (!!p.approx && !p.id);
}

/** Looks up texts one after another in the background. onDone runs after each result. */
export async function lookupMissing(texts, onDone = () => {}) {
  const seen = new Set();
  const todo = texts.map(t => String(t || '').trim()).filter(t => {
    const k = G.normKey(t);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return needsLookup(t);
  });
  if (!todo.length || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  for (const t of todo) pending.add(G.normKey(t));
  onDone();
  for (const text of todo) {
    const key = G.normKey(text);
    try {
      const hit = await G.resolveOnline(text, { bias: bias() });
      if (hit) store.upsertPlace({ key, q: text, label: hit.label, detail: hit.detail || '', lat: hit.lat, lng: hit.lng, src: hit.src, approx: !!hit.approx });
      else { misses[key] = Date.now(); saveMisses(); }
    } catch { failedAt.set(key, Date.now()); /* offline or service busy: try again in a few minutes */ }
    pending.delete(key);
    onDone();
  }
}

/** Retry a text that was not found before. */
export function retry(text) { const k = G.normKey(text); delete misses[k]; failedAt.delete(k); saveMisses(); }

export function savePin(text, lat, lng) {
  const key = G.normKey(text);
  const prev = store.placeByKey(key);
  delete misses[key]; saveMisses();
  return store.upsertPlace({ key, q: text, label: (prev && prev.label) || shortLabel(text), detail: 'Pinned by you', lat, lng, src: 'pin' });
}

export function setHome(lat, lng, label = 'Home', src = 'pin') {
  return store.upsertPlace({ id: HOME_ID, key: '__home__', q: label, label, detail: 'Home', lat, lng, src });
}

/** Removes places found automatically (keeps your pins and home), so they are looked up again. */
export function forgetLookups() {
  store.removePlaces(store.places().filter(p => p.src !== 'pin' && p.id !== HOME_ID).map(p => p.id));
  misses = {}; saveMisses(); failedAt.clear();
  G.clearRouteCache();
}

export function shortLabel(text) {
  const t = String(text || '').replace(/\s*\([^)]*\)\s*$/, '').replace(/^[\d.]+,\s*/, '').trim();
  return t.length > 48 ? t.slice(0, 47) + '…' : t || String(text || '');
}

/** Removes places found automatically that no item uses any more (pins and home stay). */
export function prune(maxAgeDays = 14) {
  const used = new Set(store.items().map(i => G.normKey(i.location || '')).filter(Boolean));
  const cutoff = Date.now() - maxAgeDays * 864e5;
  const drop = store.places().filter(p => p.id !== HOME_ID && p.src !== 'pin' && !used.has(p.key) && (p.updatedAt || 0) < cutoff).map(p => p.id);
  if (drop.length) store.removePlaces(drop);
  return drop.length;
}

/** All location texts used anywhere plus saved places (for suggestions in the editor). */
export function knownLocations(limit = 60) {
  const seen = new Map();
  for (const it of store.items().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))) {
    const l = (it.location || '').trim();
    if (l && !seen.has(l.toLowerCase())) seen.set(l.toLowerCase(), l);
  }
  for (const p of store.places()) if (p.q && p.id !== HOME_ID && !seen.has(p.q.toLowerCase())) seen.set(p.q.toLowerCase(), p.q);
  return [...seen.values()].slice(0, limit);
}
