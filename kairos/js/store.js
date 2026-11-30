// Local storage for this device: the data document (synced), display prefs (this device only)
// and the sync settings (this device only, includes the GitHub token).
import { emptyDoc, normalizeDoc } from './merge.js';
import { placeId } from './geo.js';

const DATA_KEY = 'kairos:data';
const PREFS_KEY = 'kairos:prefs';
const SYNC_KEY = 'kairos:sync';
const DIRTY_KEY = 'kairos:dirty';

export const PALETTE = {
  ocean: '#2f7cf6', teal: '#0d9f9b', moss: '#4c9a35', amber: '#d69500', tangerine: '#f06d1c',
  crimson: '#e3434b', orchid: '#c24fcf', iris: '#6c55d1', slate: '#64748b', cocoa: '#98684b',
};

export const ACCENTS = {
  vermilion: '#f0532d', cobalt: '#2f63e8', emerald: '#0f9a6c', violet: '#7b4ce0', rose: '#e0407a', graphite: '#3f4652',
};

export const DEFAULT_PREFS = {
  theme: 'auto', accent: 'vermilion', density: 'comfortable', weekStart: 1, h12: false,
  dayStart: 7, dayEnd: 22, defaultDuration: 60,
  showDetails: true, showTasks: true, showNotes: true, showDone: false, showWeekends: true,
  minimal: false, weekNumbers: false, reminders: 0,
  page: 'calendar', view: 'month', date: null,
  hiddenCalendars: [], defaultCalendar: 'cal-personal', onboarded: false, collapsedSidebar: false,
  mapMode: 'walk', mapRange: 'day', mapHome: false, mapTiles: 'auto',
  appleAlert: 10, appleTasks: true, appleSetAt: 0, appleFeed: null,
};

const ls = (() => { try { const s = globalThis.localStorage; s.setItem('kairos:t', '1'); s.removeItem('kairos:t'); return s; } catch { return null; } })();
export const storageAvailable = !!ls;
const memory = {};
function read(key) {
  try { const v = ls ? ls.getItem(key) : memory[key]; return v ? JSON.parse(v) : null; } catch { return null; }
}
function write(key, val) {
  const s = JSON.stringify(val);
  try { if (ls) ls.setItem(key, s); else memory[key] = s; return true; } catch { memory[key] = s; return false; }
}

