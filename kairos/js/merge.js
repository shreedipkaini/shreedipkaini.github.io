// Pure helpers for the data document and for merging two copies of it (this device vs. GitHub).
// Every item and calendar carries updatedAt (ms) and rev (random); the newer copy wins,
// rev breaks exact ties so every device settles on the same result.
// Deleted things stay as small tombstones for a while so deletions sync too.

export const DOC_VERSION = 1;
export const TOMBSTONE_TTL = 90 * 24 * 3600 * 1000;

// Synced collections. `places` holds map coordinates for location texts (shared by all devices).
export const COLLECTIONS = ['items', 'calendars', 'places'];

export function emptyDoc() {
  return { app: 'kairos', version: DOC_VERSION, items: {}, calendars: {}, places: {} };
}

export function normalizeDoc(d) {
  const out = emptyDoc();
  if (!d || typeof d !== 'object') return out;
  for (const k of COLLECTIONS) {
    const src = d[k];
    if (src && typeof src === 'object') {
      for (const [id, v] of Object.entries(src)) {
        if (v && typeof v === 'object' && v.id === id) out[k][id] = v;
      }
    }
  }
  return out;
}

export function newer(x, y) {
  if (!x) return y;
  if (!y) return x;
  const ux = x.updatedAt || 0, uy = y.updatedAt || 0;
  if (ux !== uy) return ux > uy ? x : y;
  return String(x.rev || '') >= String(y.rev || '') ? x : y;
}

export function mergeDocs(a, b) {
  const A = normalizeDoc(a), B = normalizeDoc(b);
  const out = emptyDoc();
  for (const k of COLLECTIONS) {
    const ids = new Set([...Object.keys(A[k]), ...Object.keys(B[k])]);
    for (const id of ids) out[k][id] = newer(A[k][id], B[k][id]);
  }
  return out;
}

export function purgeTombstones(doc, now = Date.now(), ttl = TOMBSTONE_TTL) {
  const out = emptyDoc();
  for (const k of COLLECTIONS) {
    for (const [id, v] of Object.entries(doc[k] || {})) {
      if (v.deleted && now - (v.updatedAt || 0) > ttl) continue;
      out[k][id] = v;
    }
  }
  return out;
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = sortKeys(v[k]);
    return o;
  }
  return v;
}

/** Stable string form, used both for comparing documents and for the file stored on GitHub. */
export function canonical(doc, pretty = false) {
  const d = normalizeDoc(doc);
  return JSON.stringify(sortKeys(d), null, pretty ? 1 : 0);
}

export function sameDoc(a, b) { return canonical(a) === canonical(b); }