export function uid(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
const rev = () => Math.random().toString(36).slice(2, 10);

// The two starter calendars are identical on every device and dated 1970, so any real edit
// (made on any device) wins when devices sync.
function seedDoc() {
  const d = emptyDoc();
  d.calendars['cal-personal'] = { id: 'cal-personal', name: 'Personal', color: 'ocean', order: 0, createdAt: 1, updatedAt: 1, rev: 'seed' };
  d.calendars['cal-study'] = { id: 'cal-study', name: 'Study', color: 'moss', order: 1, createdAt: 1, updatedAt: 1, rev: 'seed' };
  return d;
}

let doc = (() => { const raw = read(DATA_KEY); return raw ? normalizeDoc(raw) : seedDoc(); })();
let prefs = { ...DEFAULT_PREFS, ...(read(PREFS_KEY) || {}) };
let syncCfg = read(SYNC_KEY) || null;
let dirty = !!read(DIRTY_KEY);
let changeSeq = 0;
let saveOk = true;
const listeners = new Set();

function emit(reason) { for (const fn of listeners) { try { fn(reason); } catch (e) { console.error(e); } } }
function persist() { saveOk = write(DATA_KEY, doc); }
function markDirty() { dirty = true; changeSeq += 1; write(DIRTY_KEY, true); }

export const store = {
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  get saveOk() { return saveOk; },

  // ---- data document
  get doc() { return doc; },
  replaceDoc(next, reason = 'sync') { doc = normalizeDoc(next); persist(); emit(reason); },
  get dirty() { return dirty; },
  get changeSeq() { return changeSeq; },
  clearDirty() { dirty = false; write(DIRTY_KEY, false); },

  items(type) {
    const all = Object.values(doc.items).filter(i => !i.deleted);
    return type ? all.filter(i => i.type === type) : all;
  },
  get(id) { const i = doc.items[id]; return i && !i.deleted ? i : null; },

  upsert(item) {
    const now = Date.now();
    const id = item.id || uid(item.type || 'item');
    const prev = doc.items[id];
    const next = { ...item, id, createdAt: (prev && prev.createdAt) || item.createdAt || now, updatedAt: Math.max(now, ((prev && prev.updatedAt) || 0) + 1), rev: rev() };
    delete next.deleted;
    doc.items[id] = next;
    markDirty(); persist(); emit('data');
    return next;
  },
  upsertMany(items) {
    const now = Date.now();
    const out = items.map((item, i) => {
      const id = item.id || uid(item.type || 'item');
      const prev = doc.items[id];
      const next = { ...item, id, createdAt: (prev && prev.createdAt) || now, updatedAt: now + i, rev: rev() };
      delete next.deleted;
      doc.items[id] = next;
      return next;
    });
    markDirty(); persist(); emit('data');
    return out;
  },
  /** Deletes and returns the old copy so the caller can offer undo. */
  remove(id) {
    const prev = doc.items[id];
    if (!prev || prev.deleted) return null;
    doc.items[id] = { id, type: prev.type, deleted: true, updatedAt: Math.max(Date.now(), (prev.updatedAt || 0) + 1), rev: rev() };
    markDirty(); persist(); emit('data');
    return prev;
  },
  restore(item) { return this.upsert({ ...item }); },

  // ---- calendars (also used as task lists)
  calendars() {
    return Object.values(doc.calendars).filter(c => !c.deleted).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
  },
  calendar(id) {
    const c = doc.calendars[id];
    if (c && !c.deleted) return c;
    return this.calendars()[0] || { id: 'none', name: 'Calendar', color: 'slate' };
  },
  upsertCalendar(cal) {
    const now = Date.now();
    const id = cal.id || uid('cal');
    const prev = doc.calendars[id];
    const next = { ...cal, id, createdAt: (prev && prev.createdAt) || now, updatedAt: Math.max(now, ((prev && prev.updatedAt) || 0) + 1), rev: rev() };
    delete next.deleted;
    doc.calendars[id] = next;
    markDirty(); persist(); emit('data');
    return next;
  },
  removeCalendar(id, moveTo) {
    const prev = doc.calendars[id];
    if (!prev) return;
    const now = Date.now();
    for (const it of Object.values(doc.items)) {
      if (!it.deleted && it.calendarId === id) {
        doc.items[it.id] = { ...it, calendarId: moveTo, updatedAt: Math.max(now, (it.updatedAt || 0) + 1), rev: rev() };
      }
    }
    doc.calendars[id] = { id, deleted: true, updatedAt: Math.max(now, (prev.updatedAt || 0) + 1), rev: rev() };
    markDirty(); persist(); emit('data');
  },

  // ---- places: map coordinates for location texts (synced)
  places() { return Object.values(doc.places || {}).filter(p => !p.deleted); },
  place(id) { const p = (doc.places || {})[id]; return p && !p.deleted ? p : null; },
  placeByKey(key) { return this.place(placeId(key)); },
  upsertPlace(pl) {
    const now = Date.now();
    const id = pl.id || placeId(pl.key);
    const prev = doc.places[id];
    doc.places[id] = { ...pl, id, createdAt: (prev && prev.createdAt) || now, updatedAt: Math.max(now, ((prev && prev.updatedAt) || 0) + 1), rev: rev() };
    delete doc.places[id].deleted;
    markDirty(); persist(); emit('data');
    return doc.places[id];
  },
  removePlaces(ids) {
    const now = Date.now();
    let n = 0;
    for (const id of ids) {
      const prev = doc.places[id];
      if (prev && !prev.deleted) { doc.places[id] = { id, deleted: true, updatedAt: Math.max(now, (prev.updatedAt || 0) + 1), rev: rev() }; n++; }
    }
    if (!n) return;
    markDirty(); persist(); emit('data');
  },

  // ---- per-device prefs
  get prefs() { return prefs; },
  setPrefs(patch, silent = false) {
    prefs = { ...prefs, ...patch };
    write(PREFS_KEY, prefs);
    if (!silent) emit('prefs');
  },

  // ---- per-device sync settings
  get sync() { return syncCfg; },
  setSync(cfg, silent = false) { syncCfg = cfg ? { ...cfg } : null; write(SYNC_KEY, syncCfg); if (!silent) emit('sync'); },

  /** Deletes every event, task and note (as tombstones, so the deletion also syncs). */
  wipeItems() {
    const now = Date.now();
    for (const it of Object.values(doc.items)) {
      if (!it.deleted) doc.items[it.id] = { id: it.id, type: it.type, deleted: true, updatedAt: Math.max(now, (it.updatedAt || 0) + 1), rev: rev() };
    }
    markDirty(); persist(); emit('data');
  },
};
