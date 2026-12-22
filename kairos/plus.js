// Kairos Plus: morning briefing, evening shutdown, exam countdown with a study plan for all exams,
// travel time in the calendar, the Jarvis voice assistant, voice quick add and an activity heatmap.
// One file, no build step.
//
// Install or update: put this file next to index.html (replace the old plus.js). index.html loads it with
//   <script type="module" src="plus.js"></script>
// right after the line that loads js/main.js. Open Kairos twice after uploading: the first visit
// fetches the new file in the background, the second one runs it.
//
// Where: the ⚡ button in the top bar (on phones: at the top of the menu drawer), the round Jarvis
// button above +, the Exams and Activity cards in the sidebar, hold + on a phone to speak, the mic in
// quick add, and Settings → Travel time / Jarvis.
// Keys: B briefing · E close the day · P exams · H activity · V speak · Shift+J Jarvis.
// Exams are events, study sessions are tasks and the journal is a note, so all of it syncs like
// everything else. Travel and Jarvis settings (and any AI key) stay on this device.
import { store } from './js/store.js';
import * as D from './js/dates.js';
import * as Cal from './js/calendar.js';
import * as G from './js/geo.js';
import * as Pl from './js/places.js';
import { esc, icon, toast, haptic, calColor, confirmDanger } from './js/ui.js';
import { openEditor, openQuickAdd, parseFor, itemFromParse } from './js/editor.js';
import { taskDue } from './js/lists.js';

const PLUS_VER = 'p2';

// ================================================================ settings for this device

const PKEY = 'kairos:plus';
const KKEY = 'kairos:plus-keys';   // AI keys: this device only, never synced or exported
const DEFAULTS = {
  briefing: true, shutdownOn: true, shutdownAt: '21:00', lastBriefing: '', lastPrompt: '', seen: '',
  // travel time
  travelOn: true, commute: 0, buffer: 10, round: true, mode: 'transit',
  // study plan: sessions a day for all exams together
  studyCap: 3,
  // Jarvis
  jvFab: true, jvTalk: true, jvListen: true, jvHands: true, jvBrief: true, jvWeather: true,
  jvVoice: '', jvRate: 1, jvReady: 45, jvLast: '', primer: false,
  ai: 'off', aiModel: '', aiBase: '',
};
const P = (() => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PKEY) || '{}') }; } catch { return { ...DEFAULTS }; }
})();
const saveP = () => { try { localStorage.setItem(PKEY, JSON.stringify(P)); } catch { /* storage blocked */ } };
const KEYS = (() => { try { return JSON.parse(localStorage.getItem(KKEY) || '{}') || {}; } catch { return {}; } })();
const saveKeys = () => { try { localStorage.setItem(KKEY, JSON.stringify(KEYS)); } catch { /* storage blocked */ } };

// ================================================================ small helpers

const today = () => D.today();
const nowMin = () => D.nowMinutes();
const fmtM = m => D.fmtTime(D.fromMin(((Math.round(m) % 1440) + 1440) % 1440), store.prefs.h12);
const fmtT = t => D.fmtTime(t, store.prefs.h12);
const plural = (n, w, ws = `${w}s`) => `${n} ${n === 1 ? w : ws}`;
const clone = o => JSON.parse(JSON.stringify(o));
const dayName = d => `${D.DAYS[D.weekday(d)]} ${D.parseYmd(d).d} ${D.MONTHS[D.parseYmd(d).m - 1]}`;
const selectedDate = () => { const el = document.querySelector('#sidebar .mini-d.sel'); return (el && el.dataset.date) || today(); };
const ceil15 = m => Math.ceil(m / 15) * 15;
const hasDoc = typeof document !== 'undefined';
const UA = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '';
const IOS = typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const pick = (arr, seed) => arr[hash(String(seed)) % arr.length];
const listAnd = xs => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

function dueText(du, t, d) {
  const late = D.diffDays(du.date, d);
  if (late > 1) return `${late} days overdue`;
  if (late === 1) return 'from yesterday';
  return t.start ? `today ${fmtT(t.start)}` : 'today';
}

// ================================================================ activity: what counts as a contribution

/** Map of day → things done that day: completed tasks, notes written and closed days. */
export function contributions() {
  const map = new Map();
  const add = (d, e) => { if (!d) return; if (!map.has(d)) map.set(d, []); map.get(d).push(e); };
  const dayOf = ts => (ts > 1e12 ? D.today(new Date(ts)) : null);
  for (const t of store.items('task')) {
    if (t.repeat) for (const d of t.doneDates || []) add(d, { kind: 'task', title: t.title || 'Task', id: t.id });
    else if (t.done) add(dayOf(t.doneAt || t.updatedAt), { kind: 'task', title: t.title || 'Task', id: t.id });
  }
  for (const n of store.items('note')) {
    if (n.journal) { for (const [d, e] of Object.entries(n.journal)) add(d, { kind: 'day', title: e.text || 'Closed the day', id: n.id }); continue; }
    add(dayOf(n.createdAt), { kind: 'note', title: n.title || 'Note', id: n.id });
  }
  return map;
}

export const level = n => (n <= 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 5 ? 3 : 4);

function heatmapHtml(weeks, { labels = false, counts = contributions(), selected = null, ring = null } = {}) {
  const ws = store.prefs.weekStart ?? 1;
  const d0 = today();
  const start = D.startOfWeek(D.addDays(d0, -(weeks - 1) * 7), ws);
  let cells = '', months = '';
  const starts = [];
  for (let w = 0; w < weeks; w++) {
    const first = D.addDays(start, w * 7);
    const m = D.parseYmd(D.addDays(first, 6)).m;
    if (!starts.length || starts[starts.length - 1].m !== m) starts.push({ w, m });
    for (let i = 0; i < 7; i++) {
      const d = D.addDays(first, i);
      if (d > d0) { cells += '<span class="hm-c fut"></span>'; continue; }
      const n = (counts.get(d) || []).length;
      const tip = `${D.fmtDay(d, { year: D.parseYmd(d0).y })}: ${n ? `${plural(n, 'thing')} done` : 'nothing done'}`;
      cells += `<span class="hm-c l${level(n)}${d === selected ? ' sel' : ''}${d === ring ? ' ring' : ''}" data-d="${d}" title="${tip}"></span>`;
    }
  }
  if (labels) {
    months = starts.filter((s, i) => !(i === 0 && starts[1] && starts[1].w - s.w < 3))
      .map(s => `<span style="grid-column:${s.w + 1}">${D.MON3[s.m - 1]}</span>`).join('');
  }
  if (!labels) return `<div class="hm" style="--weeks:${weeks}"><div class="hm-g">${cells}</div></div>`;
  const days = `<div class="hm-days">${Array.from({ length: 7 }, (_, i) => `<span>${i % 2 === 0 && i < 6 ? D.DAY3[(ws + i) % 7] : ''}</span>`).join('')}</div>`;
  return `<div class="hm big" style="--weeks:${weeks}">${days}<div class="hm-scroll"><div class="hm-months">${months}</div><div class="hm-g">${cells}</div></div></div>`;
}

// ================================================================ journal (one note per month, synced)

const journalNote = month => store.items('note').find(n => n.journalMonth === month) || null;
const journalEntry = d => { const n = journalNote(d.slice(0, 7)); return (n && n.journal && n.journal[d]) || null; };
const closedOn = d => !!journalEntry(d);

function saveJournal(d, entry) {
  const month = d.slice(0, 7);
  const prev = journalNote(month);
  const journal = { ...((prev && prev.journal) || {}), [d]: entry };
  const body = Object.keys(journal).sort().reverse().map(k => {
    const e = journal[k];
    const bits = [e.done ? `${e.done} done` : '', e.moved ? `${e.moved} moved` : ''].filter(Boolean).join(', ');
    return `- **${D.fmtDay(k)}**${e.text ? ` · ${e.text}` : ''}${bits ? ` *(${bits})*` : ''}`;
  }).join('\n');
  const title = `Journal · ${D.fmtMonth(d)}`;
  return store.upsert(prev ? { ...prev, title, body, journal }
    : { type: 'note', title, body, date: null, pinned: false, calendarId: store.prefs.defaultCalendar, journalMonth: month, journal });
}

// ================================================================ travel time
//
// Each day: home → the first place you have to be, between places that are far apart, and back home
// after the last one. Lecture gaps are spent on campus (library), so there is no trip home in between.
// A band covers the trip plus a buffer, rounded up: 1 h 10 of travel + 10 min shows as 1 h 30.

const GARCHING = { lat: 48.2655, lng: 11.6713 };
const ONLINE_RE = /\b(online|zoom|webex|ms teams|teams meeting|google meet|virtual|remote|livestream)\b/i;

const isOnlineOcc = o => ONLINE_RE.test(o.title || '') || Pl.isVirtual(o.item.location || '');
const isCampus = p => !!p && p.lat != null && G.haversine(p, GARCHING) < 3000;
const nearBy = (a, b, m) => !!(a && b && a.lat != null && b.lat != null && G.haversine(a, b) < m);

/** Where you start and end the day: your saved home, or a stand-in when only the commute time is set. */
function homePlace() {
  const h = Pl.home();
  if (h) return { lat: h.lat, lng: h.lng, home: true };
  if (P.commute > 0) return { home: true, virtual: true };
  return null;
}

function placeOf(loc) {
  const t = String(loc || '').trim();
  if (!t) return null;
  if (/^(home|zuhause|zu hause|at home|daheim)$/i.test(t)) return homePlace();
  const p = Pl.placeFor(t);
  if (p) return p;
  if (G.looksTum(t)) return { ...GARCHING, guess: true };   // a TUM room not looked up yet: Garching for now
  return null;
}

/** Your commute estimated from the distance between home and TUM Garching, or 0 when home is not set. */
function autoCommute() { const h = Pl.home(); return h ? G.estimate(h, GARCHING, 'transit').minutes : 0; }

/** Door-to-door minutes between two places (before the buffer), or null when it cannot be known. */
function tripMinutes(a, b) {
  if (!a || !b) return null;
  if (((a.home && isCampus(b)) || (b.home && isCampus(a))) && P.commute > 0) return P.commute;
  if (a.lat == null || b.lat == null) return null;
  if (G.haversine(a, b) < 300) return 0;
  const mode = G.MODES[P.mode] ? P.mode : 'transit';
  const r = G.peekRoute(a, b, mode) || G.estimate(a, b, mode);
  return r.minutes;
}

/** Minutes a trip blocks in the calendar: travel + buffer, rounded up (to 15 min, or 5 for short hops). */
export function bandMinutes(min, buffer = P.buffer, round = P.round) {
  if (!min || min <= 2) return 0;
  const t = min + (buffer || 0);
  if (!round) return t;
  return t >= 30 ? Math.ceil(t / 15) * 15 : Math.ceil(t / 5) * 5;
}

/** Trips on one day, from that day's event occurrences: [{ kind: 'out'|'mid'|'back', s, e, min, len, to, from, arrive, tight, late }]. */
function dayTravel(d, evs, home = homePlace()) {
  if (!P.travelOn || !home) return [];
  const segs = [];
  for (const o of evs) {
    if (o.allDay || o.type !== 'event' || d < o.date || d > o.endDate) continue;
    const s = o.date === d ? D.toMin(o.start) : 0;
    let e = o.endDate === d ? D.toMin(o.end) : 1440;
    if (e < s) e = s;
    if (s === 0 && e >= 1440) continue;
    const online = isOnlineOcc(o);
    const loc = String(o.item.location || '').trim();
    const place = online || !loc ? null : placeOf(loc);
    segs.push({ o, s, e, online, loc, place, unknown: !online && !!loc && !place });
  }
  segs.sort((a, b) => a.s - b.s || a.e - b.e);
  // A place that is not looked up yet is still somewhere you have to be: no trip is timed to or from
  // it, and no "home again" is assumed before it.
  const stops = segs.filter(x => x.place || x.unknown);
  if (!stops.length) return [];
  // Online sessions right before the first or right after the last place: you'd still be there.
  for (let i = segs.indexOf(stops[0]) - 1; i >= 0; i--) {
    const x = segs[i], f = stops[0];
    if (!f.place || f.place.home) break;
    if (!x.online) continue;
    const m = tripMinutes(home, f.place);
    if (!m || f.s - x.e >= bandMinutes(m)) break;
    stops.unshift({ ...x, place: f.place, attached: true });
  }
  for (let i = segs.indexOf(stops[stops.length - 1]) + 1; i < segs.length; i++) {
    const x = segs[i], l = stops[stops.length - 1];
    if (!l.place || l.place.home) break;
    if (!x.online) continue;
    const m = tripMinutes(l.place, home);
    if (!m || x.s - l.e >= bandMinutes(m)) break;
    stops.push({ ...x, place: l.place, attached: true });
  }
  const legs = [];
  const first = stops[0], last = stops[stops.length - 1];
  if (first.place && !first.place.home && first.s > 0) {
    const m = tripMinutes(home, first.place);
    if (m) { const len = bandMinutes(m); legs.push({ kind: 'out', s: Math.max(0, first.s - len), e: first.s, min: m, len, to: first }); }
  }
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i], b = stops[i + 1];
    if (!a.place || !b.place || a.place === b.place || nearBy(a.place, b.place, 1500) || (a.place.home && b.place.home)) continue;
    const m = tripMinutes(a.place, b.place);
    if (!m) continue;
    const len = bandMinutes(m), gap = b.s - a.e;
    legs.push({ kind: 'mid', s: Math.max(a.e, b.s - len), e: b.s, min: m, len, from: a, to: b, gap, tight: gap < len, late: gap < m });
  }
  if (last.place && !last.place.home && last.e < 1440) {
    const m = tripMinutes(last.place, home);
    if (m) { const len = bandMinutes(m); legs.push({ kind: 'back', s: last.e, e: Math.min(1440, last.e + len), min: m, len, from: last, arrive: Math.ceil((last.e + m) / 5) * 5 }); }
  }
  return legs.sort((a, b) => a.s - b.s);
}

/** Trips for every day from..to (visible calendars only, like the calendar itself). */
function travelRange(from, to) {
  const out = new Map();
  const home = homePlace();
  if (!P.travelOn || !home) return out;
  const data = Cal.collect(from, to, { ...store.prefs, showTasks: false, showNotes: false });
  for (let d = from; d <= to; d = D.addDays(d, 1)) out.set(d, dayTravel(d, data.evs, home));
  return out;
}
const travelOn = d => travelRange(d, d).get(d) || [];

/** Places in from..to that have no coordinates yet are looked up in the background (like the map does). */
function lookupUnresolved(from, to) {
  if (!P.travelOn || !homePlace() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  const data = Cal.collect(from, to, { ...store.prefs, showTasks: false, showNotes: false });
  const texts = [];
  for (const o of data.evs) {
    const loc = String(o.item.location || '').trim();
    if (!loc || o.allDay || isOnlineOcc(o) || placeOf(loc)) continue;
    texts.push(loc);
  }
  if (texts.length) Pl.lookupMissing(texts.slice(0, 12)).catch(() => {});
}

const travelDesc = l => (l.kind === 'back' ? `home ≈ ${fmtM(l.arrive)}` : l.kind === 'out' ? `leave ${fmtM(l.s)} · ${D.fmtDuration(l.min)}` : `${D.fmtDuration(l.min)} travel`);
const shortPlace = loc => Pl.shortLabel(loc).replace(/,?\s*\b\d{4}\.[\w.]+/g, '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- bands in the calendar views

function secDate(sec) {
  const b = sec.querySelector('.ag-date [data-date], [data-act="new-on"][data-date]');
  return b ? b.dataset.date : null;
}

function tripRow(l) {
  const where = l.kind === 'back' ? '' : l.to && l.to.loc ? shortPlace(l.to.loc) : '';
  const title = l.kind === 'out' ? 'Leave home' : l.kind === 'back' ? 'Head home' : `Head to ${where || 'the next place'}`;
  const extra = l.len > l.min ? ` · ${l.len - l.min} min buffer` : '';
  const det = l.kind === 'back' ? `${D.fmtDuration(l.min)} · home around ${fmtM(l.arrive)}`
    : `${D.fmtDuration(l.min)} door to door${l.kind === 'out' && where ? ` to ${where}` : ''}${extra}${l.late ? ' · not enough time' : l.tight ? ' · tight' : ''}`;
  return `<li class="row kt-trip ${l.kind}${l.late ? ' late' : l.tight ? ' tight' : ''}" aria-label="${esc(`${title}, ${fmtM(l.s)}`)}"><div class="row-main">
    <span class="row-time">${fmtM(l.s)}</span><i class="bar"></i>
    <span class="row-body"><span class="row-title">${icon(l.kind === 'back' ? 'home' : G.MODES[P.mode] && P.mode !== 'transit' ? G.MODES[P.mode].icon : 'bus')}${esc(title)}</span><span class="det">${esc(det)}</span></span></div></li>`;
}

/** Adds the travel bands to the time grid and travel rows to day lists. Runs after every render. */
function decorate() {
  const v = hasDoc && document.getElementById('view');
  if (!v) return;
  v.querySelectorAll('.kt-band, .kt-trip').forEach(x => x.remove());
  if (!P.travelOn || !homePlace()) return;
  const cols = [...v.querySelectorAll('.tg-col[data-date]')];
  const secs = [...v.querySelectorAll('.ag-day, .mday')];
  const dates = [...cols.map(c => c.dataset.date), ...secs.map(secDate)].filter(Boolean).sort();
  if (!dates.length) return;
  const T = travelRange(dates[0], dates[dates.length - 1]);
  const H = Cal.hourHeight(store.prefs);
  for (const col of cols) {
    for (const l of T.get(col.dataset.date) || []) {
      if (l.e - l.s < 5) continue;
      const b = document.createElement('div');
      b.className = `kt-band ${l.kind}${l.late ? ' late' : l.tight ? ' tight' : ''}`;
      b.setAttribute('aria-hidden', 'true');
      const h = ((l.e - l.s) * H) / 60;
      b.style.top = `${(l.s * H) / 60}px`;
      b.style.height = `${h}px`;
      if (h >= 15) b.innerHTML = `<span>${esc(travelDesc(l))}</span>`;
      col.insertBefore(b, col.firstChild);
    }
  }
  for (const sec of secs) {
    const d = secDate(sec), ul = sec.querySelector('ul.rows');
    if (!d || !ul) continue;
    for (const l of T.get(d) || []) {
      const anchor = l.kind === 'back' ? l.from : l.to;
      const btn = anchor && ul.querySelector(`.row-main[data-key="${CSS.escape(anchor.o.key)}"]`);
      const li = btn && btn.closest('li');
      const html = tripRow(l);
      if (li) li.insertAdjacentHTML(l.kind === 'back' ? 'afterend' : 'beforebegin', html);
    }
  }
  lookupUnresolved(dates[0], dates[dates.length - 1]);
}

// ================================================================ free time

/** Busy intervals (minutes) on a day: every timed event, planned study sessions and travel. */
function busyOn(d, { buffer = 0, skipExam = null, travel = true } = {}) {
  const out = [];
  const data = Cal.collect(d, d, { ...store.prefs, hiddenCalendars: [], showTasks: false, showNotes: false });
  for (const o of data.evs) {
    if (o.allDay || o.date > d || o.endDate < d) continue;
    const s = o.date === d ? D.toMin(o.start) : 0;
    const e = o.endDate === d ? D.toMin(o.end) : 1440;
    out.push([s - buffer, Math.max(s, e) + buffer]);
  }
  for (const t of store.items('task')) {
    if (t.plusMin && t.plusExam !== skipExam && !t.done && t.date === d && t.start) { const s = D.toMin(t.start); out.push([s, s + t.plusMin]); }
  }
  if (travel) for (const l of travelOn(d)) out.push([l.s, l.e]);
  return out.sort((a, b) => a[0] - b[0]);
}

/** Free gaps of at least minLen minutes between from and to. */
export function gapsBetween(busy, from, to, minLen = 30) {
  const gaps = [];
  let cur = from;
  for (const [s, e] of busy) {
    if (e <= cur) continue;
    if (s >= to) break;
    if (s - cur >= minLen) gaps.push([cur, s]);
    cur = Math.max(cur, e);
  }
  if (to - cur >= minLen) gaps.push([cur, to]);
  return gaps;
}

// ================================================================ exams and the study plan

const exams = () => store.items('event').filter(e => e.exam && e.date)
  .sort((a, b) => a.date.localeCompare(b.date) || String(a.start || '').localeCompare(String(b.start || '')));
const sessionsOf = id => store.items('task').filter(t => t.plusExam === id)
  .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.start || '').localeCompare(String(b.start || '')));
const daysLeft = d => D.diffDays(today(), d);
const relLower = d => { const r = D.relDay(d, today()); return /^(Today|Tomorrow|Yesterday)$/.test(r) ? r.toLowerCase() : r; };
const countdown = n => (n < 0 ? 'over' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);
const studyWindow = () => [Math.max(8, store.prefs.dayStart ?? 7) * 60, Math.min(21, store.prefs.dayEnd ?? 22) * 60];
const courseOf = e => (e.exam && e.exam.course) || e.title;

/**
 * Revision sessions for one exam: a first pass per topic spread over the first half of the time left,
 * reviews 1, 3, 7 and 14 days after each first pass, and a long final review the day before the exam.
 * Every session goes into a free slot; days hold at most perDay sessions (the final review is extra).
 * (Kept for reference and tests; the app plans with planJoint, which handles several exams at once.)
 */
export function planSessions({ topics, from, examDate, minutes = 90, perDay = 2, today: t0 = D.today(), nowMin: n0 = 0, window = [480, 1260], busy = () => [] }) {
  const first = from && from > t0 ? from : t0;
  const last = D.addDays(examDate, -1);
  if (first > last) return { sessions: [], unplaced: [], error: 'There are no days left before the exam.' };
  const days = [];
  for (let d = first; d <= last; d = D.addDays(d, 1)) days.push(d);
  const N = days.length;
  const list = topics && topics.length ? topics : ['Everything'];
  const review = Math.max(30, Math.round(minutes / 30) * 15);
  const finalLen = Math.min(240, minutes * 2);
  const span = Math.max(1, Math.floor(N * 0.5));
  const want = [];
  list.forEach((topic, i) => {
    const at = list.length === 1 ? 0 : Math.floor((i * span) / list.length);
    want.push({ topic, kind: 'learn', at, len: minutes, order: i });
    [1, 3, 7, 14].forEach((gap, k) => { if (at + gap < N - 1) want.push({ topic, kind: 'review', step: k + 1, at: at + gap, len: review, order: i }); });
  });
  want.push({ topic: 'All topics', kind: 'final', at: N - 1, len: finalLen, order: list.length });
  const rank = { learn: 0, review: 1, final: 2 };
  want.sort((a, b) => a.at - b.at || rank[a.kind] - rank[b.kind] || a.order - b.order);

  const load = new Map(), taken = new Map(), lastOn = new Map();
  const slot = (d, len) => {
    let [ws, we] = window;
    if (d === t0) ws = Math.max(ws, ceil15(n0 + 15));
    const blocks = [...busy(d), ...(taken.get(d) || [])].sort((a, b) => a[0] - b[0]);
    let cur = ceil15(ws);
    for (const [s, e] of blocks) {
      if (e <= cur) continue;
      if (s - cur >= len) break;
      cur = Math.max(cur, ceil15(e));
    }
    return cur + len <= we ? cur : null;
  };
  const sessions = [], unplaced = [];
  for (const s of want) {
    let order = [];
    if (s.kind === 'final') for (let i = N - 1; i >= 0; i--) order.push(i);
    else if (s.kind === 'review') {
      if (!lastOn.has(s.topic)) { unplaced.push(s); continue; }
      for (let i = Math.max(s.at, lastOn.get(s.topic) + 1); i < N - 1; i++) order.push(i);
    } else {
      for (let i = s.at; i < N; i++) order.push(i);
      for (let i = s.at - 1; i >= 0; i--) order.push(i);
    }
    let put = null;
    for (const i of order) {
      const d = days[i];
      if (s.kind !== 'final' && (load.get(d) || 0) >= perDay) continue;
      const t = slot(d, s.len);
      if (t != null) { put = { d, t, i }; break; }
    }
    if (!put) { unplaced.push(s); continue; }
    load.set(put.d, (load.get(put.d) || 0) + 1);
    if (!taken.has(put.d)) taken.set(put.d, []);
    taken.get(put.d).push([put.t, put.t + s.len]);
    if (s.kind !== 'final') lastOn.set(s.topic, put.i);
    sessions.push({ topic: s.topic, kind: s.kind, step: s.step || 0, date: put.d, start: put.t, len: s.len });
  }
  sessions.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
  return { sessions, unplaced, first, last };
}

const GAPS = [1, 3, 7, 14];

/**
 * Study sessions for several exams at once.
 * Each exam gets a first pass per topic (spread over the first half of its time), reviews 1, 3, 7 and
 * 14 days later, and a long final review on the last free day before it. A day holds at most `cap`
 * sessions for all exams together (sessions already there count too) and at most perDay of one exam
 * (finals not counted). Sessions that cannot go on their day move to the next one, oldest first, so a
 * busy week delays work instead of dropping it. Topics learned before (done sessions) are not repeated;
 * their reviews continue.
 * exams: [{ id, date, topics, from, minutes, perDay, learned: { topic: ymd }, reviewsDone: { topic: n }, finalDone }]
 */
export function planJoint({ exams: list, today: t0, nowMin: n0 = 0, window = [480, 1260], busy = () => [], cap = 3, load = () => 0, breakMin = 15 }) {
  const sessions = [], unplaced = [], info = new Map();
  const taken = new Map(), count = new Map(), countEx = new Map(), memo = new Map();
  const busyD = d => { if (!memo.has(d)) memo.set(d, busy(d) || []); return memo.get(d); };
  const dayLoad = d => (load(d) || 0) + (count.get(d) || 0);
  const exLoad = (id, d) => countEx.get(`${id}|${d}`) || 0;
  const slot = (d, len) => {
    let [ws, we] = window;
    if (d === t0) ws = Math.max(ws, ceil15(n0 + 15));
    const blocks = [...busyD(d), ...(taken.get(d) || [])].sort((a, b) => a[0] - b[0]);
    let cur = ceil15(ws);
    for (const [s, e] of blocks) {
      if (e <= cur) continue;
      if (s - cur >= len) break;
      cur = Math.max(cur, ceil15(e));
    }
    return cur + len <= we ? cur : null;
  };
  const put = (X, c, d, t) => {
    if (!taken.has(d)) taken.set(d, []);
    taken.get(d).push([t, t + c.len + breakMin]);
    count.set(d, (count.get(d) || 0) + 1);
    if (c.kind !== 'final') countEx.set(`${X.ex.id}|${d}`, exLoad(X.ex.id, d) + 1);
    sessions.push({ examId: X.ex.id, topic: c.topic, kind: c.kind, step: c.step || 0, date: d, start: t, len: c.len });
    info.get(X.ex.id).count++;
  };

  const E = [], reviews = [], learns = [];
  // The next review of a topic: the first step whose day is still ahead, never on or after the final-review day.
  const nextReview = (X, topic, learnDay, step, after) => {
    for (let k = step; k < GAPS.length; k++) {
      const ideal = D.addDays(learnDay, GAPS[k]);
      if (ideal <= after) continue;
      if (ideal >= X.last) return;
      reviews.push({ X, topic, kind: 'review', step: k + 1, len: X.review, due: ideal, learnDay });
      return;
    }
  };
  for (const ex of list) {
    info.set(ex.id, { count: 0, unplaced: 0, error: '' });
    const last = D.addDays(ex.date, -1);
    const first = ex.from && ex.from > t0 ? ex.from : t0;
    if (first > last) { info.get(ex.id).error = 'There are no days left before the exam.'; continue; }
    const N = D.diffDays(first, last) + 1;
    const minutes = ex.minutes || 90;
    const X = { ex, first, last, perDay: ex.perDay || 2, review: Math.max(30, Math.round(minutes / 30) * 15), finalLen: Math.min(240, minutes * 2) };
    E.push(X);
    const topics = ex.topics && ex.topics.length ? ex.topics : ['Everything'];
    const learned = ex.learned || {}, done = ex.reviewsDone || {};
    const todo = topics.filter(t => !learned[t]);
    const span = Math.max(1, Math.floor(N * 0.5));
    todo.forEach((topic, i) => learns.push({ X, topic, kind: 'learn', len: minutes, order: i, due: D.addDays(first, todo.length === 1 ? 0 : Math.floor((i * span) / todo.length)) }));
    for (const topic of topics) {
      const ld = learned[topic];
      if (!ld) continue;
      const k0 = Math.min(GAPS.length, done[topic] || 0);
      // a review that was due before today: one catch-up today, then the remaining steps
      let overdue = -1;
      for (let k = k0; k < GAPS.length; k++) if (D.addDays(ld, GAPS[k]) < t0) overdue = k;
      if (overdue >= 0 && t0 < last) reviews.push({ X, topic, kind: 'review', step: overdue + 1, len: X.review, due: t0, learnDay: ld });
      else nextReview(X, topic, ld, k0, D.addDays(t0, -1));
    }
  }

  // 1. Final reviews first, on the latest day that fits (the day before the exam if it can).
  for (const X of [...E].sort((a, b) => a.ex.date.localeCompare(b.ex.date))) {
    if (X.ex.finalDone) continue;
    let ok = false;
    for (let d = X.last; d >= X.first; d = D.addDays(d, -1)) {
      const t = slot(d, X.finalLen);
      if (t != null) { put(X, { topic: 'All topics', kind: 'final', len: X.finalLen }, d, t); ok = true; break; }
    }
    if (!ok) { unplaced.push({ examId: X.ex.id, topic: 'All topics', kind: 'final' }); info.get(X.ex.id).unplaced++; }
  }

  // 2. Day by day: everything that is due, oldest first; what does not fit moves to the next day.
  const end = E.reduce((m, X) => (X.last > m ? X.last : m), t0);
  const rank = { learn: 0, review: 1 };
  for (let d = t0; d <= end; d = D.addDays(d, 1)) {
    const cands = [
      ...reviews.filter(r => !r.done && r.due <= d && d < r.X.last && d >= r.X.first),
      ...learns.filter(l => !l.done && l.due <= d && d <= l.X.last && d >= l.X.first),
    ].sort((a, b) => a.due.localeCompare(b.due) || rank[a.kind] - rank[b.kind] || a.X.ex.date.localeCompare(b.X.ex.date) || (a.order || 0) - (b.order || 0));
    for (const c of cands) {
      if (dayLoad(d) >= cap) break;
      if (exLoad(c.X.ex.id, d) >= c.X.perDay) continue;
      const t = slot(d, c.len);
      if (t == null) continue;
      put(c.X, c, d, t);
      c.done = true;
      if (c.kind === 'learn') nextReview(c.X, c.topic, d, 0, d);
      else nextReview(c.X, c.topic, c.learnDay, c.step, d);
    }
  }
  for (const c of [...learns, ...reviews]) {
    if (c.done) continue;
    unplaced.push({ examId: c.X.ex.id, topic: c.topic, kind: c.kind, step: c.step || 0 });
    info.get(c.X.ex.id).unplaced++;
  }
  sessions.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
  return { sessions, unplaced, info };
}

const sessionTitle = (course, s) => (s.kind === 'final' ? `${course}: final review` : s.kind === 'review' ? `${course} review: ${s.topic}` : `${course}: ${s.topic}`);
const kindText = s => (s.kind === 'final' ? 'Final review of all topics' : s.kind === 'review' ? `Review ${s.step}` : 'First pass');

function ensureExamCalendar(id) {
  if (id !== 'cal-exams' || store.calendars().some(c => c.id === 'cal-exams')) return id;
  store.upsertCalendar({ id: 'cal-exams', name: 'Exams', color: 'crimson', order: 90 });
  return id;
}

/** What planJoint needs to know about one exam, including what is already done. */
function examInput(e) {
  const cfg = e.exam || {};
  const learned = {}, reviewsDone = {};
  let finalDone = false;
  for (const t of sessionsOf(e.id)) {
    if (!t.done) continue;
    const day = t.doneAt > 1e12 ? D.today(new Date(t.doneAt)) : t.date;
    if (t.plusKind === 'learn' && t.plusTopic && day && (!learned[t.plusTopic] || day < learned[t.plusTopic])) learned[t.plusTopic] = day;
    if (t.plusKind === 'review' && t.plusTopic) reviewsDone[t.plusTopic] = (reviewsDone[t.plusTopic] || 0) + 1;
    if (t.plusKind === 'final') finalDone = true;
  }
  return { id: e.id, date: e.date, topics: cfg.topics, from: cfg.from, minutes: cfg.minutes || 90, perDay: cfg.perDay || 2, learned, reviewsDone, finalDone };
}

/**
 * Plans the given exams together and saves the sessions. Open sessions of those exams are replaced
 * (finished ones stay); sessions of other exams stay where they are and count towards each day's limit.
 */
function planExams(ids) {
  const d0 = today();
  const list = exams().filter(e => ids.includes(e.id) && D.diffDays(d0, e.date) >= 1);
  if (!list.length) return { sessions: [], unplaced: [], created: [], removed: [], ids: [], error: 'There is no exam with days left to plan for.' };
  const set = new Set(list.map(e => e.id));
  const old = store.items('task').filter(t => set.has(t.plusExam) && !t.done);
  const removed = old.map(clone);
  for (const t of old) store.remove(t.id);
  const loadMap = new Map();
  for (const t of store.items('task')) if (t.plusExam && t.date) loadMap.set(t.date, (loadMap.get(t.date) || 0) + 1);
  const cap = Math.max(1, +P.studyCap || 3);
  const res = planJoint({
    exams: list.map(examInput), today: d0, nowMin: nowMin(), window: studyWindow(), cap,
    busy: day => busyOn(day, { buffer: 10 }), load: day => loadMap.get(day) || 0,
  });
  const byId = new Map(list.map(e => [e.id, e]));
  const tasks = res.sessions.map(s => {
    const e = byId.get(s.examId), course = courseOf(e);
    return {
      type: 'task', title: sessionTitle(course, s), date: s.date, start: D.fromMin(s.start), done: false,
      priority: s.kind === 'final' ? 2 : s.kind === 'learn' ? 1 : 0,
      notes: `${kindText(s)} · ${s.len} min, for the ${course} exam on ${D.fmtDay(e.date)}.`,
      checklist: [], repeat: null, doneDates: [], calendarId: e.calendarId,
      plusExam: e.id, plusKind: s.kind, plusTopic: s.topic, plusMin: s.len, plusStep: s.step,
    };
  });
  const created = tasks.length ? store.upsertMany(tasks) : [];
  return { ...res, ids: list.map(e => e.id), cap, created: created.map(t => t.id), removed };
}

function undoPlanResult(r) {
  if (!r) return;
  for (const id of r.created || []) store.remove(id);
  if (r.removed && r.removed.length) store.upsertMany(r.removed);
}

// ================================================================ the dialog

let dlgEl = null;
let view = null;   // which screen is showing: 'briefing' | 'shutdown' | 'closed' | 'exams' | 'activity'

function dlg() {
  if (dlgEl) return dlgEl;
  dlgEl = document.createElement('dialog');
  dlgEl.id = 'plus';
  dlgEl.className = 'sheet plus-dlg';
  dlgEl.setAttribute('aria-label', 'Kairos Plus');
  document.body.appendChild(dlgEl);
  dlgEl.addEventListener('click', e => { if (e.target === dlgEl) closeDlg(); else onDlgClick(e); });
  dlgEl.addEventListener('change', onDlgChange);
  dlgEl.addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'pl-exam-form') saveExamForm(true); });
  dlgEl.addEventListener('close', () => { view = null; SD = null; BR = null; LAST = null; });
  initSwipe(dlgEl);
  return dlgEl;
}

function showDlg(name, html, wide = false) {
  const d = dlg();
  view = name;
  d.classList.toggle('wide', wide);
  d.innerHTML = html;
  if (!d.open) d.showModal();
  d.scrollTop = 0;
}

function closeDlg() { if (dlgEl && dlgEl.open) dlgEl.close(); }

const top = (title, sub = '', extra = '') => `<header class="pl-top"><button type="button" class="ib" data-p="close" aria-label="Close">${icon('x')}</button>
  <div class="pl-ttl"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div>${extra}</header>`;

// ================================================================ 1. morning briefing

let BR = null;   // the briefing's task rows, fixed when it opens: ticked tasks stay so a second tap undoes it

function openDue(d) {
  return store.items('task').map(t => ({ t, du: taskDue(t, d) })).filter(x => !x.du.done && x.du.date && x.du.date <= d)
    .sort((a, b) => a.du.date.localeCompare(b.du.date) || (b.t.priority || 0) - (a.t.priority || 0) || String(a.t.start || '99').localeCompare(String(b.t.start || '99')));
}

function briefingRows(d) {
  const open = openDue(d);
  if (!BR) return open;
  const rows = [];
  for (const k of BR) {
    const i = k.lastIndexOf('@'), t = store.get(k.slice(0, i)), date = k.slice(i + 1);
    if (t) rows.push({ t, du: { date, done: t.repeat ? (t.doneDates || []).includes(date) : !!t.done } });
  }
  for (const x of open) if (!BR.includes(`${x.t.id}@${x.du.date}`)) rows.push(x);
  return rows;
}

function briefingHtml() {
  const p = store.prefs, d = today(), now = nowMin();
  const greet = now < 300 ? 'Still up?' : now < 720 ? 'Good morning' : now < 1020 ? 'Good afternoon' : 'Good evening';
  const data = Cal.collect(d, d, { ...p, showTasks: false, showNotes: false });
  const evs = data.evs.filter(o => o.date <= d && o.endDate >= d);
  const allDay = evs.filter(o => o.allDay);
  const startOf = o => (o.date < d ? 0 : D.toMin(o.start));
  const endOf = o => (o.endDate > d ? 1440 : D.toMin(o.end));
  const timed = evs.filter(o => !o.allDay).sort((a, b) => startOf(a) - startOf(b));
  const rows = briefingRows(d);
  const due = rows.filter(x => !x.du.done);
  const dayEnd = (p.dayEnd ?? 22) * 60;
  const gaps = gapsBetween(busyOn(d), Math.max(ceil15(now), (p.dayStart ?? 7) * 60), dayEnd, 30);
  const freeMin = gaps.reduce((s, [a, b]) => s + b - a, 0);
  const pick1 = due.find(x => !x.t.start) || due[0];
  const upcoming = exams().filter(e => daysLeft(e.date) >= 0).slice(0, 4);
  const yest = journalEntry(D.addDays(d, -1));
  const off = Cal.ghosts ? Cal.ghosts(d, d, p) : []; // every-2-weeks events that skip this week
  const legs = dayTravel(d, data.evs);
  const out = legs.find(l => l.kind === 'out'), back = legs.find(l => l.kind === 'back');

  const evRow = o => {
    const s = startOf(o), e = endOf(o);
    const state = e <= now ? ' past' : s <= now ? ' now' : '';
    return `<li class="pl-ev${state}" style="--c:${o.color}"><button type="button" data-p="open" data-key="${esc(o.key)}">
      <span class="pl-time">${o.date < d ? 'until' : fmtM(s)}<small>${o.endDate > d ? 'tomorrow' : fmtM(e)}</small></span>
      <span class="pl-what"><b>${esc(o.title)}${state === ' now' ? ' <i class="pl-now">now</i>' : ''}</b>${o.item.location ? `<small>${icon('pin')}${esc(o.item.location)}</small>` : ''}</span></button></li>`;
  };
  const taskRow = ({ t, du }) => `<li class="pl-task${du.done ? ' done' : ''}" style="--c:${calColor(t.calendarId)}">
    <button type="button" class="box" data-p="tick" data-id="${esc(t.id)}" data-date="${du.date}" role="checkbox" aria-checked="${du.done}" aria-label="Done: ${esc(t.title)}">${icon('check')}</button>
    <button type="button" class="pl-tt" data-p="open" data-key="${esc(t.id)}@${du.date}"><b>${t.priority ? `<span class="prio p${t.priority}">${'!'.repeat(t.priority)}</span> ` : ''}${esc(t.title)}</b><small class="${!du.done && du.date < d ? 'late' : ''}">${du.done ? 'done' : dueText(du, t, d)}</small></button></li>`;
  const examRow = e => {
    const ss = sessionsOf(e.id), done = ss.filter(t => t.done).length, n = daysLeft(e.date);
    return `<li class="pl-exrow" style="--c:${calColor(e.calendarId)}"><button type="button" data-p="exams">
      <span class="pl-cd"><b>${n}</b><small>${n === 1 ? 'day' : 'days'}</small></span>
      <span class="pl-what"><b>${esc(e.title)}</b><small>${D.fmtDay(e.date)}${e.start ? ` ${fmtT(e.start)}` : ''}${ss.length ? ` · ${done}/${ss.length} sessions done` : ''}</small></span></button></li>`;
  };
  const trip = (l, text) => `<p class="pl-trip${now >= l.e ? ' past' : ''}">${icon(l.kind === 'back' ? 'home' : 'bus')}<span>${text}</span></p>`;

  const stats = [`<span><b>${timed.length + allDay.length}</b> ${timed.length + allDay.length === 1 ? 'event' : 'events'}</span>`,
    `<span><b>${due.length}</b> ${due.length === 1 ? 'task' : 'tasks'} due</span>`,
    `<span><b>${freeMin >= 60 ? `${Math.floor(freeMin / 60)} h${freeMin % 60 ? ` ${freeMin % 60}` : ''}` : `${freeMin} min`}</b> free${now > (p.dayStart ?? 7) * 60 ? ' from now' : ''}</span>`];
  const sayBtn = TTS ? `<button type="button" class="btn sm pl-say" data-p="say-brief" title="Jarvis reads it to you (Shift J)">${icon('speaker')}Read it to me</button>` : '';
  return `${top(greet, `${dayName(d)} · week ${D.isoWeek(d)}`, sayBtn)}
  <div class="pl-body">
    <div class="pl-stats">${stats.join('')}</div>
    <section class="pl-sec"><h3 class="pl-h">${icon('calendar')}Today</h3>
      ${out ? trip(out, `Leave home by <b>${fmtM(out.s)}</b> · ${D.fmtDuration(out.min)} door to door${out.len > out.min ? ` + ${out.len - out.min} min buffer` : ''}`) : ''}
      ${timed.length || allDay.length ? `<ul class="pl-list">${allDay.map(o => `<li class="pl-ev allday" style="--c:${o.color}"><button type="button" data-p="open" data-key="${esc(o.key)}"><span class="pl-time">all day</span><span class="pl-what"><b>${esc(o.title)}</b>${o.item.location ? `<small>${icon('pin')}${esc(o.item.location)}</small>` : ''}</span></button></li>`).join('')}${timed.map(evRow).join('')}</ul>`
        : '<p class="pl-empty">Nothing on the calendar today.</p>'}
      ${back ? trip(back, `Home around <b>${fmtM(back.arrive)}</b>`) : ''}
      ${off.map(o => `<p class="pl-off" style="--c:${o.color}"><b>${esc(o.title)}</b> is not this week${o.next ? ` · next ${esc(relLower(o.next))}` : ''}</p>`).join('')}</section>
    <section class="pl-sec"><h3 class="pl-h">${icon('clock')}First free time</h3>
      ${gaps.length ? `<p class="pl-gap"><b>${fmtM(gaps[0][0])}–${fmtM(gaps[0][1])}</b> · ${D.fmtDuration(gaps[0][1] - gaps[0][0])}${pick1 ? `<span>Good for: ${esc(pick1.t.title)}</span>` : ''}</p>` : '<p class="pl-empty">No free block of 30 minutes or more left today.</p>'}</section>
    <section class="pl-sec"><h3 class="pl-h">${icon('tasks')}Due</h3>
      ${rows.length ? `<ul class="pl-list">${rows.slice(0, 10).map(taskRow).join('')}</ul>${rows.length > 10 ? `<p class="pl-more">and ${rows.length - 10} more on the Tasks page</p>` : ''}` : '<p class="pl-empty">Nothing due. A good day to get ahead.</p>'}
      ${rows.length && !due.length ? '<p class="pl-empty">All done. A good day to get ahead.</p>' : ''}</section>
    ${upcoming.length ? `<section class="pl-sec"><h3 class="pl-h">${icon('grad')}Exams</h3><ul class="pl-list">${upcoming.map(examRow).join('')}</ul></section>` : ''}
    ${yest && yest.text ? `<section class="pl-sec"><h3 class="pl-h">${icon('note')}Yesterday you wrote</h3><blockquote class="pl-quote">${esc(yest.text)}</blockquote></section>` : ''}
  </div>
  <footer class="pl-foot"><label class="check-line"><input type="checkbox" data-pref="briefing"${P.briefing ? ' checked' : ''}> Show every morning</label><span class="grow"></span><button type="button" class="btn primary" data-p="close">${now < 720 ? 'Start the day' : 'Done'}</button></footer>`;
}

function openBriefing() {
  P.lastBriefing = today(); saveP();
  BR = openDue(today()).map(x => `${x.t.id}@${x.du.date}`);
  showDlg('briefing', briefingHtml());
}

function maybeBriefing() {
  const d = today(), now = nowMin();
  if (!P.briefing || P.lastBriefing === d || now < 240 || now >= 900) return;
  if (!store.items().length || document.querySelector('dialog[open]') || jvOpen()) return;
  openBriefing();
}

// ================================================================ 2. evening shutdown

let SD = null;   // { d, rows: [{ t, du }], choice: Map(id → 'done' | 'tomorrow' | 'keep') }
let LAST = null;  // undo for the last "close the day", while its summary is open

let eveningToast = null; // close function of the "Time to close the day" toast, so it goes away once the day is being closed

function openShutdown() {
  if (eveningToast) { eveningToast(); eveningToast = null; }
  const d = today();
  const rows = store.items('task').map(t => ({ t, du: taskDue(t, d) })).filter(x => !x.du.done && x.du.date && x.du.date <= d)
    .sort((a, b) => a.du.date.localeCompare(b.du.date) || (b.t.priority || 0) - (a.t.priority || 0) || String(a.t.title).localeCompare(String(b.t.title)));
  SD = { d, rows, choice: new Map(rows.map(r => [r.t.id, r.t.repeat ? 'keep' : 'tomorrow'])) };
  showDlg('shutdown', shutdownHtml());
}

function shutdownHtml() {
  const { d, rows } = SD;
  const doneToday = (contributions().get(d) || []).filter(x => x.kind === 'task');
  const entry = journalEntry(d);
  const row = ({ t, du }) => {
    const c = SD.choice.get(t.id);
    const btn = (v, label, ic) => `<button type="button" data-sd="${v}" aria-pressed="${c === v}" class="${c === v ? 'on' : ''}">${ic ? icon(ic) : ''}${label}</button>`;
    return `<li class="sd-row" data-id="${esc(t.id)}" data-choice="${c}" style="--c:${calColor(t.calendarId)}">
      <div class="sd-main"><b>${t.priority ? `<span class="prio p${t.priority}">${'!'.repeat(t.priority)}</span> ` : ''}${esc(t.title)}</b><small class="${du.date < d ? 'late' : ''}">${dueText(du, t, d)}${t.repeat ? ' · repeats' : ''}</small></div>
      <div class="seg sd-seg">${btn('done', 'Done', 'check')}${t.repeat ? '' : btn('tomorrow', 'Tomorrow')}${btn('keep', 'Keep')}</div></li>`;
  };
  return `${top('Close the day', dayName(d))}
  <div class="pl-body">
    <p class="pl-lead">${doneToday.length ? `You finished <b>${plural(doneToday.length, 'task')}</b> today.` : 'Nothing ticked off yet today.'} ${rows.length ? `${plural(rows.length, 'task')} still open.` : 'Nothing left open.'}</p>
    ${doneToday.length ? `<ul class="sd-done">${doneToday.slice(0, 12).map(x => `<li>${icon('check')}${esc(x.title)}</li>`).join('')}</ul>` : ''}
    ${rows.length ? `<section class="pl-sec"><h3 class="pl-h">${icon('tasks')}Still open</h3>
      <p class="hint sd-hint">Open tasks move to tomorrow unless you change them. Swipe right for done, left for tomorrow.</p>
      <ul class="sd-list">${rows.map(row).join('')}</ul>
      <div class="sd-all"><button type="button" class="btn sm ghost" data-p="sd-all" data-v="tomorrow">All to tomorrow</button><button type="button" class="btn sm ghost" data-p="sd-all" data-v="keep">Keep all</button></div></section>` : ''}
    <section class="pl-sec"><h3 class="pl-h">${icon('note')}One line for your journal</h3>
      <input id="sd-line" class="pl-input" maxlength="280" value="${esc((entry && entry.text) || '')}" placeholder="What mattered today?" autocomplete="off" enterkeyhint="done"></section>
  </div>
  <footer class="pl-foot"><label class="check-line"><input type="checkbox" data-pref="shutdownOn"${P.shutdownOn ? ' checked' : ''}> Remind me at</label><input type="time" id="sd-at" value="${esc(P.shutdownAt)}" aria-label="Reminder time"><span class="grow"></span><button type="button" class="btn primary" data-p="sd-close">${icon('moon')}Close the day</button></footer>`;
}

function setChoice(id, v) {
  if (!SD) return;
  const r = SD.rows.find(x => x.t.id === id);
  if (!r || (v === 'tomorrow' && r.t.repeat)) return;
  SD.choice.set(id, v);
  const li = dlg().querySelector(`.sd-row[data-id="${CSS.escape(id)}"]`);
  if (!li) return;
  li.dataset.choice = v;
  li.querySelectorAll('[data-sd]').forEach(b => { const on = b.dataset.sd === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}

function closeDay() {
  const { d, rows } = SD;
  const tomorrow = D.addDays(d, 1);
  const before = [];
  let moved = 0;
  for (const { t, du } of rows) {
    const c = SD.choice.get(t.id);
    const cur = store.get(t.id);
    if (!cur || c === 'keep') continue;
    before.push(clone(cur));
    if (c === 'done') {
      if (cur.repeat) store.upsert({ ...cur, doneDates: [...new Set([...(cur.doneDates || []), du.date])].sort() });
      else store.upsert({ ...cur, done: true, doneAt: Date.now() });
    } else if (c === 'tomorrow' && !cur.repeat) { store.upsert({ ...cur, date: tomorrow }); moved++; }
  }
  const done = (contributions().get(d) || []).filter(x => x.kind === 'task').length;
  const text = (dlg().querySelector('#sd-line').value || '').trim();
  const prevNote = journalNote(d.slice(0, 7));
  const prevCopy = prevNote ? clone(prevNote) : null;
  const saved = saveJournal(d, { text, done, moved, at: Date.now() });
  haptic(12);
  showDlg('closed', `${top('Day closed', dayName(d))}
    <div class="pl-body pl-closed">
      <div class="pl-bigcheck">${icon('check')}</div>
      <p class="pl-lead"><b>${plural(done, 'task')} done</b>${moved ? ` · ${moved} moved to tomorrow` : ''}${text ? `<br><span class="faint">“${esc(text)}”</span>` : ''}</p>
      ${heatmapHtml(12, { ring: d })}
      <p class="hint">Today's square is circled. Every closed day counts.</p>
    </div>
    <footer class="pl-foot"><button type="button" class="btn ghost" data-p="sd-undo">Undo</button><span class="grow"></span><button type="button" class="btn primary" data-p="close">Good night</button></footer>`);
  LAST = () => { for (const b of before) store.restore(b); if (prevCopy) store.restore(prevCopy); else store.remove(saved.id); };
  updateZap();
}

function shutdownDue() {
  if (!P.shutdownOn) return false;
  const d = today();
  return nowMin() >= D.toMin(P.shutdownAt || '21:00') && !closedOn(d);
}

function eveningCheck() {
  updateZap();
  const d = today();
  if (!shutdownDue() || P.lastPrompt === d || !store.items().length) return;
  P.lastPrompt = d; saveP();
  eveningToast = toast('Time to close the day.', { action: 'Close the day', onAction: () => { eveningToast = null; openShutdown(); }, timeout: 20000 }) || null;
}

// ---------------------------------------------------------------- swipe a task row: right = done, left = tomorrow
function initSwipe(root) {
  let s = null;
  root.addEventListener('pointerdown', e => {
    const li = e.target.closest('.sd-row');
    if (!li || e.target.closest('button, input') || e.button > 0) return;
    s = { li, x: e.clientX, y: e.clientY, dx: 0, id: e.pointerId, on: false };
  });
  root.addEventListener('pointermove', e => {
    if (!s || e.pointerId !== s.id) return;
    s.dx = e.clientX - s.x;
    if (!s.on && Math.abs(s.dx) > 10 && Math.abs(s.dx) > Math.abs(e.clientY - s.y)) { s.on = true; s.li.setPointerCapture(e.pointerId); s.li.classList.add('dragging'); }
    if (!s.on) return;
    s.li.style.transform = `translateX(${Math.max(-140, Math.min(140, s.dx))}px)`;
    s.li.dataset.swipe = s.dx > 70 ? 'done' : s.dx < -70 ? 'tomorrow' : '';
  });
  const end = () => {
    if (!s) return;
    const { li, dx, on } = s;
    s = null;
    li.classList.remove('dragging');
    li.style.transform = '';
    delete li.dataset.swipe;
    if (!on) return;
    const rep = SD && SD.rows.some(x => x.t.id === li.dataset.id && x.t.repeat);
    if (dx > 70) { setChoice(li.dataset.id, 'done'); haptic(); }
    else if (dx < -70) { setChoice(li.dataset.id, rep ? 'keep' : 'tomorrow'); haptic(); }
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
}

// ================================================================ 11. exams and study plan

let EX = { screen: 'list', id: null, result: null };

function openExams(screen = 'list', id = null) {
  EX = { screen, id, result: null };
  renderExams();
}

function renderExams() {
  if (EX.screen === 'form') return showDlg('exams', examFormHtml());
  if (EX.screen === 'plan') return showDlg('exams', planResultHtml());
  if (EX.screen === 'sessions') return showDlg('exams', sessionsHtml());
  showDlg('exams', examListHtml());
}

function examListHtml() {
  const list = exams();
  const up = list.filter(e => daysLeft(e.date) >= 0), past = list.filter(e => daysLeft(e.date) < 0);
  const plannable = up.filter(e => daysLeft(e.date) >= 1);
  const card = e => {
    const ss = sessionsOf(e.id), done = ss.filter(t => t.done).length, n = daysLeft(e.date);
    const next = ss.find(t => !t.done && t.date >= today());
    const pct = ss.length ? Math.round((done / ss.length) * 100) : 0;
    return `<li class="pl-exam${n < 0 ? ' past' : ''}" style="--c:${calColor(e.calendarId)}">
      <div class="pl-exam-head"><span class="pl-cd big"><b>${n < 0 ? '✓' : n}</b><small>${n < 0 ? 'done' : n === 1 ? 'day' : 'days'}</small></span>
        <span class="pl-what"><b>${esc(e.title)}</b><small>${dayName(e.date)}${e.start ? ` · ${fmtT(e.start)}` : ''}${e.location ? ` · ${esc(e.location)}` : ''}</small></span></div>
      ${ss.length ? `<div class="pl-prog" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
        <p class="pl-exam-sub">${done} of ${ss.length} sessions done${next ? ` · next ${relLower(next.date)}${next.start ? ` ${fmtT(next.start)}` : ''}: ${esc(next.plusTopic || next.title)}` : ''}</p>`
        : `<p class="pl-exam-sub">${n >= 0 ? 'No study plan yet.' : ''}</p>`}
      <div class="pl-exam-acts">
        ${n >= 1 ? `<button type="button" class="btn sm" data-p="ex-plan" data-id="${esc(e.id)}" title="Plans this exam around the sessions of your other exams">${icon('sparkle')}${ss.length ? 'Re-plan' : 'Plan sessions'}</button>` : ''}
        ${ss.length ? `<button type="button" class="btn sm ghost" data-p="ex-sessions" data-id="${esc(e.id)}">Sessions</button>` : ''}
        <button type="button" class="btn sm ghost" data-p="ex-edit" data-id="${esc(e.id)}">Edit</button></div></li>`;
  };
  const capSel = `<select data-cap aria-label="Sessions a day for all exams together">${[1, 2, 3, 4, 5, 6].map(n => `<option value="${n}"${n === (+P.studyCap || 3) ? ' selected' : ''}>${n}</option>`).join('')}</select>`;
  return `${top('Exams', up.length ? `${up.length} coming up` : 'Countdown and study plan', `${plannable.length > 1 ? `<button type="button" class="btn sm" data-p="ex-planall">${icon('sparkle')}Plan all</button>` : ''}<button type="button" class="btn sm primary" data-p="ex-new">${icon('plus')}Add exam</button>`)}
  <div class="pl-body">
    ${up.length ? `<div class="pl-capline">${icon('sliders')}<span>All exams together: at most</span>${capSel}<span>study sessions a day</span></div>
    <ul class="pl-exams">${up.map(card).join('')}</ul>
    <p class="hint pl-plan-hint">Plans share your free time: every exam gets its sessions, no day gets more than the limit above, and classes${P.travelOn && homePlace() ? ', travel' : ''} and your other sessions stay free.</p>` : `<div class="pl-emptybox">${icon('grad')}<p><b>No exams yet.</b> Add one with its topics, and Kairos plans study sessions in your free time: a first pass for each topic, short reviews 1, 3, 7 and 14 days later, and a long final review the day before.</p><button type="button" class="btn primary" data-p="ex-new">${icon('plus')}Add an exam</button></div>`}
    ${past.length ? `<h3 class="pl-h">Past</h3><ul class="pl-exams">${past.slice(-5).reverse().map(card).join('')}</ul>` : ''}
  </div>`;
}

function examFormHtml() {
  const e = EX.id ? store.get(EX.id) : null;
  const c = (e && e.exam) || {};
  const d = today();
  const calOpts = [...store.calendars().map(x => [x.id, x.name])];
  if (!calOpts.some(([id]) => id === 'cal-exams')) calOpts.push(['cal-exams', 'Exams (new calendar)']);
  const calSel = e ? e.calendarId : 'cal-exams';
  const opt = (v, label, cur) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`;
  return `${top(e ? 'Edit exam' : 'Add an exam', '', '')}
  <form id="pl-exam-form" class="pl-body pl-form" novalidate>
    <div class="ed-field"><label for="ex-course">Course</label><input id="ex-course" name="course" required value="${esc(c.course || '')}" placeholder="e.g. QM2" autocomplete="off"></div>
    <div class="pl-row">
      <div class="ed-field"><label for="ex-date">Date</label><input id="ex-date" type="date" name="date" required value="${esc((e && e.date) || '')}" min="${D.addDays(d, -365)}"></div>
      <div class="ed-field"><label for="ex-time">Time</label><input id="ex-time" type="time" name="time" value="${esc((e && e.start) || '')}" step="300"></div>
    </div>
    <div class="ed-field"><label for="ex-room">Room</label><input id="ex-room" name="room" value="${esc((e && e.location) || '')}" placeholder="Optional" autocomplete="off"></div>
    <div class="ed-field"><label for="ex-topics">Topics, one per line</label><textarea id="ex-topics" name="topics" rows="6" placeholder="Angular momentum&#10;Perturbation theory&#10;Scattering">${esc((c.topics || []).join('\n'))}</textarea></div>
    <div class="pl-row">
      <div class="ed-field"><label for="ex-from">Start studying</label><input id="ex-from" type="date" name="from" value="${esc(c.from || '')}"></div>
      <div class="ed-field"><label for="ex-min">Session</label><select id="ex-min" name="minutes">${[45, 60, 90, 120].map(m => opt(m, `${m} min`, c.minutes || 90)).join('')}</select></div>
      <div class="ed-field"><label for="ex-per">This exam, per day</label><select id="ex-per" name="perDay">${[1, 2, 3, 4].map(n => opt(n, `${n} max`, c.perDay || 2)).join('')}</select></div>
    </div>
    <div class="ed-field"><label for="ex-cal">Calendar</label><select id="ex-cal" name="cal">${calOpts.map(([id, name]) => opt(id, name, calSel)).join('')}</select></div>
    <p class="hint">Leave “Start studying” empty to begin three weeks before the exam (or today, if that is sooner). Sessions are tasks with a time, placed around your events. Reviews are half as long, and the final review is twice as long. “Save and plan” plans all your exams together, at most ${+P.studyCap || 3} sessions a day in total.</p>
  </form>
  <footer class="pl-foot">${e ? `<button type="button" class="btn ghost danger" data-p="ex-delete" data-id="${esc(e.id)}">${icon('trash')}Delete</button>` : `<button type="button" class="btn ghost" data-p="ex-back">Cancel</button>`}<span class="grow"></span>
    <button type="button" class="btn" data-p="ex-save">Save</button><button type="submit" form="pl-exam-form" class="btn primary">${icon('sparkle')}Save and plan</button></footer>`;
}

function readExamForm() {
  const f = dlg().querySelector('#pl-exam-form');
  const v = n => (f.elements[n] ? f.elements[n].value.trim() : '');
  const course = v('course'), date = v('date');
  const need = (el, msg) => { el.setCustomValidity(msg); el.reportValidity(); el.addEventListener('input', () => el.setCustomValidity(''), { once: true }); return null; };
  if (!course) return need(f.elements.course, 'Give the exam a course name.');
  if (!D.isValidYmd(date)) return need(f.elements.date, 'Pick the exam date.');
  const raw = v('topics');
  const topics = (raw.includes('\n') ? raw.split('\n') : raw.split(/[,;]/)).map(s => s.replace(/^[-*•\d.)\s]+/, '').trim()).filter(Boolean).slice(0, 40);
  const from = v('from') && D.isValidYmd(v('from')) ? v('from') : D.addDays(date, -21);
  return { course, date, time: v('time'), room: v('room'), topics, from, minutes: +v('minutes') || 90, perDay: +v('perDay') || 2, cal: v('cal') || 'cal-exams' };
}

function saveExamForm(plan) {
  const x = readExamForm();
  if (!x) return;
  const prev = EX.id ? store.get(EX.id) : null;
  const calendarId = ensureExamCalendar(x.cal);
  const dur = prev && prev.start && prev.end ? Math.max(30, D.toMin(prev.end) - D.toMin(prev.start)) : 120;
  const start = x.time && D.isValidTime(x.time) ? x.time : null;
  const ev = {
    ...(prev || {}), type: 'event', title: prev && prev.exam && prev.exam.course === x.course ? prev.title : `${x.course} exam`,
    date: x.date, endDate: x.date, start, end: start ? D.fromMin(Math.min(1440, D.toMin(start) + dur)) : null, allDay: !start,
    location: x.room, description: (prev && prev.description) || '', repeat: null, exdates: [], calendarId,
    exam: { course: x.course, topics: x.topics, from: x.from, minutes: x.minutes, perDay: x.perDay },
  };
  const saved = store.upsert(ev);
  EX.id = saved.id;
  if (plan && daysLeft(saved.date) >= 1) return runPlan(exams().filter(e => daysLeft(e.date) >= 1).map(e => e.id), saved.id);
  if (plan) toast('The exam is today or over, so there is nothing to plan.');
  else toast('Exam saved');
  EX.screen = 'list';
  renderExams();
}

function runPlan(ids, focus = null) {
  const res = planExams(ids);
  EX = { screen: 'plan', id: focus || ids[0], result: res };
  renderExams();
  return res;
}

function planResultHtml() {
  const r = EX.result;
  if (!r) { EX.screen = 'list'; return examListHtml(); }
  const xs = r.ids.map(id => store.get(id)).filter(Boolean);
  if (!xs.length) { EX.screen = 'list'; return examListHtml(); }
  const s = r.sessions;
  const byDay = new Map();
  for (const x of s) { if (!byDay.has(x.date)) byDay.set(x.date, []); byDay.get(x.date).push(x); }
  const ex = new Map(xs.map(e => [e.id, e]));
  const shared = xs.length > 1 && new Set(xs.map(e => e.calendarId)).size < xs.length;
  const EXC = ['#e5484d', '#3e63dd', '#12a594', '#f76b15', '#8e4ec6', '#d6409f'];
  const col = e => (!e ? 'var(--accent)' : shared ? EXC[xs.indexOf(e) % EXC.length] : calColor(e.calendarId));
  const missing = r.unplaced.length;
  const one = xs.length === 1 ? xs[0] : null;
  const title = one ? `${esc(courseOf(one))} study plan` : 'Study plan for all exams';
  const sub = one ? `exam ${dayName(one.date)} · ${countdown(daysLeft(one.date))}` : `${xs.length} exams · at most ${r.cap} sessions a day`;
  const per = !one ? `<ul class="pl-perex">${xs.map(e => `<li style="--c:${col(e)}"><i></i><b>${esc(courseOf(e))}</b> ${plural(s.filter(x => x.examId === e.id).length, 'session')} · exam ${relLower(e.date)}</li>`).join('')}</ul>` : '';
  return `${top(title, sub)}
  <div class="pl-body">
    ${r.error ? `<p class="pl-lead">${esc(r.error)}</p>` : `<p class="pl-lead"><b>${plural(s.length, 'session')}</b> planned${s.length ? ` from ${D.fmtDay(s[0].date)} to ${D.fmtDay(s[s.length - 1].date)}` : ''}${one ? '' : `, never more than ${r.cap} a day across all exams`}.${missing ? ` <span class="warn">${plural(missing, 'session')} did not fit, so try an earlier start, more sessions a day or fewer topics.</span>` : ''}</p>`}
    ${per}
    <ol class="pl-plan">${[...byDay].map(([d, list]) => `<li><b>${D.fmtDay(d)}</b><ul>${list.map(x => {
      const e = ex.get(x.examId);
      return `<li class="k-${x.kind}" style="--c:${col(e)}"><span>${fmtM(x.start)}</span><i class="dot"></i>${one ? '' : `${esc(e ? courseOf(e) : '')}: `}${esc(x.kind === 'final' ? 'Final review, all topics' : x.topic)}<small>${x.kind === 'review' ? `review ${x.step} · ` : x.kind === 'learn' ? 'first pass · ' : ''}${x.len} min</small></li>`;
    }).join('')}</ul></li>`).join('')}</ol>
  </div>
  <footer class="pl-foot"><button type="button" class="btn ghost" data-p="ex-undo">Undo plan</button><span class="grow"></span><button type="button" class="btn primary" data-p="ex-back">Done</button></footer>`;
}

function sessionsHtml() {
  const exam = store.get(EX.id);
  if (!exam) { EX.screen = 'list'; return examListHtml(); }
  const ss = sessionsOf(exam.id);
  const done = ss.filter(t => t.done).length;
  return `${top(`${esc(courseOf(exam))} sessions`, `${done} of ${ss.length} done · exam ${countdown(daysLeft(exam.date))}`)}
  <div class="pl-body"><ul class="pl-list">${ss.map(t => `<li class="pl-task${t.done ? ' done' : ''}" style="--c:${calColor(t.calendarId)}">
    <button type="button" class="box" data-p="tick" data-id="${esc(t.id)}" data-date="${esc(t.date || '')}" role="checkbox" aria-checked="${!!t.done}" aria-label="Done: ${esc(t.title)}">${icon('check')}</button>
    <button type="button" class="pl-tt" data-p="open" data-key="${esc(t.id)}@${esc(t.date || '')}"><b>${esc(t.title)}</b><small class="${!t.done && t.date < today() ? 'late' : ''}">${t.date ? D.relDay(t.date, today()) : ''}${t.start ? ` ${fmtT(t.start)}` : ''} · ${t.plusMin || ''} min</small></button></li>`).join('')}</ul></div>
  <footer class="pl-foot"><span class="grow"></span><button type="button" class="btn primary" data-p="ex-back">Back</button></footer>`;
}

async function deleteExam(id) {
  const e = store.get(id);
  if (!e) return;
  const later = sessionsOf(id).filter(t => !t.done);
  if (!(await confirmDanger(`Delete “${e.title}”?`, later.length ? `Its ${plural(later.length, 'open study session')} go too. Finished sessions stay.` : 'The exam is removed from your calendar.'))) return;
  for (const t of later) store.remove(t.id);
  store.remove(id);
  EX = { screen: 'list', id: null, result: null };
  if (dlgEl && dlgEl.open) renderExams();
}

function undoPlan() {
  const r = EX.result;
  if (!r) return;
  undoPlanResult(r);
  toast('Plan undone');
  EX = { screen: 'list', id: EX.id, result: null };
  renderExams();
}

// ================================================================ 3. activity heatmap

let actSel = null;

function activityHtml() {
  const counts = contributions();
  const d = today();
  const ws = D.startOfWeek(d, store.prefs.weekStart ?? 1);
  let year = 0, week = 0;
  for (const [k, v] of counts) {
    if (k > d) continue;
    if (D.diffDays(k, d) < 365) year += v.length;
    if (k >= ws) week += v.length;
  }
  return `${top('Activity', 'the last 12 months')}
  <div class="pl-body">
    <p class="pl-lead"><b>${year}</b> ${year === 1 ? 'thing' : 'things'} done in the last year · <b>${week}</b> this week</p>
    ${heatmapHtml(53, { labels: true, counts, selected: actSel || d })}
    <div class="hm-legend"><span>Less</span>${[0, 1, 2, 3, 4].map(l => `<span class="hm-c l${l}"></span>`).join('')}<span>More</span></div>
    <div class="hm-day" id="hm-day">${dayDetail(actSel || d, counts)}</div>
    <p class="hint">Each square is a day. It gets greener with every task you complete, every note you write and every day you close.</p>
  </div>`;
}

function dayDetail(d, counts = contributions()) {
  const xs = counts.get(d) || [];
  const label = { task: 'Task', note: 'Note', day: 'Closed the day' };
  return `<h3 class="pl-h">${D.relDay(d, today())}${D.diffDays(d, today()) > 1 ? '' : ` · ${D.fmtDay(d)}`}<small>${xs.length ? plural(xs.length, 'thing') + ' done' : 'nothing recorded'}</small></h3>
    ${xs.length ? `<ul class="hm-list">${xs.map(x => `<li class="k-${x.kind}">${icon(x.kind === 'task' ? 'check' : x.kind === 'day' ? 'moon' : 'note')}<span>${esc(x.title)}</span><small>${label[x.kind]}</small></li>`).join('')}</ul>` : ''}`;
}

function openActivity() {
  actSel = null;
  showDlg('activity', activityHtml(), true);
  const sc = dlg().querySelector('.hm-scroll');
  if (sc) sc.scrollLeft = sc.scrollWidth;
}

// ================================================================ speech in and out
//
// iPhone notes (WebKit bug 321436, iOS 26/27): recognition can go "deaf" (no results, no error)
// after speech output, audio, or a session that was cut short. What keeps it working: a new
// recognizer for every session, continuous off, never cutting a session unless asked to, and a
// short spoken prompt ("I'm listening") right before listening starts.

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
const TTS = typeof window !== 'undefined' && window.speechSynthesis && typeof window.SpeechSynthesisUtterance === 'function' ? window.speechSynthesis : null;

let rec = null;          // the recognizer that is listening
let priming = null;      // { cancelled } while the spoken prompt before listening plays
let ttsUsed = false;     // something was spoken on this page
let cutRec = false;      // a session was stopped early on this page
let speaking = false;
const UTT = [];          // utterances in flight (Chrome drops events of collected ones)

const speechLang = () => { const l = (typeof navigator !== 'undefined' && navigator.language) || 'en-US'; return /^en/i.test(l) ? l : 'en-US'; };
const needsPrimer = () => IOS && !!TTS && (ttsUsed || cutRec || P.primer);

function voiceError(code) {
  return {
    'not-allowed': 'Microphone access is blocked. Allow it for this site in your browser settings.',
    'service-not-allowed': IOS ? 'Speech recognition is off. On iPhone turn on Settings → General → Keyboard → Enable Dictation (and Siri), then try again.' : 'Speech recognition is turned off in this browser.',
    'no-speech': 'Didn’t hear anything. Tap the mic and try again.',
    deaf: IOS ? 'The mic didn’t pick anything up. Tap it again: Kairos now says “listening” first, which keeps the iPhone mic awake.' : 'The mic didn’t pick anything up. Tap it and try again.',
    network: 'Speech recognition needs an internet connection.',
    'audio-capture': 'No microphone found.',
    'start-failed': 'Couldn’t start the microphone. Try again, or use the mic on your keyboard.',
    unsupported: 'Voice input isn’t available in this browser. Use the mic on your keyboard instead.',
    aborted: '',
  }[code] ?? 'Voice input stopped. Try again.';
}

function voicesList() { try { return TTS ? TTS.getVoices() : []; } catch { return []; } }

/** The voice Jarvis uses: your pick, else a British male voice if there is one (Daniel on Apple devices). */
function pickVoice() {
  const vs = voicesList();
  if (P.jvVoice) { const v = vs.find(x => x.voiceURI === P.jvVoice); if (v) return v; }
  const en = vs.filter(v => /^en/i.test(v.lang));
  for (const re of [/daniel/i, /arthur/i, /oliver/i, /george/i, /uk english male/i, /ryan/i, /thomas/i]) {
    const v = en.find(x => re.test(x.name) && /GB/i.test(x.lang)) || en.find(x => re.test(x.name) && /GB/i.test(x.voiceURI || ''));
    if (v) return v;
  }
  return en.find(v => /en[-_]GB/i.test(v.lang)) || en.find(v => /en[-_]US/i.test(v.lang)) || en[0] || null;
}

/** Sentences of a text (no lookbehind regex: older Safari can't parse it). */
const sentences = text => String(text).replace(/\s+/g, ' ').trim().replace(/([.!?;])\s+/g, '$1\u0001').split('\u0001').filter(Boolean);

/** Splits text into sentences of at most ~220 characters (long utterances get cut off in Chrome). */
function speechChunks(text) {
  const out = [];
  for (const s of sentences(text)) {
    if (!s) continue;
    if (out.length && (out[out.length - 1] + ' ' + s).length < 220) out[out.length - 1] += ' ' + s; else out.push(s);
  }
  return out;
}

/** Speaks text. force: speak even when spoken answers are off (the short prompt before listening). */
function say(text, { onend = null, force = false } = {}) {
  const done = () => { speaking = false; if (onend) onend(); };
  if (!TTS || (!P.jvTalk && !force) || !String(text || '').trim()) { setTimeout(done, 0); return; }
  let busy = false;
  try { busy = TTS.speaking || TTS.pending; TTS.cancel(); } catch { /* nothing to cancel */ }
  ttsUsed = true;
  speaking = true;
  const chunks = speechChunks(text);
  const voice = pickVoice();
  let i = 0, token = {};
  say.token = token;
  const next = () => {
    if (say.token !== token) return;          // a newer say() or hush() took over
    if (i >= chunks.length) { UTT.length = 0; done(); return; }
    const u = new SpeechSynthesisUtterance(chunks[i++]);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'en-GB';
    u.rate = +P.jvRate || 1;
    let fired = false;
    const go = () => { if (fired) return; fired = true; clearTimeout(guard); next(); };
    const guard = setTimeout(go, 2500 + u.text.split(' ').length * 650);   // some browsers never fire 'end'
    u.onend = go;
    u.onerror = e => { if (e && (e.error === 'interrupted' || e.error === 'canceled')) { fired = true; clearTimeout(guard); return; } go(); };
    UTT.push(u);
    TTS.speak(u);
  };
  // Chrome may drop an utterance queued right after cancel(); the first one ever (inside a tap) must not wait.
  if (busy) setTimeout(next, 80); else next();
}

function hush() {
  say.token = {};
  speaking = false;
  try { if (TTS) TTS.cancel(); } catch { /* nothing playing */ }
}

/**
 * Listens once. hooks: onText(live text), onEnd(final text, error code), onStart(), onPrime().
 * primer: words to say first (used on iPhone, where it keeps the mic working after speech output).
 */
function listen({ onText = () => {}, onEnd = () => {}, onStart = () => {}, onPrime = () => {}, primer = null } = {}) {
  if (!SR) { onEnd('', 'unsupported'); return false; }
  if (rec || priming) { stopListening(); return false; }
  const start = () => {
    let r;
    try { r = new SR(); } catch { onEnd('', 'start-failed'); return false; }
    r.lang = speechLang(); r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
    let fin = '', mid = '', err = '', heard = false, over = false;
    const finish = () => {
      if (over) return;
      over = true;
      clearTimeout(wd);
      if (rec === r) rec = null;
      setVoiceUi(false);
      const text = `${fin || mid}`.trim();
      onEnd(text, text ? '' : err || 'no-speech');
    };
    // Nothing at all after 12 s: the iPhone mic went deaf. Stop, and say "listening" first from now on.
    const wd = setTimeout(() => {
      if (heard || over) return;
      err = 'deaf';
      if (IOS) { P.primer = true; saveP(); }
      cutRec = true;
      try { r.abort(); } catch { /* already over */ }
      setTimeout(finish, 600);
    }, 12000);
    r.onstart = () => onStart();
    r.onspeechstart = () => { heard = true; };
    r.onresult = e => {
      heard = true;
      fin = ''; mid = '';
      for (let i = 0; i < e.results.length; i++) { const res = e.results[i]; if (res.isFinal) fin += res[0].transcript; else mid += res[0].transcript; }
      onText(`${fin} ${mid}`.trim());
    };
    r.onerror = e => { if (err !== 'deaf') err = (e && e.error) || 'error'; };
    r.onend = finish;
    try { r.start(); } catch { over = true; clearTimeout(wd); onEnd('', 'start-failed'); return false; }
    rec = r;
    setVoiceUi(true);
    return true;
  };
  if (primer && TTS) {
    const p = { cancelled: false };
    priming = p;
    onPrime();
    setVoiceUi(true);
    say(primer, { force: true, onend: () => setTimeout(() => {
      if (priming === p) priming = null;
      if (p.cancelled) return;
      start();
    }, 350) });
    p.onCancel = () => onEnd('', 'aborted');
    return true;
  }
  return start();
}

function stopListening() {
  if (priming) { const p = priming; priming = null; p.cancelled = true; hush(); setVoiceUi(false); if (p.onCancel) p.onCancel(); return; }
  if (rec) { cutRec = true; try { rec.stop(); } catch { /* already stopped */ } }
}

// ================================================================ 15. voice quick add

const DAYW = 'mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?';
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NOT_PLACE = new RegExp(`^(?:${DAYW}|jan(?:uary)?|feb(?:ruary)?|march|mar|april|apr|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|today|tomorrow|tonight|noon|midnight|night|morning|evening|afternoon|the|a|an|english|german)[.,]?$`, 'i');
const TM = '\\d{1,2}(?::\\d{2})?(?:am|pm)?';
const MON = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';

/** Turns what speech recognition heard into quick-add syntax ("12 to 2" → "12-2", "at Mensa" → "@Mensa"…). */
export function spoken(raw) {
  let s = ` ${String(raw || '').replace(/\s+/g, ' ').trim()} `;
  const w = Object.keys(NUM).join('|');
  const n = m => NUM[m.toLowerCase()];
  s = s.replace(new RegExp(`\\b(${w})\\b(?=\\s*(?:o'?clock|a\\.?m\\.?|p\\.?m\\.?|thirty|fifteen|forty[- ]five|to\\b|until|till|-))`, 'gi'), n);
  s = s.replace(new RegExp(`\\b(at|from|to|until|till|past)\\s+(${w})\\b`, 'gi'), (m, a, x) => `${a} ${n(x)}`);
  s = s.replace(/\b(\d{1,2})\s+(thirty|fifteen|forty[- ]five)\b/gi, (m, h, mm) => `${h}:${{ thirty: '30', fifteen: '15' }[mm.toLowerCase()] || '45'}`);
  s = s.replace(/\bhalf past (\d{1,2})\b/gi, '$1:30').replace(/\bquarter past (\d{1,2})\b/gi, '$1:15')
    .replace(/\bquarter to (\d{1,2})\b/gi, (m, h) => `${(+h + 11) % 12 || 12}:45`);
  s = s.replace(/\s*o'?clock\b/gi, '');
  s = s.replace(/(\d)\s*([ap])\.?\s?m\b\.?/gi, (m, d, ap) => `${d}${ap.toLowerCase()}m`);
  s = s.replace(new RegExp(`\\bfrom\\s+(${TM})\\s*(?:to|until|till|through|-)\\s*(${TM})\\b`, 'gi'), '$1-$2');
  s = s.replace(new RegExp(`(${TM})\\s+(?:to|until|till|through)\\s+(${TM})\\b`, 'gi'), '$1-$2');
  s = s.replace(/\b(at|from|between)\s+([1-6](?::\d{2})?)(?![\d:]|\s*[ap]m|-)/gi, '$1 $2pm');
  s = s.replace(new RegExp(`\\b((?:from|between|at|today|tomorrow|tonight|${DAYW})\\s+)([1-6](?::\\d{2})?)-([1-7](?::\\d{2})?)(?![\\d:]|\\s*[ap]m)`, 'gi'), '$1$2-$3pm');
  s = s.replace(new RegExp(`\\b(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\s+of\\s+(${MON})\\b`, 'gi'), '$1 $2');
  s = s.replace(new RegExp(`\\b(${MON})\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\b`, 'gi'), '$1 $2');
  s = s.replace(/^\s*(?:add (?:a )?task(?: to)?|new task|task|to-?do|to do|remind me to|reminder to|i need to|i have to|don't forget to)\s+/i, ' todo ');
  s = s.replace(/^\s*(?:add (?:a )?note|new note|note(?: that)?)\s*:?\s+/i, ' note: ');
  s = s.replace(/\b(?:high priority|top priority|urgent|very important)\b/gi, '!!!').replace(/\b(?:medium priority|important)\b/gi, '!!').replace(/\blow priority\b/gi, '!');
  s = s.replace(/\b(at|in)\s+([A-ZÄÖÜ][^\s,]*)/g, (m, prep, word) => (NOT_PLACE.test(word) ? m : `@${word}`));
  return s.replace(/[.?]+\s*$/, '').replace(/\s+/g, ' ').trim();
}

function micButton(cls) { return SR ? `<button type="button" class="plus-mic ${cls}" data-mic="${cls}" aria-label="Speak" title="Speak (V)">${icon('mic')}</button>` : ''; }

function setVoiceUi(on) {
  document.querySelectorAll('.plus-mic').forEach(b => b.classList.toggle('on', on && b.dataset.live === '1'));
  if (!on) document.querySelectorAll('.plus-mic').forEach(b => delete b.dataset.live);
  const jm = document.querySelector('.jv-mic');
  if (jm) jm.classList.toggle('on', !!on && jvOpen());
}

/** Speaks into an input that already has its own live preview (top bar or the quick-add sheet). */
function speakInto(input, btn) {
  if (rec || priming) { stopListening(); return; }
  if (btn) btn.dataset.live = '1';
  const sheet = input.closest('dialog');
  const pv = sheet && sheet.querySelector('#qa-preview');
  const show = msg => { if (!msg) return; if (pv) pv.innerHTML = `<p class="hint qa-examples">${esc(msg)}</p>`; else toast(msg); };
  const ok = listen({
    primer: needsPrimer() ? 'Listening.' : null,
    onPrime: () => show('One moment…'),
    onStart: () => { if (pv && !input.value) show('Listening… say it like you’d type it.'); },
    onText: text => { input.value = spoken(text); input.dispatchEvent(new Event('input', { bubbles: true })); },
    onEnd: (text, err) => {
      if (text) { input.value = spoken(text); input.dispatchEvent(new Event('input', { bubbles: true })); }
      else show(voiceError(err));
      input.focus();
    },
  });
  if (ok && btn) btn.classList.add('on');
}

/** A floating card while you speak; afterwards quick add opens with the result to check. */
function overlay(state, text = '') {
  let ov = document.getElementById('plus-listen');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'plus-listen';
    ov.className = 'plus-listen';
    ov.setAttribute('role', 'status');
    ov.innerHTML = `<span class="pl-mic-big">${icon('mic')}</span><div><b></b><small id="plus-heard"></small></div><button type="button" class="ib sm" aria-label="Stop">${icon('x')}</button>`;
    ov.querySelector('button').addEventListener('click', () => { if (rec || priming) stopListening(); else ov.remove(); });
    document.body.appendChild(ov);
  }
  const t = { release: 'Let go, then speak', prime: 'One moment…', listen: 'Listening…', fail: 'Didn’t work this time' }[state] || '';
  ov.dataset.state = state;
  ov.querySelector('b').textContent = t;
  ov.querySelector('small').textContent = text || (state === 'listen' ? 'Say it like you’d type it: “Lunch tomorrow 12:30 at Mensa”.' : '');
  return ov;
}

function speakOverlay() {
  if (rec || priming) { stopListening(); return; }
  const base = selectedDate();
  overlay(needsPrimer() ? 'prime' : 'listen');
  const ok = listen({
    primer: needsPrimer() ? 'Listening.' : null,
    onPrime: () => overlay('prime'),
    onStart: () => overlay('listen'),
    onText: text => overlay('listen', text),
    onEnd: (text, err) => {
      if (text) { const ov = document.getElementById('plus-listen'); if (ov) ov.remove(); openQuickAdd({ baseDate: base, text: spoken(text) }); return; }
      const msg = voiceError(err);
      if (!msg) { const ov = document.getElementById('plus-listen'); if (ov) ov.remove(); return; }
      const ov = overlay('fail', msg);
      if (!ov.querySelector('.pl-type')) ov.querySelector('div').insertAdjacentHTML('beforeend', '<button type="button" class="btn sm pl-type">Type instead</button>');
      ov.querySelector('.pl-type').onclick = () => { ov.remove(); openQuickAdd({ baseDate: base }); };
      setTimeout(() => { if (ov.dataset.state === 'fail') ov.remove(); }, 9000);
    },
  });
  if (!ok && !rec && !priming) { const ov = document.getElementById('plus-listen'); if (ov && ov.dataset.state !== 'fail') ov.remove(); }
}

function initVoice() {
  if (!SR) return;
  // top-bar quick add (laptops and tablets)
  const form = document.getElementById('tb-qa');
  const inp = document.getElementById('tb-qa-input');
  if (form && inp && !form.querySelector('.plus-mic')) {
    form.insertAdjacentHTML('beforeend', micButton('tb'));
    form.querySelector('.plus-mic').addEventListener('click', e => { e.preventDefault(); speakInto(inp, e.currentTarget); });
  }
  // the quick-add sheet
  const addQa = () => {
    const row = document.querySelector('#qa .qa-row');
    if (!row || row.querySelector('.plus-mic')) return !!row;
    row.insertAdjacentHTML('beforeend', micButton('qa'));
    row.querySelector('.plus-mic').addEventListener('click', e => { e.preventDefault(); speakInto(document.getElementById('qa-input'), e.currentTarget); });
    return true;
  };
  if (!addQa()) setTimeout(addQa, 1500);
  // Hold + on a phone, let go, then speak. Listening starts when you let go: browsers (iPhone above all)
  // only open the mic straight from a tap, not from a timer.
  const fab = document.getElementById('fab');
  if (fab) {
    let timer = null, long = false, armed = false;
    fab.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      long = false; armed = false;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; long = true; armed = true; haptic(18); overlay('release'); }, 420);
    });
    const cancel = () => { clearTimeout(timer); timer = null; };
    const release = () => { cancel(); if (!armed) return; armed = false; speakOverlay(); };
    fab.addEventListener('pointerup', release);
    fab.addEventListener('touchend', e => { if (armed) { e.preventDefault(); release(); } }, { passive: false });
    fab.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { cancel(); if (armed) { armed = false; const ov = document.getElementById('plus-listen'); if (ov) ov.remove(); } } });
    fab.addEventListener('pointercancel', () => { cancel(); if (armed) { armed = false; const ov = document.getElementById('plus-listen'); if (ov && ov.dataset.state === 'release') ov.remove(); } });
    fab.addEventListener('contextmenu', e => e.preventDefault());
    // the click that follows a long press must not open quick add as well
    document.addEventListener('click', e => {
      if (long && e.target.closest && e.target.closest('#fab')) { e.preventDefault(); e.stopPropagation(); long = false; }
    }, true);
  }
}

function voiceKey() {
  const inp = document.getElementById('tb-qa-input');
  if (inp && inp.offsetParent) { inp.focus(); speakInto(inp, document.querySelector('.plus-mic.tb')); }
  else speakOverlay();
}

// ================================================================ Jarvis: words
//
// Answers are written with time and duration tokens, so the screen shows times your way (24 h or
// am/pm) while the voice says "8:30 am" and "an hour and a half".

const TOK = /\uE000([td])(-?\d+)\uE001/g;
const tk = m => `\uE000t${Math.round(m)}\uE001`;
const dk = m => `\uE000d${Math.round(m)}\uE001`;

export function sayTime(m) {
  m = ((Math.round(m) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60), mm = m % 60;
  if (h === 0 && mm === 0) return 'midnight';
  if (h === 12 && mm === 0) return 'noon';
  const h12 = h % 12 || 12, ap = h < 12 ? 'am' : 'pm';
  return mm ? `${h12}:${String(mm).padStart(2, '0')} ${ap}` : `${h12} ${ap}`;
}

export function sayDur(min) {
  min = Math.max(0, Math.round(min));
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'}`;
  const h = Math.floor(min / 60), m = min % 60;
  const hs = h === 1 ? 'an hour' : `${h} hours`;
  if (!m) return hs;
  if (m === 30) return h === 1 ? 'an hour and a half' : `${h} and a half hours`;
  if (m === 15) return `${hs} and a quarter`;
  return `${hs} and ${m} minutes`;
}

/** Turns tokens into screen text or into words for the voice. */
export function renderText(s, voice = false) {
  const out = String(s || '').replace(TOK, (_, k, n) => (k === 't' ? (voice ? sayTime(+n) : fmtM(+n)) : (voice ? sayDur(+n) : D.fmtDuration(+n))));
  return voice ? out.replace(/(\d)\s?°/g, '$1 degrees').replace(/[“”"]/g, '').replace(/\s+·\s+/g, ', ').replace(/\s+—\s+/g, ', ').replace(/–/g, ' to ') : out;
}

/** What a question is about. */
export function intentOf(q) {
  const s = ` ${String(q || '').toLowerCase().replace(/[’']/g, "'").replace(/^\s*(hey |ok |okay |hi )?jarvis[,.!\s]*/, '')} `;
  if (/^\s*(stop|shut up|quiet|silence|enough|cancel|never ?mind|be quiet)\b/.test(s)) return 'stop';
  if (/^\s*(thanks|thank you|cheers|thx|ta|great|perfect|nice|cool)\b[\s!.]*$/.test(s)) return 'thanks';
  if (/^\s*(please\s+)?(add|create|put|schedule|book|remind me|new (event|task|note)|todo|to-?do|note:?|i need to|i have to|don't forget|set up)\b/.test(s)) return 'add';
  if (/\b(plan|organi[sz]e|schedule|make|sort|re-?plan)\b.*\b(study|studying|revision|revise|sessions?|exams?|learning)\b/.test(s) || /\bstudy plan\b/.test(s)) return 'plan';
  if (/\b(wake|alarm|get up)\b/.test(s)) return 'wake';
  if (/\b(leave|head out|go out|station|train|bus|u-?bahn|s-?bahn|commute|travel|get there|set off|get going)\b/.test(s)) return 'leave';
  if (/\bwhen\b.*\b(study|should i|can i|could i|do i have time)\b/.test(s) || /\b(best time|good time|slot)\b/.test(s)) return 'slot';
  if (/\b(free|gaps?|breaks?|spare|available)\b/.test(s)) return 'free';
  if (/\b(next|right now|current|on now)\b/.test(s)) return 'next';
  if (/\b(exams?|test|countdown)\b/.test(s)) return 'exams';
  if (/\b(tasks?|to-?dos?|due|deadlines?|homework|assignments?)\b/.test(s)) return 'tasks';
  if (/\b(weather|rain|umbrella|cold|warm|temperature|jacket|snow)\b/.test(s)) return 'weather';
  if (/\b(this week|the week|week ahead|my week)\b/.test(s)) return 'week';
  if (/\b(joke|funny|laugh)\b/.test(s)) return 'joke';
  if (/\b(who are you|your name|what are you)\b/.test(s)) return 'who';
  if (/\b(help|what can you do|commands)\b/.test(s)) return 'help';
  if (/\b(plan|today|tomorrow|day|schedule|agenda|morning|brief|briefing|what's up|what do i have|what have i got|lectures?|classes|calendar|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(s)) return 'brief';
  return '';
}

/** today / tomorrow / a weekday named in a question, or null. */
function dayFromQuery(q) {
  const s = String(q || '').toLowerCase();
  const t = today();
  if (/\bday after tomorrow\b/.test(s)) return D.addDays(t, 2);
  if (/\btomorrow\b/.test(s)) return D.addDays(t, 1);
  if (/\b(today|tonight|this (morning|afternoon|evening))\b/.test(s)) return t;
  const m = s.match(/\b(sun|mon|tues|wednes|thurs|fri|satur)day\b/);
  if (m) {
    const idx = ['sun', 'mon', 'tues', 'wednes', 'thurs', 'fri', 'satur'].indexOf(m[1]);
    let k = (idx - D.weekday(t) + 7) % 7;
    if (k === 0 && /\bnext\b/.test(s)) k = 7;
    return D.addDays(t, k);
  }
  return null;
}

const shortTitle = t => String(t || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();

function dayInfo(d) {
  const data = Cal.collect(d, d, { ...store.prefs, showTasks: false, showNotes: false });
  const evs = data.evs.filter(o => o.date <= d && o.endDate >= d);
  const timed = evs.filter(o => !o.allDay).map(o => ({
    o, title: shortTitle(o.title), s: o.date < d ? 0 : D.toMin(o.start), e: o.endDate > d ? 1440 : D.toMin(o.end),
    loc: String(o.item.location || '').trim(), online: isOnlineOcc(o),
  })).sort((a, b) => a.s - b.s || a.e - b.e);
  const legs = dayTravel(d, data.evs);
  const study = store.items('task').filter(t => t.plusExam && t.date === d && t.start)
    .map(t => ({ t, s: D.toMin(t.start), e: D.toMin(t.start) + (t.plusMin || 60), done: !!t.done })).sort((a, b) => a.s - b.s);
  return { d, timed, allDay: evs.filter(o => o.allDay), legs, out: legs.find(l => l.kind === 'out'), back: legs.find(l => l.kind === 'back'), mids: legs.filter(l => l.kind === 'mid'), study };
}

function where(x) {
  if (!x) return '';
  if (x.online) return ', online';
  if (!x.loc) return '';
  const p = placeOf(x.loc);
  if (p && p.home) return ' at home';
  const name = shortPlace(x.loc);
  return name ? ` in ${name}` : '';
}

/** "campus", the place name, or the event, for "leave … by". */
const fromName = st => (st.place && isCampus(st.place) ? 'campus' : st.loc ? shortPlace(st.loc) || shortTitle(st.o.title) : shortTitle(st.o.title));

/** Another event during a trip: what to say about it. */
function clashText(I, l) {
  const x = I.timed.find(y => y.s < l.e && y.e > l.s && (!l.from || y.o !== l.from.o) && (!l.to || y.o !== l.to.o));
  if (!x) return '';
  return x.online ? ` You can do ${x.title} from the train.` : ` That runs into ${x.title}.`;
}

function studyName(t) { const e = store.get(t.plusExam); return `${e ? courseOf(e) : 'study'}${t.plusKind === 'final' ? ' final review' : t.plusTopic ? `, ${t.plusTopic}` : ''}`; }

function routine(mins, seed) {
  if (mins <= 5) return pick(['Shoes on and out the door.', 'No time for coffee. Go.'], seed);
  if (mins <= 15) return pick(['Just enough to wash your face, grab your bag and go.', 'Wash your face, grab your bag, go. Breakfast on the train.'], seed);
  if (mins <= 30) return pick(['Enough to wash up, pack some lunch and head to the station.', 'Wash up, pack lunch, station. In that order.'], seed);
  if (mins <= 60) return pick(['Time for a shower and breakfast. Pack lunch before you go.', 'Shower, breakfast, pack lunch, and you’re golden.'], seed);
  if (mins <= 120) return pick(['No rush: proper breakfast, pack lunch, maybe a quick review on the side.', 'Loads of time. Breakfast like a civilised person.'], seed);
  return 'Plenty of runway. A study block before you leave wouldn’t hurt.';
}

/** Up to one point about exams: a missing plan, or a countdown. */
function examPoint(d) {
  const up = exams().filter(e => D.diffDays(d, e.date) >= 0);
  if (!up.length) return '';
  const unplanned = up.filter(e => D.diffDays(d, e.date) >= 1 && D.diffDays(d, e.date) <= 45 && !sessionsOf(e.id).some(t => !t.done && t.date >= d));
  if (unplanned.length) {
    const names = listAnd(unplanned.slice(0, 3).map(courseOf));
    return `${names} ${unplanned.length === 1 ? 'has' : 'have'} no study plan yet. Say “plan my study sessions” and I’ll sort it.`;
  }
  const e = up[0], n = D.diffDays(d, e.date);
  if (n > 21) return '';
  const ss = sessionsOf(e.id), done = ss.filter(t => t.done).length;
  return `${courseOf(e)} exam ${n === 0 ? 'is today. Good luck, you’ve got this' : n === 1 ? 'is tomorrow' : `in ${n} days`}${ss.length && n > 0 ? `, ${done} of ${ss.length} sessions done` : ''}.`;
}

function taskPoint(d) {
  const due = openDue(d).filter(x => !x.t.plusExam);
  if (!due.length) return '';
  const top1 = due.slice().sort((a, b) => (b.t.priority || 0) - (a.t.priority || 0))[0];
  return `${due.length === 1 ? 'One task due' : `${due.length} tasks due`}${top1 ? `, top of the pile: ${shortTitle(top1.t.title)}` : ''}.`;
}

/** The spoken plan for a day. */
function briefText(d) {
  const t0 = today(), isToday = d === t0, isTom = d === D.addDays(t0, 1);
  const now = isToday ? nowMin() : -1;
  const I = dayInfo(d);
  const seed = `${d}|${Math.floor(Date.now() / 3.6e6)}`;
  const out = [];
  const label = isTom ? 'Tomorrow' : D.DAYS[D.weekday(d)];
  if (isToday) {
    out.push(now < 300 ? 'Still up? Bold.' : now < 720 ? pick(['Morning.', 'Good morning.', 'Morning, sunshine.', 'Rise and shine.'], seed) : now < 1020 ? pick(['Afternoon.', 'Hey.'], seed) : pick(['Evening.', 'Hey there.'], seed));
  }
  const rest = isToday ? I.timed.filter(x => x.e > now) : I.timed;
  if (!I.timed.length) {
    out.push(isToday ? `Nothing on the calendar today${D.weekday(d) % 6 === 0 ? `. It’s ${D.DAYS[D.weekday(d)]}` : ''}.` : `${label}’s clear: nothing booked.`);
    const ss = I.study.filter(x => !x.done && (!isToday || x.s >= now));
    if (ss.length) out.push(`${ss.length === 1 ? 'One study session' : `${ss.length} study sessions`} lined up, first at ${tk(ss[0].s)}: ${studyName(ss[0].t)}.`);
    else {
      const e = exams().find(x => D.diffDays(d, x.date) >= 1 && D.diffDays(d, x.date) <= 30);
      if (e) out.push(`Perfect day for ${courseOf(e)}, the exam is ${D.diffDays(d, e.date) === 1 ? 'tomorrow' : `in ${D.diffDays(d, e.date)} days`}.`);
      else out.push(isToday ? pick(['A free day. Get ahead on something, or don’t; your call.', 'Free day. Spend it wisely, or at least enjoyably.'], seed) : 'Sleep in, maybe.');
    }
  } else if (!rest.length) {
    const last = I.timed[I.timed.length - 1];
    out.push(I.back && now < I.back.arrive ? `That’s it for today. Head home and you’re back around ${tk(I.back.arrive)}.` : `You’re done for today. Last one ended at ${tk(last.e)}.`);
    const ss = I.study.filter(x => !x.done && x.s >= now);
    if (ss.length) out.push(`Still on the list: ${studyName(ss[0].t)} at ${tk(ss[0].s)}.`);
    const T = dayInfo(D.addDays(d, 1));
    if (T.timed.length) {
      const f = T.timed[0];
      out.push(`Tomorrow starts with ${f.title} at ${tk(f.s)}${T.out ? `; leave by ${tk(T.out.s)}` : ''}.`);
    } else out.push('Tomorrow’s clear.');
  } else {
    const F = rest[0];
    const outLeg = I.out && (!isToday || now < I.out.e) ? I.out : null;
    const already = isToday && F.s <= now;
    const firstWord = already ? 'Right now' : isToday && I.timed.indexOf(F) > 0 ? 'Next up' : 'First up';
    if (outLeg && !already) {
      const to = outLeg.to;
      const before = rest.filter(x => x.e <= to.s && x.o !== to.o);
      if (isToday) {
        const left = outLeg.s - now;
        if (left > 0) {
          out.push(`Leave by ${tk(outLeg.s)} for ${shortTitle(to.o.title)} at ${tk(to.s)}${where(to)}. Door to door is about ${dk(outLeg.min)}, so that’s ${dk(left)} from now.`);
          out.push(routine(left, seed));
        } else out.push(`You should be on your way already: ${shortTitle(to.o.title)} starts at ${tk(to.s)}${where(to)}. Grab your stuff and go.`);
      } else {
        out.push(`${label}, first up is ${shortTitle(to.o.title)} at ${tk(to.s)}${where(to)}. Leave by ${tk(outLeg.s)}, so set your alarm for about ${tk(Math.max(0, outLeg.s - (+P.jvReady || 45)))}.`);
      }
      if (before.length) out.push(`Before that, ${before[0].title} at ${tk(before[0].s)}${where(before[0])}.`);
    } else {
      const lead = isToday ? `${firstWord}: ` : `${label}, first up is `;
      out.push(`${lead}${F.title} ${already ? `until ${tk(F.e)}` : `at ${tk(F.s)}`}${where(F)}${F.online ? '. No commute needed' : ''}.`);
      if (!already && !homePlace() && !F.online && F.loc && isToday) out.push('Tell me where home is in Settings and I’ll work out when you need to leave.');
    }
    const shown = new Set([F, outLeg && rest.find(x => x.o === outLeg.to.o)].filter(Boolean));
    const later = rest.filter(x => !shown.has(x) && !(outLeg && x.e <= outLeg.to.s));
    if (later.length) {
      const names = later.slice(0, 2).map(x => `${x.title} at ${tk(x.s)}`);
      out.push(`Then ${listAnd(names)}${later.length > 2 ? `, plus ${later.length - 2} more` : ''}.`);
    }
    // the longest break between the first and the last thing of the day
    const startAt = Math.max(isToday ? ceil15(now) : 0, rest[0].s);
    const endAt = rest[rest.length - 1].e;
    const gaps = gapsBetween(busyOn(d), startAt, endAt, 60);
    if (gaps.length) {
      const [a, b] = gaps.reduce((m, g) => (g[1] - g[0] > m[1] - m[0] ? g : m));
      const onCampus = !!outLeg || !!I.out;
      const inGap = I.study.find(x => !x.done && x.s >= a && x.s < b);
      const e = exams().find(x => D.diffDays(d, x.date) >= 1 && D.diffDays(d, x.date) <= 30);
      out.push(`You’ve got ${dk(b - a)} free from ${tk(a)}${onCampus ? ', library time' : ''}.${inGap ? ` Your ${studyName(inGap.t)} session sits right in there.` : e ? ` Good slot for ${courseOf(e)}: the exam’s in ${D.diffDays(d, e.date)} days.` : ''}`);
    }
    for (const m of I.mids) {
      if (isToday && m.e <= now) continue;
      if (m.late) out.push(`Heads up: getting from ${fromName(m.from)} to ${shortTitle(m.to.o.title)} takes about ${dk(m.min)}, and you only have ${dk(Math.max(0, m.gap))}.`);
      else if (m.tight) out.push(`Leave ${fromName(m.from)} right at ${tk(m.from.e)} to make ${shortTitle(m.to.o.title)}.`);
      else out.push(`For ${shortTitle(m.to.o.title)} at ${tk(m.to.s)}, leave ${fromName(m.from)} by ${tk(m.s)}.${clashText(I, m)}`);
    }
    const last = rest[rest.length - 1];
    if (I.back && I.back.from.e >= last.e) out.push(`Last one ends at ${tk(I.back.from.e)}; home around ${tk(I.back.arrive)}.`);
    else if (rest.length > 1) out.push(`Last one ends at ${tk(last.e)}.`);
  }
  // one or two extra points
  const points = [examPoint(d), isToday ? taskPoint(d) : '', P.jvWeather ? weatherLine(d, false) : ''].filter(Boolean);
  out.push(...points.slice(0, 2));
  if (isToday && now < 720 && out.length < 7 && I.timed.some(x => x.e > now)) out.push(pick(['Go get them.', 'That’s the lot.', 'Off you go.', 'You’ve got this.', ''], seed + 'end'));
  return out.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

const JOKES = [
  'Heisenberg gets pulled over. “Do you know how fast you were going?” “No, but I know exactly where I am.”',
  'A neutron walks into a bar and asks how much for a drink. The barman says: for you, no charge.',
  'I’d tell you a quantum joke, but it’s only funny when you look at it.',
  'Schrödinger’s cat walks into a bar. And doesn’t.',
  'Why can’t you trust atoms? They make up everything.',
];

/** Answers from the built-in brain. Returns { text, undo?, buttons?, stop? }; dry: no side effects. */
function localAnswer(intent, q = '', { dry = false } = {}) {
  const t0 = today(), now = nowMin();
  const day = dayFromQuery(q);
  const seed = `${t0}|${q}|${Date.now() >> 16}`;
  switch (intent) {
    case 'stop': return { text: '', stop: true };
    case 'thanks': return { text: pick(['Anytime.', 'Always.', 'That’s what I’m here for.', 'Don’t mention it.'], seed), stop: true };
    case 'joke': return { text: pick(JOKES, seed) };
    case 'who': return { text: 'I’m Jarvis, the part of Kairos that talks back. I know your classes, your exams and how long the train takes.' };
    case 'help': return { text: 'Ask me: what’s my plan, when do I leave, when am I free, what’s next, how are my exams, or plan my study sessions. Or say “add” and what to add, like “add lunch tomorrow at 12:30 at Mensa”.' };
    case 'weather': return { text: weatherLine(day || t0, true) };
    case 'add': {
      if (dry) return { text: '' };
      const saved = addFrom(q);
      if (!saved) return { text: 'Add what? Try “add lunch tomorrow at 12:30 at Mensa”.' };
      const when = saved.date ? `${saved.date === t0 ? 'today' : relLower(saved.date)}${saved.start ? ` at ${tk(D.toMin(saved.start))}` : ''}` : '';
      const kind = saved.type === 'task' ? 'task' : saved.type === 'note' ? 'note' : '';
      return {
        text: `Added${kind ? ` a ${kind}` : ''}: ${saved.title}${when ? `, ${when}` : ''}${saved.location ? ` at ${shortPlace(saved.location)}` : ''}.`,
        undo: () => store.remove(saved.id), buttons: [['Edit', () => { jvClose(); openEditor({ id: saved.id }); }]],
      };
    }
    case 'plan': {
      if (dry) return { text: '' };
      const ids = exams().filter(e => daysLeft(e.date) >= 1).map(e => e.id);
      if (!ids.length) return { text: 'There’s no exam with days left to plan for. Add one under Exams first.', buttons: [['Exams', () => { jvClose(); openExams(); }]] };
      const r = planExams(ids);
      const firstS = r.sessions[0];
      const e = firstS && store.get(firstS.examId);
      const u = r.unplaced.length;
      return {
        text: `Done: ${plural(r.sessions.length, 'session')} across ${plural(ids.length, 'exam')}, never more than ${r.cap} a day.${firstS ? ` First one ${firstS.date === t0 ? 'today' : relLower(firstS.date)} at ${tk(firstS.start)}: ${e ? courseOf(e) : ''}, ${firstS.kind === 'final' ? 'final review' : firstS.topic}.` : ''}${u ? ` ${plural(u, 'session')} didn’t fit; allow more per day or start earlier.` : ''}`,
        undo: () => undoPlanResult(r),
        buttons: [['Show plan', () => { jvClose(); EX = { screen: 'plan', id: r.ids[0], result: r }; renderExams(); }]],
      };
    }
    case 'leave': {
      const I = dayInfo(day || t0), isToday = !day || day === t0;
      if (!homePlace()) return { text: 'I don’t know where home is yet. Set it in Settings, Travel time, or just type your commute there, and I’ll tell you when to leave.' };
      if (!isToday) {
        if (!I.out) return { text: `Nothing to travel to ${relLower(I.d)}.` };
        return { text: `${relLower(I.d) === 'tomorrow' ? 'Tomorrow' : D.DAYS[D.weekday(I.d)]}, leave by ${tk(I.out.s)} for ${shortTitle(I.out.to.o.title)} at ${tk(I.out.to.s)}. Door to door is about ${dk(I.out.min)}.` };
      }
      const out = I.out && now < I.out.e ? I.out : null;
      if (out && out.s > now) return { text: `Leave by ${tk(out.s)} for ${shortTitle(out.to.o.title)} at ${tk(out.to.s)}. That’s ${dk(out.s - now)} from now. ${routine(out.s - now, seed)}` };
      if (out) return { text: `Now-ish. ${shortTitle(out.to.o.title)} starts at ${tk(out.to.s)} and the trip takes about ${dk(out.min)}. Go, go, go.` };
      const mid = I.mids.find(m => m.e > now);
      if (mid) return { text: `Leave ${fromName(mid.from)} by ${tk(mid.s)} to reach ${shortTitle(mid.to.o.title)} at ${tk(mid.to.s)}; it’s about ${dk(mid.min)} door to door.${mid.late ? ' It won’t quite fit, so warn someone you’ll be late.' : clashText(I, mid)}` };
      const later = I.timed.filter(x => x.s >= now && (!I.back || x.s >= I.back.s) && (!I.back || x.o !== I.back.from.o));
      const unknown = I.timed.find(x => x.e > now && x.loc && !x.online && !placeOf(x.loc));
      if (unknown) return { text: `I don’t know where ${unknown.title} is yet, so I can’t time that trip. Check its location, or give it a minute while I look it up.` };
      if (I.back && now < I.back.arrive && !later.length) return { text: `Your last one ends at ${tk(I.back.from.e)}; head home then and you’re back around ${tk(I.back.arrive)}.` };
      if (later.length) return { text: `After ${shortTitle((I.back ? I.back.from.o : later[0].o).title)}, there’s ${later[0].title} at ${tk(later[0].s)}${where(later[0])}.` };
      const T = dayInfo(D.addDays(t0, 1));
      if (T.out) return { text: `Nothing more today. Tomorrow, leave by ${tk(T.out.s)} for ${shortTitle(T.out.to.o.title)}.` };
      return { text: 'You don’t need to go anywhere today. Or tomorrow, as it happens.' };
    }
    case 'wake': {
      const T = dayInfo(day || D.addDays(t0, 1));
      const ready = +P.jvReady || 45;
      if (T.out) return { text: `Leave by ${tk(T.out.s)} for ${shortTitle(T.out.to.o.title)}; with ${dk(ready)} to get ready, set the alarm for ${tk(Math.max(0, T.out.s - ready))}.` };
      if (T.timed.length) return { text: `First thing is ${T.timed[0].title} at ${tk(T.timed[0].s)}${T.timed[0].online ? ', online' : ''}. An alarm at ${tk(Math.max(0, T.timed[0].s - ready - 15))} does it.` };
      return { text: 'Nothing early. Sleep in, I won’t tell anyone.' };
    }
    case 'free': case 'slot': {
      const d = day || t0, isToday = d === t0, p = store.prefs;
      const from = isToday ? Math.max(ceil15(now), (p.dayStart ?? 7) * 60) : (p.dayStart ?? 7) * 60;
      const I = dayInfo(d);
      const gaps = gapsBetween(busyOn(d), from, (p.dayEnd ?? 22) * 60, intent === 'slot' ? 45 : 30);
      const tag = ([a]) => (I.out && I.back && a >= I.out.e && a < I.back.s ? ' on campus' : I.out && (a < I.out.s || (I.back && a >= I.back.e)) ? ' at home' : '');
      if (intent === 'slot') {
        const best = gaps.filter(g => g[1] - g[0] >= 60).sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0] || gaps[0];
        if (!best) {
          if (isToday) { const T = gapsBetween(busyOn(D.addDays(t0, 1)), (p.dayStart ?? 7) * 60, (p.dayEnd ?? 22) * 60, 60); if (T.length) return { text: `Today’s full. Tomorrow you’re free from ${tk(T[0][0])} to ${tk(T[0][1])}.` }; }
          return { text: 'There’s no real gap left. Something has to give.' };
        }
        const e = exams().find(x => D.diffDays(d, x.date) >= 1 && D.diffDays(d, x.date) <= 30);
        return { text: `Best slot: ${tk(best[0])} to ${tk(best[1])}${tag(best)}${isToday ? '' : `, ${relLower(d)}`}.${e ? ` I’d spend it on ${courseOf(e)}.` : ''}` };
      }
      if (!gaps.length) return { text: `Not a minute${isToday ? ' left' : ''}. ${isToday ? 'Today’s' : `${relLower(d)} is`} packed.` };
      const total = gaps.reduce((s, [a, b]) => s + b - a, 0);
      const list = gaps.slice(0, 3).map(g => `${tk(g[0])} to ${tk(g[1])}${tag(g)}`);
      return { text: `You’re free ${listAnd(list)}${gaps.length > 3 ? ', and later too' : ''}. That’s ${dk(total)} in total${isToday ? '' : ` ${relLower(d)}`}.` };
    }
    case 'next': {
      const I = dayInfo(t0);
      const cur = I.timed.find(x => x.s <= now && x.e > now), nxt = I.timed.find(x => x.s > now);
      const bits = [];
      if (cur) bits.push(`Right now: ${cur.title} until ${tk(cur.e)}.`);
      if (nxt) {
        const leg = I.legs.find(l => l.to && l.to.o === nxt.o && l.s > now);
        bits.push(`Next: ${nxt.title} at ${tk(nxt.s)}${where(nxt)}, in ${dk(nxt.s - now)}.${leg ? ` Leave by ${tk(leg.s)}.` : ''}`);
      } else {
        bits.push(cur ? 'After that, you’re done.' : 'Nothing else today.');
        if (!cur) { const T = dayInfo(D.addDays(t0, 1)); if (T.timed.length) bits.push(`Tomorrow starts with ${T.timed[0].title} at ${tk(T.timed[0].s)}.`); }
      }
      return { text: bits.join(' ') };
    }
    case 'exams': {
      const up = exams().filter(e => daysLeft(e.date) >= 0);
      if (!up.length) return { text: 'No exams on the calendar. Enjoy it while it lasts.' };
      const parts = up.slice(0, 3).map(e => {
        const ss = sessionsOf(e.id), n = daysLeft(e.date);
        return `${courseOf(e)} ${n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`}${ss.length ? `, ${ss.filter(t => t.done).length} of ${ss.length} sessions done` : ', no plan yet'}`;
      });
      const unplanned = up.some(e => daysLeft(e.date) >= 1 && !sessionsOf(e.id).length);
      return { text: `${parts.join('. ')}.${unplanned ? ' Say “plan my study sessions” and I’ll fit them all in.' : ''}` };
    }
    case 'tasks': {
      const due = openDue(t0).filter(x => !x.t.plusExam);
      if (!due.length) return { text: 'Nothing due. Suspiciously organised of you.' };
      const names = due.slice(0, 3).map(x => shortTitle(x.t.title));
      return { text: `${due.length === 1 ? 'One task' : `${due.length} tasks`} due: ${listAnd(names)}${due.length > 3 ? ', and more on the Tasks page' : ''}.` };
    }
    case 'week': {
      const ws = D.startOfWeek(t0, store.prefs.weekStart ?? 1);
      const days = Array.from({ length: 7 }, (_, i) => D.addDays(ws, i)).filter(d => d >= t0);
      const data = Cal.collect(days[0], days[days.length - 1], { ...store.prefs, showTasks: false, showNotes: false });
      const per = days.map(d => [d, data.evs.filter(o => !o.allDay && o.date === d).length]);
      const total = per.reduce((s, x) => s + x[1], 0);
      const busiest = per.slice().sort((a, b) => b[1] - a[1])[0];
      const ex = exams().filter(e => days.includes(e.date));
      let next = '';
      if (!total) {
        for (let i = 1; i <= 14 && !next; i++) {
          const d = D.addDays(days[days.length - 1], i), T = dayInfo(d);
          if (T.timed.length) next = ` Next up: ${T.timed[0].title}, ${D.DAYS[D.weekday(d)]} at ${tk(T.timed[0].s)}.`;
        }
      }
      return { text: `${total ? `${plural(total, 'thing')} left on the calendar this week; busiest is ${busiest[0] === t0 ? 'today' : D.DAYS[D.weekday(busiest[0])]} with ${busiest[1]}.` : 'The rest of the week is empty.'}${next}${ex.length ? ` Exam${ex.length > 1 ? 's' : ''} this week: ${listAnd(ex.map(e => `${courseOf(e)} on ${D.DAYS[D.weekday(e.date)]}`))}.` : ''}` };
    }
    case 'brief': return { text: briefText(day || t0) };
    default: return { text: 'Not sure I caught that. Ask about your day, free time, when to leave or your exams, or start with “add”.' };
  }
}

/** Adds what you said ("add lunch tomorrow at 12:30 at Mensa") through quick add. */
function addFrom(q) {
  let s = String(q || '').replace(/^\s*(hey |ok |okay )?jarvis[,.!\s]*/i, '').trim();
  if (!/^\s*(please\s+)?(add|new)\s+(a\s+)?(task|todo|to-do|note)\b/i.test(s)) {
    s = s.replace(/^\s*(?:please\s+)?(?:add|put|create|schedule|book|set up)\s+(?:an?\s+)?(?:event\s*:?\s*)?/i, '');
  }
  s = s.replace(/^\s*please\s+/i, '').replace(/\s+(?:to|in|on|into) (?:my |the )?(?:calendar|list|tasks|to-?do list|schedule)\b/i, '');
  const text = spoken(s);
  if (!text || !text.replace(/^(todo|note:)\s*/i, '').trim()) return null;
  const item = itemFromParse(parseFor(text, { baseDate: today() }));
  if (!String(item.title || '').trim()) return null;
  return store.upsert(item);
}

// ================================================================ Jarvis: weather (Open-Meteo, free, no key)

const WXKEY = 'kairos:plus-wx';
let WX = (() => { try { return JSON.parse(localStorage.getItem(WXKEY) || 'null'); } catch { return null; } })();

function wxBase() {
  const h = Pl.home();
  const b = h || GARCHING;      // home rounded to about 1 km, or TUM Garching
  return { lat: +(+b.lat).toFixed(2), lng: +(+b.lng).toFixed(2) };
}

async function loadWeather(force = false) {
  if (!P.jvWeather) return null;
  const b = wxBase(), key = `${b.lat},${b.lng}`;
  if (!force && WX && WX.key === key && Date.now() - WX.at < 3600e3) return WX;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return WX;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${b.lat}&longitude=${b.lng}&current=temperature_2m&hourly=precipitation_probability&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=3`);
    if (!r.ok) return WX;
    const j = await r.json();
    WX = { key, at: Date.now(), cur: j.current ? j.current.temperature_2m : null, curAt: j.current ? j.current.time : '', hours: j.hourly.time, rain: j.hourly.precipitation_probability, days: j.daily.time, max: j.daily.temperature_2m_max, min: j.daily.temperature_2m_min };
    try { localStorage.setItem(WXKEY, JSON.stringify(WX)); } catch { /* full */ }
    return WX;
  } catch { return WX; }
}

function wxDay(d) {
  if (!WX || !WX.days) return null;
  const i = WX.days.indexOf(d);
  if (i < 0) return null;
  const from = d === today() ? nowMin() - 30 : 7 * 60;
  let rainAt = null;
  WX.hours.forEach((t, k) => {
    if (rainAt != null || !t.startsWith(d)) return;
    const m = +t.slice(11, 13) * 60;
    if (m >= from && m <= 21 * 60 && (WX.rain[k] || 0) >= 50) rainAt = m;
  });
  const fresh = d === today() && WX.cur != null && Date.now() - WX.at < 3 * 3600e3;
  return { min: Math.round(WX.min[i]), max: Math.round(WX.max[i]), cur: fresh ? Math.round(WX.cur) : null, rainAt };
}

function weatherLine(d, always) {
  const w = wxDay(d);
  if (!w) return always ? (P.jvWeather ? 'I can’t see the weather right now. Ask me again in a minute.' : 'Weather is switched off in Jarvis settings.') : '';
  const notable = w.rainAt != null || w.max <= 2 || w.max >= 28;
  if (!always && !notable) return '';
  const temp = w.cur != null ? `It’s ${w.cur}° now, ${w.max}° at most` : `${w.min} to ${w.max}°`;
  const extra = w.rainAt != null ? `, and rain is likely from around ${tk(w.rainAt)}, so take an umbrella` : w.max <= 2 ? ', so wrap up properly' : w.max >= 28 ? ', so take water' : '';
  return `${temp}${extra}.`;
}

// ================================================================ Jarvis: the AI brain (optional, your own free key)

const AI = {
  gemini: { name: 'Google Gemini', model: 'gemini-flash-latest', keyUrl: 'https://aistudio.google.com/app/apikey', keyHelp: 'Free key: aistudio.google.com/app/apikey' },
  openrouter: { name: 'OpenRouter', model: 'openrouter/free', keyUrl: 'https://openrouter.ai/keys', keyHelp: 'Free key: openrouter.ai/keys (free models only cost nothing)' },
  custom: { name: 'OpenAI-compatible', model: '', keyUrl: '', keyHelp: 'Any service with an OpenAI-style /chat/completions that allows calls from a web page.' },
};
const aiOn = () => P.ai !== 'off' && !!AI[P.ai] && !!KEYS[P.ai] && (P.ai !== 'custom' || (!!P.aiBase && !!P.aiModel));
const LOCAL_ONLY = new Set(['stop', 'thanks', 'add', 'plan']);

const SYSTEM = `You are Jarvis, the voice inside Kairos, a university student's calendar app.
Personality: a sharp, warm friend with dry, playful wit (a British butler who became their mate). Talk like a friend, never like an assistant; never mention being an AI.
Rules:
- Use only the facts given. Never invent events, times, places or numbers. If something is not in the facts, say you don't know.
- Your reply is read aloud. Keep it under 70 words, 2 to 4 short sentences, unless asked for detail. No lists, markdown or emoji.
- Say times like "8:30 am" or "2 pm" and durations like "an hour and 10 minutes".
- Where it helps, add one or two smart, practical points: when to leave and what to do before (wash up, pack lunch), what to do with a free gap, which exam needs attention. A light touch of humour is welcome.
- Travel times already include the user's buffer; "leaveAt" is when to walk out of the door.
- To add something to the calendar, add an action {"type":"add","text":"<one line in quick-add form, e.g. 'Lunch with Ana tomorrow 12:30-13:30 @Mensa' or 'todo submit sheet fri !!'>"} and confirm it in "say".
- To plan study sessions for the exams, add the action {"type":"plan"}.
Reply with JSON only: {"say":"...","actions":[]}`;

function aiFacts() {
  const t0 = today(), now = nowMin();
  const dayJson = d => {
    const I = dayInfo(d);
    const p = store.prefs;
    const from = d === t0 ? Math.max(ceil15(now), (p.dayStart ?? 7) * 60) : (p.dayStart ?? 7) * 60;
    return {
      date: `${D.DAYS[D.weekday(d)]} ${D.fmtDay(d)}`,
      events: [
        ...I.allDay.map(o => ({ title: o.title, allDay: true })),
        ...I.timed.map(x => ({ title: x.title, start: sayTime(x.s), end: sayTime(x.e), place: x.online ? 'online' : x.loc ? (placeOf(x.loc) && placeOf(x.loc).home ? 'home' : shortPlace(x.loc)) : '', calendar: (store.calendar(x.o.item.calendarId) || {}).name || '' })),
      ],
      travel: I.legs.map(l => ({ trip: l.kind === 'out' ? 'home to first place' : l.kind === 'back' ? 'last place to home' : 'between places', leaveAt: sayTime(l.s), minutes: l.min, blockedWithBuffer: l.len, ...(l.kind === 'back' ? { homeAround: sayTime(l.arrive) } : { arriveFor: `${shortTitle(l.to.o.title)} at ${sayTime(l.to.s)}` }), ...(l.late ? { warning: 'not enough time' } : l.tight ? { warning: 'tight' } : {}) })),
      freeTime: gapsBetween(busyOn(d), from, (p.dayEnd ?? 22) * 60, 30).map(([a, b]) => `${sayTime(a)} to ${sayTime(b)}`),
      studySessions: I.study.map(x => ({ at: sayTime(x.s), minutes: x.e - x.s, what: studyName(x.t), done: x.done })),
      tasksDue: d === t0 ? openDue(d).filter(x => !x.t.plusExam).slice(0, 8).map(x => ({ title: shortTitle(x.t.title), priority: x.t.priority || 0, overdue: x.du.date < d })) : [],
      weather: wxDay(d) ? { ...wxDay(d), rainAt: wxDay(d).rainAt != null ? sayTime(wxDay(d).rainAt) : null } : null,
    };
  };
  return {
    now: `${D.DAYS[D.weekday(t0)]} ${D.fmtDay(t0)}, ${sayTime(now)}`,
    today: dayJson(t0),
    tomorrow: dayJson(D.addDays(t0, 1)),
    exams: exams().filter(e => daysLeft(e.date) >= 0).slice(0, 6).map(e => {
      const ss = sessionsOf(e.id), next = ss.find(t => !t.done && t.date >= t0);
      return { course: courseOf(e), date: D.fmtDay(e.date), daysLeft: daysLeft(e.date), sessionsDone: ss.filter(t => t.done).length, sessionsPlanned: ss.length, nextSession: next ? `${relLower(next.date)} ${next.start ? sayTime(D.toMin(next.start)) : ''} ${next.plusTopic || ''}`.trim() : null };
    }),
    you: { getReadyMinutes: +P.jvReady || 45, homeKnown: !!homePlace(), studySessionsPerDayLimit: +P.studyCap || 3 },
  };
}

class AiError extends Error { constructor(kind, detail = '') { super(kind); this.kind = kind; this.detail = detail; } }

async function callAI(system, history, user, { timeout = 25000 } = {}) {
  const prov = P.ai, key = KEYS[prov];
  if (!AI[prov] || !key) throw new AiError('nokey');
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => ctl && ctl.abort(), timeout);
  try {
    let r;
    if (prov === 'gemini') {
      const model = (P.aiModel || AI.gemini.model).replace(/^models\//, '');
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const body = JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [...history.flatMap(h => [{ role: 'user', parts: [{ text: h.q }] }, { role: 'model', parts: [{ text: h.a }] }]), { role: 'user', parts: [{ text: user }] }],
      });
      try {
        r = await fetch(url, { method: 'POST', signal: ctl && ctl.signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body });
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        // the key header was not allowed from this page: send the key in the address instead
        r = await fetch(`${url}?key=${encodeURIComponent(key)}`, { method: 'POST', signal: ctl && ctl.signal, headers: { 'Content-Type': 'application/json' }, body });
      }
    } else {
      const base = prov === 'openrouter' ? 'https://openrouter.ai/api/v1' : String(P.aiBase || '').replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
      if (prov === 'openrouter') { headers['HTTP-Referer'] = location.origin; headers['X-Title'] = 'Kairos'; }
      r = await fetch(`${base}/chat/completions`, {
        method: 'POST', signal: ctl && ctl.signal, headers,
        body: JSON.stringify({
          model: P.aiModel || AI[prov].model,
          messages: [{ role: 'system', content: system }, ...history.flatMap(h => [{ role: 'user', content: h.q }, { role: 'assistant', content: h.a }]), { role: 'user', content: user }],
          max_tokens: 800,
        }),
      });
    }
    const body = await r.text();
    if (!r.ok) {
      const msg = (() => { try { const j = JSON.parse(body); return (j.error && (j.error.message || j.error)) || ''; } catch { return body.slice(0, 160); } })();
      if (r.status === 429) throw new AiError('quota', msg);
      if (r.status === 401 || r.status === 403 || /api key|apikey|unauthor/i.test(msg)) throw new AiError('key', msg);
      if (r.status === 404) throw new AiError('model', msg);
      throw new AiError('http', `${r.status} ${msg}`);
    }
    const j = JSON.parse(body);
    let text = '';
    if (prov === 'gemini') {
      const c = j.candidates && j.candidates[0];
      text = c && c.content && c.content.parts ? c.content.parts.filter(p => !p.thought).map(p => p.text || '').join('') : '';
    } else {
      const m = j.choices && j.choices[0] && j.choices[0].message;
      text = m ? (Array.isArray(m.content) ? m.content.map(p => p.text || '').join('') : m.content || '') : '';
    }
    if (!text.trim()) throw new AiError('empty');
    return text;
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e && e.name === 'AbortError') throw new AiError('timeout');
    throw new AiError('network', e && e.message);
  } finally { clearTimeout(timer); }
}

function aiErrorText(e) {
  const n = (AI[P.ai] || {}).name || 'The AI';
  return {
    nokey: 'No AI key yet, so this is the built-in answer.',
    key: `${n} refused the key. Check it in Settings → Jarvis.`,
    quota: `${n}’s free limit is used up for now, so this is the built-in answer.`,
    model: `${n} doesn’t know the model “${P.aiModel || AI[P.ai].model}”. Check the model name in Settings → Jarvis.`,
    timeout: `${n} took too long, so this is the built-in answer.`,
    empty: `${n} sent an empty reply, so this is the built-in answer.`,
    network: `Couldn’t reach ${n}${typeof navigator !== 'undefined' && navigator.onLine === false ? ' (you’re offline)' : ''}, so this is the built-in answer.`,
  }[e && e.kind] || `${n} had a problem (${(e && e.detail) || 'unknown'}), so this is the built-in answer.`;
}

/** Reads the model's reply: JSON {say, actions} if it sent that, else plain text. */
export function parseAiReply(raw) {
  const s = String(raw || '').replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try {
      const j = JSON.parse(s.slice(a, b + 1));
      const say = String(j.say || j.text || j.reply || '').trim();
      if (say) return { say, actions: Array.isArray(j.actions) ? j.actions : [] };
    } catch { /* not JSON after all */ }
  }
  return { say: s.replace(/[*_#`]/g, '').replace(/\s+/g, ' ').trim(), actions: [] };
}

async function aiAnswer(q, intent) {
  const facts = aiFacts();
  const draft = intent && !LOCAL_ONLY.has(intent) ? renderText(localAnswer(intent, q, { dry: true }).text, true) : '';
  const user = `Facts (JSON): ${JSON.stringify(facts)}\n${draft ? `Built-in answer (correct; say it better, in your own voice, shorter if you can): ${draft}\n` : ''}User said: "${q}"`;
  const raw = await callAI(SYSTEM, J.hist.slice(-3), user);
  const { say: said, actions } = parseAiReply(raw);
  const ans = { text: said, plain: true, buttons: [] };
  const undos = [];
  for (const a of actions.slice(0, 3)) {
    if (!a || typeof a !== 'object') continue;
    if (a.type === 'add' && a.text) {
      try {
        const item = itemFromParse(parseFor(String(a.text), { baseDate: today() }));
        if (String(item.title || '').trim()) { const saved = store.upsert(item); undos.push(() => store.remove(saved.id)); ans.buttons.push(['Edit', () => { jvClose(); openEditor({ id: saved.id }); }]); }
      } catch { /* ignore a line quick add can't read */ }
    } else if (a.type === 'plan') {
      const ids = exams().filter(e => daysLeft(e.date) >= 1).map(e => e.id);
      if (ids.length) { const r = planExams(ids); undos.push(() => undoPlanResult(r)); ans.buttons.push(['Show plan', () => { jvClose(); EX = { screen: 'plan', id: r.ids[0], result: r }; renderExams(); }]); }
    }
  }
  if (undos.length) ans.undo = () => undos.reverse().forEach(f => f());
  return ans;
}

// ================================================================ Jarvis: the panel

const J = { el: null, log: [], hist: [], state: 'idle', hands: 0, n: 0 };
const CHIPS = [['brief', 'Brief me'], ['leave', 'When do I leave?'], ['free', 'Free time'], ['tomorrow', 'Tomorrow'], ['plan', 'Plan study'], ['exams', 'Exams']];
const CHIP_Q = { brief: 'What’s my plan today?', leave: 'When do I leave?', free: 'When am I free today?', tomorrow: 'What’s on tomorrow?', plan: 'Plan my study sessions', exams: 'How are my exams looking?' };

const jvOpen = () => !!(J.el && !J.el.hidden);

function jvEnsure() {
  if (J.el) return J.el;
  const el = document.createElement('div');
  el.id = 'jv';
  el.className = 'jv';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Jarvis');
  el.innerHTML = `<div class="jv-card">
    <header class="jv-top"><span class="jv-orb" aria-hidden="true"><i></i></span>
      <div class="jv-ttl"><b>Jarvis</b><small id="jv-status" aria-live="polite">Ask me about your day</small></div>
      ${TTS ? `<button type="button" class="ib sm" data-jv="talk" aria-pressed="${!!P.jvTalk}" title="Spoken answers on or off"></button>` : ''}
      <button type="button" class="ib sm" data-jv="settings" data-act="page" data-page="settings" data-anchor="set-jarvis" aria-label="Jarvis settings" title="Settings">${icon('settings')}</button>
      <button type="button" class="ib sm" data-jv="close" aria-label="Close" title="Close (Esc)">${icon('x')}</button></header>
    <div class="jv-log" id="jv-log"></div>
    <div class="jv-chips">${CHIPS.map(([k, l]) => `<button type="button" data-jv-ask="${k}">${l}</button>`).join('')}</div>
    <form class="jv-in" id="jv-form" autocomplete="off"><input id="jv-q" placeholder="Ask, or “add lunch tomorrow 12:30 @Mensa”" enterkeyhint="send" aria-label="Ask Jarvis">
      <button type="submit" class="ib sm jv-send" aria-label="Send">${icon('send')}</button>
      ${SR ? `<button type="button" class="jv-mic" data-jv="mic" aria-label="Speak">${icon('mic')}</button>` : ''}</form>
  </div>`;
  document.body.appendChild(el);
  J.el = el;
  jvTalkBtn();
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-jv], [data-jv-ask], [data-jv-undo], [data-jv-btn]');
    if (!b) return;
    if (b.dataset.jvAsk) { J.hands = 0; ttsUnlock(); handle(CHIP_Q[b.dataset.jvAsk], { intent: b.dataset.jvAsk === 'tomorrow' ? 'brief' : b.dataset.jvAsk }); return; }
    if (b.dataset.jvUndo) { const m = J.log[+b.dataset.jvUndo]; if (m && m.undo) { m.undo(); m.undo = null; m.undone = true; renderLog(); hush(); setStatus('Undone.'); } return; }
    if (b.dataset.jvBtn) { const [i, k] = b.dataset.jvBtn.split(':'); const m = J.log[+i]; if (m && m.buttons && m.buttons[+k]) m.buttons[+k][1](); return; }
    const a = b.dataset.jv;
    if (a === 'close') jvClose();
    else if (a === 'settings') jvClose();          // main.js opens Settings (data-act="page")
    else if (a === 'talk') { P.jvTalk = !P.jvTalk; saveP(); if (!P.jvTalk) { hush(); if (J.state === 'speak') setState('idle'); } jvTalkBtn(); }
    else if (a === 'mic') {
      J.hands = 0;
      if (rec || priming) { stopListening(); return; }
      jvListen({ primer: IOS ? pick(['Go on, I’m listening.', 'I’m listening.'], Date.now()) : null });
    }
  });
  el.addEventListener('submit', e => {
    e.preventDefault();
    const inp = el.querySelector('#jv-q');
    const q = inp.value.trim();
    if (!q) return;
    inp.value = '';
    J.hands = 0;
    ttsUnlock();
    handle(q);
  });
  el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); jvClose(); } });
  return el;
}

function jvTalkBtn() {
  const b = J.el && J.el.querySelector('[data-jv="talk"]');
  if (!b) return;
  b.innerHTML = icon(P.jvTalk ? 'speaker' : 'speaker-off');
  b.setAttribute('aria-pressed', String(!!P.jvTalk));
  b.setAttribute('aria-label', P.jvTalk ? 'Spoken answers on' : 'Spoken answers off');
}

function setState(s, status) {
  J.state = s;
  if (!J.el) return;
  J.el.dataset.state = s;
  const fab = document.getElementById('jv-fab');
  if (fab) fab.dataset.state = s;
  if (status != null) setStatus(status);
  else setStatus({ idle: SR ? 'Tap the mic, or type' : 'Type a question', prime: 'One moment…', listen: 'Listening…', think: 'Thinking…', speak: 'Speaking… tap the mic to cut in' }[s] || '');
  const mic = J.el.querySelector('.jv-mic');
  if (mic) mic.classList.toggle('on', s === 'listen' || s === 'prime');
}
function setStatus(t) { const s = J.el && J.el.querySelector('#jv-status'); if (s) s.textContent = t; }

function renderLog() {
  const box = J.el && J.el.querySelector('#jv-log');
  if (!box) return;
  if (!J.log.length) {
    box.innerHTML = `<div class="jv-hello"><b>Hi, I’m Jarvis.</b><span>${SR ? 'Tap the mic and ask' : 'Ask'} “what’s my plan?”, “when do I leave?” or “plan my study sessions”. I can also add things: “add gym tomorrow at 6 pm”.</span>${!homePlace() ? `<span class="jv-tip">${icon('home')}Set your home or commute in <button type="button" class="linkish" data-act="page" data-page="settings" data-anchor="set-travel" data-jv="settings">Settings → Travel time</button> and I’ll tell you when to leave.</span>` : ''}</div>`;
    return;
  }
  box.innerHTML = J.log.map((m, i) => `<div class="jv-msg ${m.who}${m.undone ? ' undone' : ''}">${m.who === 'me' ? `<span>${esc(m.text)}</span>` : `<span>${esc(m.text)}</span>${m.note ? `<small class="jv-note">${esc(m.note)}</small>` : ''}${m.undo || (m.buttons && m.buttons.length) ? `<span class="jv-acts">${m.undo ? `<button type="button" class="btn sm ghost" data-jv-undo="${i}">Undo</button>` : ''}${(m.buttons || []).map(([l], k) => `<button type="button" class="btn sm ghost" data-jv-btn="${i}:${k}">${esc(l)}</button>`).join('')}</span>` : ''}${m.undone ? '<small class="jv-note">Undone</small>' : ''}`}</div>`).join('');
  box.scrollTop = box.scrollHeight;
}

function pushMsg(who, text, extra = {}) {
  J.log.push({ who, text, ...extra });
  if (J.log.length > 24) J.log.splice(0, J.log.length - 24);
  renderLog();
}

/** iPhone only speaks after a tap; a silent utterance inside the tap unlocks later answers. */
function ttsUnlock() {
  if (!TTS || ttsUnlock.done) return;
  ttsUnlock.done = true;
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; TTS.speak(u); } catch { /* fine */ }
}

async function handle(q, { voice = false, intent = null } = {}) {
  hush();
  const it = intent || intentOf(q);
  pushMsg('me', q);
  // a morning brief for today counts as the one Jarvis would give when you first open it
  if (it === 'brief' && nowMin() < 720 && (dayFromQuery(q) || today()) === today() && P.jvLast !== today()) { P.jvLast = today(); saveP(); }
  let ans;
  if (aiOn() && !LOCAL_ONLY.has(it)) {
    setState('think');
    try { ans = await aiAnswer(q, it); } catch (e) { ans = { ...localAnswer(it || 'brief', q), note: aiErrorText(e) }; }
  } else ans = localAnswer(it, q);
  respond(q, ans, { voice });
}

function respond(q, ans, { voice }) {
  const display = ans.plain ? ans.text : renderText(ans.text, false);
  const speech = ans.plain ? renderText(ans.text, true) : renderText(ans.text, true);
  if (display) {
    pushMsg('ai', display, { undo: ans.undo || null, buttons: ans.buttons || [], note: ans.note || '' });
    J.hist.push({ q, a: display });
    if (J.hist.length > 6) J.hist.shift();
  }
  if (!display || ans.stop) { J.hands = 0; setState('idle'); if (display) say(speech); return; }
  setState('speak');
  say(speech, {
    onend: () => {
      if (!jvOpen()) { setState('idle'); return; }
      if (voice && P.jvHands && SR && J.hands < 3) { J.hands++; setTimeout(() => { if (jvOpen() && J.state === 'speak') jvListen({ quiet: true, afterSpeech: true }); }, 300); }
      else { J.hands = 0; setState('idle'); }
    },
  });
}

/**
 * Listens for one question. primer: words to say first (on opening, and on every tap on iPhone).
 * afterSpeech: Jarvis has just finished talking, which works as the prompt, so nothing more is said.
 */
function jvListen({ primer = null, quiet = false, afterSpeech = false } = {}) {
  if (!SR) { setStatus('Voice input isn’t available in this browser. Type instead.'); return; }
  if (rec || priming) { stopListening(); return; }
  hush();
  const p = afterSpeech ? null : primer || (needsPrimer() ? 'I’m listening.' : null);
  listen({
    primer: p,
    onPrime: () => setState('prime'),
    onStart: () => setState('listen'),
    onText: text => setState('listen', `“${text}”`),
    onEnd: (text, err) => {
      if (text) { handle(text, { voice: true }); return; }
      J.hands = 0;
      const msg = quiet ? 'Tap the mic to ask more' : err === 'aborted' ? 'Tap the mic, or type' : voiceError(err);
      setState('idle', msg);
    },
  });
}

function openJarvis({ ask = null } = {}) {
  const el = jvEnsure();
  const was = jvOpen();
  el.hidden = false;
  document.body.classList.add('jv-open');
  const m = document.getElementById('plus-menu');
  if (m) m.remove();
  loadWeather().catch(() => {});
  try { lookupUnresolved(today(), D.addDays(today(), 1)); } catch { /* offline */ }
  if (!J.log.length) renderLog();
  if (was && !ask) { if (SR) jvListen(); return; }
  if (!was && matchMedia('(hover: hover)').matches) setTimeout(() => { const i = el.querySelector('#jv-q'); if (i) i.focus({ preventScroll: true }); }, 30);
  setState('idle');
  ttsUnlock();
  if (ask) { handle(CHIP_Q[ask] || ask, { intent: CHIP_Q[ask] ? ask : null, voice: true }); return; }
  if (P.jvBrief && nowMin() < 720 && nowMin() >= 240 && P.jvLast !== today() && store.items().length) {
    P.jvLast = today(); saveP();
    handle(CHIP_Q.brief, { intent: 'brief', voice: true });
    return;
  }
  if (P.jvListen && SR) {
    const n = nowMin();
    // A short greeting before listening; on iPhone always (it keeps the mic working), elsewhere when answers are spoken.
    const hello = P.jvTalk ? (n >= 240 && n < 720 ? pick(['Morning. What do you need?', 'Morning! What’s up?'], today() + J.n++) : pick(['Yes? I’m listening.', 'Go ahead, I’m listening.'], today() + J.n++)) : IOS ? 'Listening.' : null;
    jvListen({ primer: hello });
  }
}

function jvClose() {
  if (!J.el) return;
  if (J.el.contains(document.activeElement)) document.activeElement.blur();
  if (rec || priming) stopListening();
  hush();
  J.hands = 0;
  J.el.hidden = true;
  document.body.classList.remove('jv-open');
  setState('idle');
}

function ensureJvFab() {
  let b = document.getElementById('jv-fab');
  if (!P.jvFab) { if (b) b.remove(); return; }
  if (b) return;
  b = document.createElement('button');
  b.type = 'button';
  b.id = 'jv-fab';
  b.className = 'jv-fab';
  b.setAttribute('aria-label', 'Jarvis');
  b.title = 'Jarvis (Shift J)';
  b.innerHTML = '<span class="jv-orb" aria-hidden="true"><i></i></span>';
  b.addEventListener('click', () => { if (jvOpen()) jvListen(); else openJarvis(); });
  document.body.appendChild(b);
}

// ================================================================ settings: Travel time and Jarvis cards

function travelCardHtml() {
  const h = Pl.home();
  const auto = autoCommute();
  const modes = Object.entries(G.MODES).map(([k, m]) => `<button type="button" role="radio" aria-checked="${P.mode === k}" class="${P.mode === k ? 'on' : ''}" data-kpa="mode" data-v="${k}">${m.label}</button>`).join('');
  const label = h ? esc(h.label && h.label !== 'Home' ? h.label : 'Saved (your location)') : '<span class="faint">Not set</span>';
  return `<section class="card kp-card" id="set-travel"><h2>${icon('bus')}Travel time</h2>
    <p class="hint">Faint grey bands in the calendar show when you’re on the way: home to your first place, between places that are far apart, and home again after the last one. Gaps between lectures count as time on campus.</p>
    <label class="toggle"><span class="tg-text"><b>Show travel time</b><small class="hint">Also kept free when study sessions are planned</small></span><input type="checkbox" data-kp="travelOn"${P.travelOn ? ' checked' : ''}><i class="sw" aria-hidden="true"></i></label>
    <div class="set-row"><span class="set-lbl">Home</span><span class="kp-home">${label}</span></div>
    <div class="kp-homerow"><input id="kp-home-q" placeholder="${h ? 'New address' : 'Your address'}" autocomplete="street-address" enterkeyhint="search" aria-label="Home address"><button type="button" class="btn sm" data-kpa="home-find">Find</button><button type="button" class="btn sm ghost" data-kpa="home-here">${icon('locate')}I’m home now</button>${h ? `<button type="button" class="btn sm ghost" data-kpa="home-clear">Remove</button>` : ''}</div>
    <div class="set-row"><span class="set-lbl">Home ↔ TUM Garching, door to door</span><span class="inline-sel"><input type="number" class="kp-num" min="0" max="300" step="5" inputmode="numeric" data-kp-num="commute" value="${P.commute || ''}" placeholder="${auto ? `≈ ${auto}` : 'min'}" aria-label="Commute in minutes"> min</span></div>
    <p class="hint kp-sub">${P.commute ? 'Your own time is used for trips between home and campus. Clear it to use the estimate.' : auto ? `Estimated from the distance: about ${auto} min. Type your real time (train, walking, waiting) if you know it.` : 'Set your home, or just type how long your trip to campus takes.'}</p>
    <div class="set-row"><span class="set-lbl">Extra buffer</span><select data-kp-num="buffer" aria-label="Extra buffer">${[0, 5, 10, 15, 20, 30].map(m => `<option value="${m}"${(+P.buffer || 0) === m ? ' selected' : ''}>${m ? `+${m} min` : 'None'}</option>`).join('')}</select></div>
    <label class="toggle"><span class="tg-text"><b>Round up to the quarter hour</b><small class="hint">Example: 1 h 10 of travel + ${+P.buffer || 0} min shows as ${D.fmtDuration(bandMinutes(70))}</small></span><input type="checkbox" data-kp="round"${P.round ? ' checked' : ''}><i class="sw" aria-hidden="true"></i></label>
    <div class="set-row"><span class="set-lbl">Other trips by</span><div class="seg" role="radiogroup" aria-label="Other trips by">${modes}</div></div>
  </section>`;
}

function jarvisCardHtml() {
  const vs = voicesList().filter(v => /^en/i.test(v.lang));
  const auto = pickVoice();
  const prov = AI[P.ai];
  const key = KEYS[P.ai] || '';
  const tg = (k, title, sub) => `<label class="toggle"><span class="tg-text"><b>${title}</b>${sub ? `<small class="hint">${sub}</small>` : ''}</span><input type="checkbox" data-kp="${k}"${P[k] ? ' checked' : ''}><i class="sw" aria-hidden="true"></i></label>`;
  return `<section class="card kp-card" id="set-jarvis"><h2>${icon('jarvis')}Jarvis</h2>
    <p class="hint">Tap the round button above + (or press Shift J) and ask: “What’s my plan?”, “When do I leave?”, “When am I free?”, “Plan my study sessions”, “Add gym tomorrow at 6 pm”. ${SR ? '' : 'This browser can’t listen, so type your questions; answers are still spoken.'}</p>
    ${tg('jvFab', 'Jarvis button on screen')}
    ${TTS ? tg('jvTalk', 'Speak answers') : ''}
    ${SR ? tg('jvListen', 'Listen as soon as it opens') : ''}
    ${SR ? tg('jvHands', 'Keep listening after an answer', 'For follow-up questions without tapping again') : ''}
    ${tg('jvBrief', 'Morning brief', 'The first time you open Jarvis before noon, it tells you about your day')}
    ${tg('jvWeather', 'Weather in the brief', 'From Open-Meteo, for your home area rounded to about 1 km')}
    ${TTS ? `<div class="set-row"><span class="set-lbl">Voice</span><span class="inline-sel"><select data-kp-str="jvVoice" aria-label="Voice"><option value="">Automatic${auto ? ` (${esc(auto.name)})` : ''}</option>${vs.map(v => `<option value="${esc(v.voiceURI)}"${P.jvVoice === v.voiceURI ? ' selected' : ''}>${esc(v.name)} · ${esc(v.lang)}</option>`).join('')}</select><button type="button" class="btn sm" data-kpa="voice-test">${icon('speaker')}Test</button></span></div>
    <div class="set-row"><span class="set-lbl">Speed</span><div class="seg" role="radiogroup" aria-label="Speed">${[[0.9, 'Calm'], [1, 'Normal'], [1.12, 'Brisk']].map(([v, l]) => `<button type="button" role="radio" aria-checked="${+P.jvRate === v}" class="${+P.jvRate === v ? 'on' : ''}" data-kpa="rate" data-v="${v}">${l}</button>`).join('')}</div></div>` : ''}
    <div class="set-row"><span class="set-lbl">Getting ready takes</span><select data-kp-num="jvReady" aria-label="Getting ready takes">${[15, 20, 30, 45, 60, 75, 90].map(m => `<option value="${m}"${(+P.jvReady || 45) === m ? ' selected' : ''}>${D.fmtDuration(m)}</option>`).join('')}</select></div>
    <h3 class="kp-h">${icon('sparkle')}Brain</h3>
    <div class="set-row"><span class="set-lbl">Answers from</span><select data-kp-str="ai" aria-label="AI">
      <option value="off"${P.ai === 'off' ? ' selected' : ''}>Built in (no account, works offline)</option>
      <option value="gemini"${P.ai === 'gemini' ? ' selected' : ''}>Google Gemini (free key)</option>
      <option value="openrouter"${P.ai === 'openrouter' ? ' selected' : ''}>OpenRouter (free key)</option>
      <option value="custom"${P.ai === 'custom' ? ' selected' : ''}>Other, OpenAI-compatible</option></select></div>
    ${prov ? `<div class="kp-ai">
      ${P.ai === 'custom' ? `<label class="kp-field"><span>Address</span><input data-kp-str="aiBase" value="${esc(P.aiBase)}" placeholder="https://api.example.com/v1" autocomplete="off" spellcheck="false"></label>` : ''}
      <label class="kp-field"><span>Key</span><input type="password" data-kp-key="${P.ai}" value="" placeholder="${key ? `Saved on this device (…${esc(key.slice(-4))})` : 'Paste your key'}" autocomplete="off" spellcheck="false"></label>
      <label class="kp-field"><span>Model</span><input data-kp-str="aiModel" value="${esc(P.aiModel)}" placeholder="${esc(prov.model || 'model name')}" autocomplete="off" spellcheck="false"></label>
      <div class="btn-row"><button type="button" class="btn sm" data-kpa="ai-test">Test</button>${key ? '<button type="button" class="btn sm ghost" data-kpa="ai-forget">Remove key</button>' : ''}${prov.keyUrl ? `<a class="btn sm ghost" href="${prov.keyUrl}" target="_blank" rel="noopener">${icon('external')}Get a free key</a>` : ''}<span class="kp-ai-status" id="kp-ai-status"></span></div>
      <p class="hint">${esc(prov.keyHelp)}. The key stays on this device: it is never synced or put in a file. With AI on, your question and a summary of today and tomorrow (titles, times, places, free time, exams; never notes or your home address) go to ${esc(prov.name)}. Free plans allow a limited number of questions a day; adding things and planning always use the built-in brain.</p>
    </div>` : '<p class="hint">The built-in brain knows your calendar, travel, free time and exams, and works offline. An AI key adds free-form chat.</p>'}
  </section>`;
}

function injectSettings() {
  const page = hasDoc && document.querySelector('#view .settings-page');
  if (!page) return;
  const before = page.querySelector('#set-data') || page.querySelector('#set-tum') || null;
  for (const [id, html] of [['set-travel', travelCardHtml], ['set-jarvis', jarvisCardHtml]]) {
    const old = page.querySelector(`#${id}`);
    if (old) { old.outerHTML = html(); continue; }
    const box = document.createElement('div');
    box.innerHTML = html();
    page.insertBefore(box.firstElementChild, before);
  }
}

const refreshCards = () => injectSettings();

async function findHome() {
  const inp = document.getElementById('kp-home-q');
  const q = inp ? inp.value.trim() : '';
  if (!q) { toast('Type your address, or tap “I’m home now” while you’re at home.'); return; }
  const c = G.parseCoords(q);
  if (c) { Pl.setHome(c.lat, c.lng, q, 'coords'); toast('Home saved.'); return; }
  toast('Searching…', { timeout: 2000 });
  try {
    const hit = await G.resolveOnline(q, { bias: Pl.bias() });
    if (!hit) { toast('Nothing found. Try a fuller address, or tap “I’m home now” at home.'); return; }
    Pl.setHome(hit.lat, hit.lng, [hit.label, hit.detail].filter(Boolean).join(', '), hit.src);
    toast(`Home set: ${hit.label}`);
  } catch { toast('The address search isn’t reachable. Check your connection.'); }
}

function homeHere() {
  if (!navigator.geolocation) { toast('This browser can’t share your location.'); return; }
  toast('Finding you…', { timeout: 2500 });
  navigator.geolocation.getCurrentPosition(pos => {
    Pl.setHome(+pos.coords.latitude.toFixed(5), +pos.coords.longitude.toFixed(5), 'Home', 'gps');
    toast('Home saved here.');
  }, err => toast(err.code === 1 ? 'Location access is blocked. Allow it for this site, or type your address.' : 'Couldn’t get your location. Type your address instead.'),
  { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}

async function testAI() {
  const st = document.getElementById('kp-ai-status');
  const show = (t, ok) => { const s = document.getElementById('kp-ai-status'); if (s) { s.textContent = t; s.className = `kp-ai-status ${ok ? 'ok' : 'bad'}`; } };
  if (!KEYS[P.ai]) { show('Paste a key first.', false); return; }
  if (st) { st.textContent = 'Asking…'; st.className = 'kp-ai-status'; }
  try {
    const raw = await callAI(SYSTEM, [], 'Facts (JSON): {}\nUser said: "Say hello in five words or fewer."', { timeout: 20000 });
    const { say: s } = parseAiReply(raw);
    show(`Works: “${s.slice(0, 80)}”`, true);
  } catch (e) { show(aiErrorText(e).replace(/, so this is the built-in answer\./, '.').replace(/^No AI key yet.*/, 'Paste a key first.'), false); }
}

function onSettingsChange(e) {
  const t = e.target;
  if (!t.closest || !t.closest('.kp-card')) return;
  if (t.dataset.kp) {
    P[t.dataset.kp] = t.checked; saveP();
    if (t.dataset.kp === 'jvFab') ensureJvFab();
    if (t.dataset.kp === 'jvTalk') { if (!P.jvTalk) hush(); jvTalkBtn(); }
    if (t.dataset.kp === 'jvWeather' && P.jvWeather) loadWeather(true);
    if (t.dataset.kp === 'travelOn' || t.dataset.kp === 'round') refreshCards();
  } else if (t.dataset.kpNum) {
    const v = Math.max(0, Math.min(300, Math.round(+t.value || 0)));
    P[t.dataset.kpNum] = v; saveP();
    refreshCards();
  } else if (t.dataset.kpStr) {
    const k = t.dataset.kpStr;
    P[k] = t.value.trim();
    if (k === 'ai') P.aiModel = '';
    saveP();
    if (k === 'ai' || k === 'aiBase') refreshCards();
  } else if (t.dataset.kpKey) {
    const v = t.value.trim();
    if (!v) return;
    KEYS[t.dataset.kpKey] = v; saveKeys();
    refreshCards();
    toast('Key saved on this device.');
  }
  decorate();
}

function onSettingsClick(e) {
  const b = e.target.closest('[data-kpa]');
  if (!b || !b.closest('.kp-card')) return;
  const a = b.dataset.kpa;
  if (a === 'home-find') findHome();
  else if (a === 'home-here') homeHere();
  else if (a === 'home-clear') { store.removePlaces([Pl.HOME_ID]); toast('Home removed.'); }
  else if (a === 'mode') { P.mode = b.dataset.v; saveP(); refreshCards(); decorate(); }
  else if (a === 'rate') { P.jvRate = +b.dataset.v; saveP(); refreshCards(); say(renderText(`Leave by ${tk(510)}. Door to door is about ${dk(70)}.`, true), { force: true }); }
  else if (a === 'voice-test') { ttsUnlock(); say(sentences(renderText(briefText(today()), true)).slice(0, 2).join(' ') || 'Hello. Jarvis here.', { force: true }); }
  else if (a === 'ai-test') testAI();
  else if (a === 'ai-forget') { delete KEYS[P.ai]; saveKeys(); refreshCards(); toast('Key removed from this device.'); }
}

// ================================================================ entry points: top-bar button, sidebar cards, keys

const MENU = [
  ['jarvis', 'jarvis', 'Jarvis', '⇧J'],
  ['briefing', 'sun', 'Morning briefing', 'B'],
  ['shutdown', 'moon', 'Close the day', 'E'],
  ['exams', 'grad', 'Exams and study plan', 'P'],
  ['activity', 'grid', 'Activity', 'H'],
  ['voice', 'mic', 'Speak to add', 'V'],
];

function ensureZap() {
  const host = document.getElementById('tb-right');
  if (!host || host.querySelector('.plus-zap')) return;
  const html = `<button type="button" class="ib plus-zap${shutdownDue() ? ' due' : ''}" aria-haspopup="menu" aria-label="Jarvis, briefing, close the day, exams, activity" title="Jarvis, briefing, close the day, exams, activity">${icon('zap')}</button>`;
  const eye = host.querySelector('.eye-btn');
  if (eye) eye.insertAdjacentHTML('beforebegin', html); else host.insertAdjacentHTML('afterbegin', html);
}
function updateZap() {
  const due = shutdownDue();
  const b = document.querySelector('.plus-zap');
  if (b) b.classList.toggle('due', due);
  document.querySelectorAll('.plus-acts [data-pm="shutdown"]').forEach(x => x.classList.toggle('due', due));
  document.body.classList.toggle('plus-due', due);
}

function toggleMenu(btn) {
  const old = document.getElementById('plus-menu');
  if (old) { old.remove(); return; }
  const m = document.createElement('div');
  m.id = 'plus-menu';
  m.className = 'plus-menu';
  m.setAttribute('role', 'menu');
  m.innerHTML = MENU.filter(([a]) => a !== 'voice' || SR).map(([a, ic, label, key]) => `<button type="button" role="menuitem" data-pm="${a}">${icon(ic)}<span>${label}${a === 'shutdown' && shutdownDue() ? ' <i class="pl-dot"></i>' : ''}</span><kbd>${key}</kbd></button>`).join('');
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect();
  m.style.top = `${Math.round(r.bottom + 6)}px`;
  m.style.right = `${Math.max(8, Math.round(innerWidth - r.right))}px`;
  const first = m.querySelector('button');
  if (first) first.focus({ preventScroll: true });
}

function runAction(a) {
  const m = document.getElementById('plus-menu');
  if (m) m.remove();
  if (document.body.classList.contains('drawer-open')) { const scrim = document.getElementById('scrim'); if (scrim) scrim.click(); }
  if (a === 'jarvis') openJarvis();
  else if (a === 'briefing') openBriefing();
  else if (a === 'shutdown') openShutdown();
  else if (a === 'exams') openExams();
  else if (a === 'activity') openActivity();
  else if (a === 'voice') voiceKey();
}

function sidebarHtml() {
  const d = today();
  const up = exams().filter(e => daysLeft(e.date) >= 0).slice(0, 3);
  const counts = contributions();
  let n20 = 0;
  const from = D.addDays(d, -7 * 20);
  for (const [k, v] of counts) if (k > from && k <= d) n20 += v.length;
  const ex = up.length ? `<div class="plus-card extra"><h4>Exams<button type="button" class="ib sm" data-pm="exams" aria-label="Exams and study plan">${icon('grad')}</button></h4>
    <ul class="plus-exl">${up.map(e => {
      const ss = sessionsOf(e.id), done = ss.filter(t => t.done).length, n = daysLeft(e.date);
      return `<li style="--c:${calColor(e.calendarId)}"><button type="button" data-pm="exams"><span class="t">${esc(courseOf(e))}</span><span class="n">${n === 0 ? 'today' : n === 1 ? 'tomorrow' : `${n} days`}</span>${ss.length ? `<i class="bar"><i style="width:${Math.round((done / ss.length) * 100)}%"></i></i>` : ''}</button></li>`;
    }).join('')}</ul></div>` : '';
  return `${ex}<div class="plus-card extra"><h4>Activity<small>${n20} done in 20 weeks</small></h4>
    <button type="button" class="plus-hmbtn" data-pm="activity" aria-label="Open activity">${heatmapHtml(20, { counts })}</button></div>`;
}

function actsHtml() {
  const label = { jarvis: 'Jarvis', briefing: 'Briefing', shutdown: 'Close the day', exams: 'Exams', activity: 'Activity' };
  return `<div class="plus-acts">${MENU.filter(([a]) => label[a]).map(([a, ic]) => `<button type="button" data-pm="${a}"${a === 'shutdown' && shutdownDue() ? ' class="due"' : ''}>${icon(ic)}<span>${label[a]}</span></button>`).join('')}</div>`;
}

function ensureSidebar() {
  const sb = document.getElementById('sidebar');
  if (!sb || !sb.firstElementChild) return;
  const nav = sb.querySelector('.sb-nav');
  if (nav && !sb.querySelector('.plus-acts')) nav.insertAdjacentHTML('afterend', actsHtml());
  if (sb.querySelector('.plus-sb')) return;
  const wrap = document.createElement('div');
  wrap.className = 'plus-sb';
  wrap.innerHTML = sidebarHtml();
  const cals = sb.querySelector('.sb-cals');
  if (cals) sb.insertBefore(wrap, cals); else sb.appendChild(wrap);
}

// ================================================================ clicks inside the dialog

function onDlgClick(e) {
  const sd = e.target.closest('[data-sd]');
  if (sd) { const li = sd.closest('.sd-row'); if (li) setChoice(li.dataset.id, sd.dataset.sd); return; }
  const cell = e.target.closest('.hm-c[data-d]');
  if (cell && view === 'activity') {
    actSel = cell.dataset.d;
    dlg().querySelectorAll('.hm-c.sel').forEach(x => x.classList.remove('sel'));
    cell.classList.add('sel');
    const box = dlg().querySelector('#hm-day');
    if (box) box.innerHTML = dayDetail(actSel);
    return;
  }
  const b = e.target.closest('[data-p]');
  if (!b) return;
  const a = b.dataset.p;
  if (a === 'close') closeDlg();
  else if (a === 'open') { closeDlg(); const k = b.dataset.key; const i = k.lastIndexOf('@'); openEditor(i < 0 ? { id: k } : { id: k.slice(0, i), occurrence: k.slice(i + 1) || null }); }
  else if (a === 'tick') tick(b.dataset.id, b.dataset.date);
  else if (a === 'exams') openExams();
  else if (a === 'say-brief') { closeDlg(); openJarvis({ ask: 'brief' }); }
  else if (a === 'sd-close') closeDay();
  else if (a === 'sd-undo') { const undo = LAST; closeDlg(); if (undo) { undo(); toast('Day reopened'); } updateZap(); }
  else if (a === 'sd-all') { for (const r of (SD && SD.rows) || []) setChoice(r.t.id, b.dataset.v === 'tomorrow' && r.t.repeat ? 'keep' : b.dataset.v); }
  else if (a === 'ex-new') { EX = { screen: 'form', id: null, result: null }; renderExams(); setTimeout(() => { const f = dlg().querySelector('#ex-course'); if (f) f.focus(); }, 30); }
  else if (a === 'ex-edit') { EX = { screen: 'form', id: b.dataset.id, result: null }; renderExams(); }
  else if (a === 'ex-back') { EX = { screen: 'list', id: null, result: null }; renderExams(); }
  else if (a === 'ex-save') saveExamForm(false);
  else if (a === 'ex-plan') runPlan([b.dataset.id]);
  else if (a === 'ex-planall') runPlan(exams().filter(x => daysLeft(x.date) >= 1).map(x => x.id));
  else if (a === 'ex-sessions') { EX = { screen: 'sessions', id: b.dataset.id, result: null }; renderExams(); }
  else if (a === 'ex-undo') undoPlan();
  else if (a === 'ex-delete') deleteExam(b.dataset.id);
}

function onDlgChange(e) {
  const t = e.target;
  if (t.dataset.pref) { P[t.dataset.pref] = t.checked; saveP(); updateZap(); }
  else if (t.id === 'sd-at' && D.isValidTime(t.value)) { P.shutdownAt = t.value; P.lastPrompt = ''; saveP(); updateZap(); }
  else if (t.dataset.cap !== undefined) { P.studyCap = +t.value || 3; saveP(); toast(`Plans now use at most ${P.studyCap} sessions a day. Plan again to apply it.`); }
}

function tick(id, date) {
  const t = store.get(id);
  if (!t) return;
  haptic();
  if (t.repeat) {
    const dd = new Set(t.doneDates || []);
    if (dd.has(date)) dd.delete(date); else dd.add(date);
    store.upsert({ ...t, doneDates: [...dd].sort() });
  } else {
    const done = !t.done;
    store.upsert({ ...t, done, doneAt: done ? Date.now() : null });
  }
  refreshView();
}

function refreshView() {
  if (!dlgEl || !dlgEl.open) return;
  if (view === 'briefing') { const top0 = dlgEl.scrollTop; showDlg('briefing', briefingHtml()); dlgEl.scrollTop = top0; }
  else if (view === 'exams') renderExams();
}

// ================================================================ styles and icons

const ICONS = {
  zap: '<path d="M13.5 2.5L5 13.5h6.5l-1 8 8.5-11H12.5z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
  grad: '<path d="M2.5 9.5L12 5l9.5 4.5L12 14z"/><path d="M6.5 11.5v4c0 1.5 2.5 3 5.5 3s5.5-1.5 5.5-3v-4M21.5 9.5v5"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
  jarvis: '<circle cx="12" cy="12" r="8.5"/><path d="M7.5 12.5c1.1-2.4 2.3-2.4 3.4 0s2.4 2.4 3.5 0 2.2-2.4 2.6-.6"/>',
  speaker: '<path d="M4.5 9.5h3l4.5-4v13l-4.5-4h-3z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  'speaker-off': '<path d="M4.5 9.5h3l4.5-4v13l-4.5-4h-3z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  send: '<path d="M4.5 11.5L20 4.5l-6.5 15.5-2.6-6.4z"/><path d="M10.9 13.6L20 4.5"/>',
};

const STYLES = `
:root { --hm0: #ebedf0; --hm1: #9be9a8; --hm2: #40c463; --hm3: #30a14e; --hm4: #216e39; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --hm0: #262b33; --hm1: #0e4429; --hm2: #006d32; --hm3: #26a641; --hm4: #39d353; } }
:root[data-theme="dark"] { --hm0: #262b33; --hm1: #0e4429; --hm2: #006d32; --hm3: #26a641; --hm4: #39d353; }

.plus-zap { position: relative; }
.plus-zap.due::after { content: ""; position: absolute; top: 7px; right: 7px; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 2px var(--bg); }
.plus-menu { position: fixed; z-index: 60; min-width: 250px; padding: 6px; border-radius: 14px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); display: flex; flex-direction: column; animation: plus-pop .14s ease-out; }
.plus-menu button { display: flex; align-items: center; gap: 11px; padding: 9px 10px; border-radius: 9px; font-weight: 600; text-align: left; }
.plus-menu button:hover, .plus-menu button:focus-visible { background: var(--surface-2); outline: none; }
.plus-menu button .ic { color: var(--accent); }
.plus-menu span { flex: 1; }
.plus-menu kbd { font: 600 11px var(--font-mono); color: var(--faint); border: 1px solid var(--line); border-radius: 5px; padding: 1px 6px; }
.pl-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--accent); vertical-align: 2px; margin-left: 4px; }
@keyframes plus-pop { from { opacity: 0; transform: translateY(-4px); } }

.plus-dlg { width: 560px; flex-direction: column; }
.plus-dlg.wide { width: 790px; }
.plus-dlg[open] { display: flex; }
.pl-top { position: sticky; top: 0; z-index: 3; display: flex; align-items: center; gap: 10px; padding: 12px 14px; background: var(--surface); border-bottom: 1px solid var(--line); }
.pl-ttl { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.2; }
.pl-ttl b { font: 680 19px/1.2 var(--font-display); letter-spacing: -0.015em; }
.pl-ttl small { color: var(--muted); font-size: 13px; }
.pl-body { padding: 16px 18px 20px; display: flex; flex-direction: column; gap: 16px; flex: 1; }
.pl-foot { position: sticky; bottom: 0; z-index: 3; display: flex; align-items: center; gap: 8px; padding: 12px 14px; background: var(--surface); border-top: 1px solid var(--line); flex-wrap: wrap; }
.pl-foot .grow { flex: 1; }
.pl-foot input[type="time"] { height: 34px; }
.pl-sec { display: flex; flex-direction: column; gap: 8px; }
.pl-off { margin: 0; padding: 6px 10px; border: 1px dashed color-mix(in srgb, var(--c) 45%, var(--line)); border-radius: 10px; font-size: 13.5px; color: var(--muted); opacity: .8; }
.pl-off b { font-weight: 620; }
.pl-trip { margin: 0; display: flex; align-items: center; gap: 8px; padding: 7px 10px; border-radius: 10px; font-size: 13.5px; color: var(--muted); background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--ink) 5%, transparent) 0 6px, transparent 6px 12px); border: 1px dashed var(--line-strong); }
.pl-trip .ic { width: 16px; height: 16px; flex: none; }
.pl-trip b { color: var(--ink); }
.pl-trip.past { opacity: .55; }
.pl-say { flex: none; }
.pl-h { display: flex; align-items: center; gap: 7px; margin: 0; font-size: 12px; font-weight: 700; letter-spacing: .07em; text-transform: uppercase; color: var(--muted); flex-wrap: wrap; }
.pl-h .ic { width: 16px; height: 16px; }
.pl-h small { text-transform: none; letter-spacing: 0; font-weight: 500; font-size: 12.5px; margin-left: 4px; }
.pl-lead { margin: 0; font-size: 15px; }
.pl-empty, .pl-more { margin: 0; color: var(--muted); font-size: 14px; }
.pl-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.pl-stats span { display: flex; flex-direction: column; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); color: var(--muted); font-size: 12.5px; }
.pl-stats b { color: var(--ink); font: 700 20px/1.15 var(--font-display); }
.pl-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.pl-ev > button, .pl-exrow > button { width: 100%; display: flex; align-items: flex-start; gap: 12px; padding: 8px 10px; border-radius: 11px; text-align: left; border-left: 3px solid var(--c); background: color-mix(in srgb, var(--c) 8%, transparent); }
.pl-ev > button:hover, .pl-exrow > button:hover { background: color-mix(in srgb, var(--c) 15%, transparent); }
.pl-ev.past { opacity: .5; }
.pl-ev.now > button { background: color-mix(in srgb, var(--c) 18%, transparent); }
.pl-time { width: 52px; flex: none; display: flex; flex-direction: column; font-weight: 650; font-size: 13.5px; font-variant-numeric: tabular-nums; }
.pl-time small { color: var(--faint); font-weight: 500; font-size: 12px; }
.pl-what { min-width: 0; flex: 1; display: flex; flex-direction: column; }
.pl-what b { font-weight: 650; }
.pl-what small { color: var(--muted); font-size: 12.5px; display: flex; align-items: center; gap: 4px; }
.pl-what small .ic { width: 13px; height: 13px; flex: none; }
.pl-now { font-style: normal; font-size: 10.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #fff; background: var(--c); border-radius: 5px; padding: 1px 5px; vertical-align: 2px; }
.pl-gap { margin: 0; padding: 10px 12px; border-radius: 12px; border: 1px dashed var(--line-strong); display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; }
.pl-gap span { flex-basis: 100%; color: var(--muted); font-size: 13px; }
.pl-task { display: flex; align-items: center; gap: 10px; padding: 4px 4px 4px 6px; }
.pl-task .pl-tt { flex: 1; min-width: 0; display: flex; flex-direction: column; text-align: left; padding: 3px 4px; border-radius: 8px; }
.pl-task .pl-tt:hover { background: var(--surface-2); }
.pl-task b { font-weight: 600; }
.pl-task small { color: var(--muted); font-size: 12.5px; }
.pl-task small.late, .sd-main small.late { color: var(--danger); }
.pl-task.done b { text-decoration: line-through; color: var(--faint); }
.pl-cd { width: 52px; flex: none; display: flex; flex-direction: column; align-items: center; line-height: 1.05; }
.pl-cd b { font: 750 20px var(--font-display); color: var(--c); }
.pl-cd small { font-size: 11px; color: var(--muted); }
.pl-quote { margin: 0; padding: 8px 14px; border-left: 3px solid var(--accent); color: var(--muted); font-style: italic; }
.pl-input { width: 100%; height: 42px; border: 1px solid var(--line); border-radius: 10px; padding: 0 12px; background: var(--surface); color: var(--ink); font: inherit; }

.sd-done { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.sd-done li { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px 3px 7px; border-radius: 99px; background: color-mix(in srgb, var(--ok) 13%, transparent); color: var(--ok); font-size: 13px; font-weight: 600; }
.sd-done .ic { width: 14px; height: 14px; stroke-width: 2.6; }
.sd-hint { margin: -2px 0 2px; font-size: 13px; color: var(--muted); }
.sd-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.sd-row { display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 12px; border-radius: 12px; border: 1px solid var(--line); border-left: 3px solid var(--c); background: var(--surface); touch-action: pan-y; transition: transform .18s, background .15s; user-select: none; }
.sd-row.dragging { transition: none; }
.sd-row[data-swipe="done"] { background: color-mix(in srgb, var(--ok) 14%, var(--surface)); }
.sd-row[data-swipe="tomorrow"] { background: color-mix(in srgb, var(--accent) 12%, var(--surface)); }
.sd-row[data-choice="done"] .sd-main b { text-decoration: line-through; color: var(--muted); }
.sd-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.sd-main b { font-weight: 600; overflow-wrap: anywhere; }
.sd-main small { color: var(--muted); font-size: 12.5px; }
.sd-seg { flex: none; }
.sd-seg button { height: 28px; padding: 0 9px; font-size: 12.5px; }
.sd-seg button[data-sd="done"].on { color: var(--ok); }
.sd-seg button[data-sd="tomorrow"].on { color: var(--accent); }
.sd-all { display: flex; gap: 6px; justify-content: flex-end; }
.pl-closed { align-items: center; text-align: center; }
.pl-bigcheck { width: 64px; height: 64px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--ok) 15%, transparent); color: var(--ok); }
.pl-bigcheck .ic { width: 34px; height: 34px; stroke-width: 2.4; }

.pl-exams { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.pl-exam { padding: 12px 14px; border-radius: 14px; border: 1px solid var(--line); border-left: 4px solid var(--c); display: flex; flex-direction: column; gap: 8px; }
.pl-exam.past { opacity: .6; }
.pl-exam-head { display: flex; align-items: center; gap: 12px; }
.pl-cd.big b { font-size: 26px; }
.pl-prog, .plus-exl .bar { display: block; height: 6px; border-radius: 99px; background: var(--surface-2); overflow: hidden; }
.pl-prog i, .plus-exl .bar i { display: block; height: 100%; border-radius: inherit; background: var(--c); }
.pl-exam-sub { margin: 0; font-size: 13px; color: var(--muted); }
.pl-exam-acts { display: flex; gap: 6px; flex-wrap: wrap; }
.pl-capline { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 9px 12px; border-radius: 12px; background: var(--surface-2); font-size: 14px; color: var(--muted); }
.pl-capline .ic { width: 17px; height: 17px; color: var(--accent); }
.pl-capline select { height: 32px; padding: 0 8px; }
.pl-plan-hint { margin: -4px 0 0; font-size: 13px; color: var(--muted); }
.pl-perex { list-style: none; margin: -6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 3px; font-size: 13.5px; color: var(--muted); }
.pl-perex li { display: flex; align-items: center; gap: 7px; }
.pl-perex i { width: 9px; height: 9px; border-radius: 50%; background: var(--c); flex: none; }
.pl-perex b { color: var(--ink); font-weight: 650; }
.pl-emptybox { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 10px; padding: 18px 8px; color: var(--muted); }
.pl-emptybox > .ic { width: 40px; height: 40px; color: var(--accent); }
.pl-emptybox p { margin: 0; max-width: 46ch; }
.pl-form { gap: 14px; }
.pl-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; }
.pl-form .ed-field input, .pl-form .ed-field select { width: 100%; }
.pl-form .hint { margin: 0; font-size: 13px; color: var(--muted); }
.pl-plan { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.pl-plan > li > b { font-size: 13px; color: var(--muted); }
.pl-plan ul { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
.pl-plan ul li { display: flex; gap: 8px; align-items: baseline; padding: 6px 10px; border-radius: 9px; background: var(--surface-2); font-weight: 600; font-size: 14px; }
.pl-plan ul li span { width: 46px; flex: none; font-variant-numeric: tabular-nums; color: var(--muted); font-weight: 650; }
.pl-plan ul li .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--c); flex: none; align-self: center; }
.pl-plan ul li small { margin-left: auto; color: var(--faint); font-weight: 500; font-size: 12px; white-space: nowrap; }
.pl-plan li.k-final { background: color-mix(in srgb, var(--c) 14%, var(--surface-2)); }
.warn { color: var(--warn); }

.hm { --cell: 10px; --gap: 2px; }
.hm.big { --cell: 10px; --gap: 3px; display: flex; align-items: flex-start; gap: 6px; }
.hm-g { display: grid; grid-template-rows: repeat(7, var(--cell)); grid-auto-flow: column; grid-auto-columns: var(--cell); gap: var(--gap); }
.hm-months { display: grid; grid-template-columns: repeat(var(--weeks), var(--cell)); column-gap: var(--gap); font-size: 11px; color: var(--muted); height: 15px; margin-bottom: 4px; }
.hm-months span { white-space: nowrap; }
.hm-days { flex: none; display: grid; grid-template-rows: repeat(7, var(--cell)); gap: var(--gap); margin-top: 21px; font-size: 10px; line-height: var(--cell); color: var(--muted); }
.hm-c { display: block; width: var(--cell, 10px); height: var(--cell, 10px); border-radius: 2px; background: var(--hm0); outline: 1px solid rgb(27 31 35 / .06); outline-offset: -1px; }
.hm-c.l1 { background: var(--hm1); } .hm-c.l2 { background: var(--hm2); } .hm-c.l3 { background: var(--hm3); } .hm-c.l4 { background: var(--hm4); }
.hm-c.fut { background: transparent; outline: 0; }
.hm.big .hm-c[data-d] { cursor: pointer; }
.hm-c.sel { outline: 2px solid var(--ink); outline-offset: 0; }
.hm-c.ring { outline: 2px solid var(--accent); outline-offset: 1px; }
.hm-scroll { min-width: 0; overflow-x: auto; padding: 2px 3px 6px; -webkit-overflow-scrolling: touch; }
.hm-scroll > * { width: max-content; padding-right: 3px; }
.hm-legend { display: flex; align-items: center; gap: 3px; justify-content: flex-end; font-size: 11.5px; color: var(--muted); }
.hm-legend span:first-child { margin-right: 4px; } .hm-legend span:last-child { margin-left: 4px; }
.hm-legend .hm-c { --cell: 11px; }
.hm-day { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; border-radius: 12px; background: var(--surface-2); }
.hm-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.hm-list li { display: flex; align-items: center; gap: 8px; font-size: 14px; }
.hm-list li span { flex: 1; min-width: 0; }
.hm-list li small { color: var(--faint); font-size: 12px; }
.hm-list .ic { width: 15px; height: 15px; color: var(--hm3); flex: none; }
.pl-closed .hm { margin-top: 4px; }

.plus-sb { display: flex; flex-direction: column; gap: 18px; }
.plus-card h4 { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 0 8px; padding-left: 4px; font-size: 11.5px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); }
.plus-card h4 small { text-transform: none; letter-spacing: 0; font-weight: 500; font-size: 11.5px; color: var(--faint); }
.plus-exl { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.plus-exl button { width: 100%; display: grid; grid-template-columns: 1fr auto; gap: 4px 8px; align-items: center; padding: 6px 6px; border-radius: 8px; text-align: left; }
.plus-exl button:hover { background: var(--surface-2); }
.plus-exl .t { font-size: 13.5px; font-weight: 600; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.plus-exl .n { font-size: 12.5px; font-weight: 700; color: var(--c); font-variant-numeric: tabular-nums; }
.plus-exl .bar { grid-column: 1 / -1; height: 4px; }
.plus-hmbtn { display: block; padding: 4px; border-radius: 8px; }
.plus-hmbtn:hover { background: var(--surface-2); }

.plus-mic { display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: 9px; color: var(--muted); flex: none; }
.plus-mic:hover { background: var(--surface-2); color: var(--ink); }
.plus-mic.on { color: #fff; background: var(--danger); animation: plus-pulse 1.2s infinite; }
.plus-mic .ic { width: 18px; height: 18px; }
.tb-qa .plus-mic { position: absolute; right: 4px; top: 3px; }
.tb-qa input { padding-right: 42px !important; }
.plus-listen { position: fixed; left: 50%; bottom: calc(96px + env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 120; width: min(440px, calc(100vw - 24px)); display: flex; align-items: center; gap: 14px; padding: 14px 14px 14px 16px; border-radius: 18px; background: var(--ink); color: var(--bg); box-shadow: var(--shadow); animation: plus-pop .16s ease-out; }
.plus-listen > div { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
.plus-listen small { opacity: .75; font-size: 13.5px; overflow-wrap: anywhere; }
.plus-listen .ib { color: inherit; }
.plus-listen .pl-type { margin-top: 6px; background: var(--bg); color: var(--ink); border-color: transparent; }
.plus-listen[data-state="release"] .pl-mic-big, .plus-listen[data-state="fail"] .pl-mic-big, .plus-listen[data-state="prime"] .pl-mic-big { animation: none; background: color-mix(in srgb, var(--bg) 25%, transparent); }
.pl-mic-big { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: var(--danger); color: #fff; flex: none; animation: plus-pulse 1.2s infinite; }
@keyframes plus-pulse { 0% { box-shadow: 0 0 0 0 rgb(209 41 28 / .5); } 70% { box-shadow: 0 0 0 12px rgb(209 41 28 / 0); } 100% { box-shadow: 0 0 0 0 rgb(209 41 28 / 0); } }
#fab { -webkit-touch-callout: none; user-select: none; -webkit-user-select: none; }

/* travel time: very faint grey bands in the time grid, faint rows in day lists */
.kt-band { position: absolute; left: 0; right: 0; z-index: 0; pointer-events: none; border-radius: 4px;
  background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--ink) 7%, transparent) 0 5px, color-mix(in srgb, var(--ink) 2.5%, transparent) 5px 10px); }
.kt-band.out { border-top: 1.5px dashed color-mix(in srgb, var(--ink) 28%, transparent); }
.kt-band.back { border-bottom: 1.5px dashed color-mix(in srgb, var(--ink) 20%, transparent); }
.kt-band.tight { background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--warn) 16%, transparent) 0 5px, transparent 5px 10px); }
.kt-band.late { background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--danger) 16%, transparent) 0 5px, transparent 5px 10px); }
.kt-band span { position: absolute; left: 4px; right: 3px; top: 2px; font-size: 10.5px; line-height: 1.2; font-weight: 600; color: color-mix(in srgb, var(--ink) 45%, transparent); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kt-band.back span { top: auto; bottom: 2px; }
.tg-week .kt-band span { font-size: 9.5px; }
.row.kt-trip { opacity: .62; border-style: dashed; background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--ink) 4%, transparent) 0 6px, transparent 6px 12px); }
.row.kt-trip .bar { background: var(--line-strong); }
.row.kt-trip .row-main { cursor: default; padding-top: 7px; padding-bottom: 7px; }
.row.kt-trip .row-title { font-weight: 600; font-size: 13.5px; }
.row.kt-trip .row-title .ic { width: 15px; height: 15px; color: var(--muted); }
.row.kt-trip.tight { opacity: .85; border-color: color-mix(in srgb, var(--warn) 60%, var(--line)); }
.row.kt-trip.late { opacity: .9; border-color: color-mix(in srgb, var(--danger) 60%, var(--line)); }

/* Jarvis */
.jv-orb { position: relative; width: 34px; height: 34px; border-radius: 50%; flex: none; display: block;
  background: radial-gradient(circle at 35% 30%, #fff 0 6%, color-mix(in srgb, var(--accent) 70%, #fff) 18%, var(--accent) 55%, color-mix(in srgb, var(--accent) 60%, #000) 100%);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent), 0 6px 18px color-mix(in srgb, var(--accent) 35%, transparent); }
.jv-orb i { position: absolute; inset: 6px; border-radius: 50%; border: 2px solid rgb(255 255 255 / .55); border-left-color: transparent; border-bottom-color: transparent; }
[data-state="listen"] .jv-orb, .jv-fab[data-state="listen"] .jv-orb { animation: jv-listen 1.1s ease-in-out infinite; }
[data-state="think"] .jv-orb i, [data-state="prime"] .jv-orb i { animation: jv-spin .9s linear infinite; }
[data-state="speak"] .jv-orb { animation: jv-speak .7s ease-in-out infinite alternate; }
@keyframes jv-listen { 0%, 100% { box-shadow: 0 0 0 3px color-mix(in srgb, var(--danger) 30%, transparent); } 50% { box-shadow: 0 0 0 9px color-mix(in srgb, var(--danger) 0%, transparent); } }
@keyframes jv-spin { to { transform: rotate(360deg); } }
@keyframes jv-speak { from { transform: scale(.94); } to { transform: scale(1.06); } }
.jv-fab { position: fixed; z-index: 22; right: calc(24px + env(safe-area-inset-right)); bottom: calc(24px + env(safe-area-inset-bottom)); width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); }
.jv-fab .jv-orb { width: 36px; height: 36px; }
.jv-fab:active { transform: scale(.94); }
body.jv-open .jv-fab, body[data-page="settings"] .jv-fab, body[data-page="map"] .jv-fab { display: none; }
.jv { position: fixed; z-index: 70; right: calc(20px + env(safe-area-inset-right)); bottom: calc(20px + env(safe-area-inset-bottom)); width: min(420px, calc(100vw - 24px)); }
.jv[hidden] { display: none; }
.jv-card { display: flex; flex-direction: column; max-height: min(72vh, 640px); background: var(--surface); border: 1px solid var(--line); border-radius: 20px; box-shadow: var(--shadow), 0 20px 60px rgb(0 0 0 / .18); overflow: hidden; animation: plus-pop .16s ease-out; }
.jv-top { display: flex; align-items: center; gap: 10px; padding: 12px 10px 10px 14px; border-bottom: 1px solid var(--line); }
.jv-ttl { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.2; }
.jv-ttl b { font: 700 17px/1.2 var(--font-display); }
.jv-ttl small { color: var(--muted); font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.jv-log { flex: 1; min-height: 120px; overflow-y: auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; -webkit-overflow-scrolling: touch; }
.jv-hello { display: flex; flex-direction: column; gap: 6px; color: var(--muted); font-size: 14px; }
.jv-hello b { color: var(--ink); font-size: 15px; }
.jv-tip { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 13px; }
.jv-tip .ic { width: 15px; height: 15px; color: var(--accent); }
.linkish { color: var(--accent); font-weight: 600; text-decoration: underline; text-underline-offset: 2px; padding: 0; }
.jv-msg { max-width: 92%; display: flex; flex-direction: column; gap: 6px; padding: 9px 12px; border-radius: 14px; font-size: 14.5px; line-height: 1.45; }
.jv-msg.me { align-self: flex-end; background: color-mix(in srgb, var(--accent) 14%, var(--surface)); border-bottom-right-radius: 5px; }
.jv-msg.ai { align-self: flex-start; background: var(--surface-2); border-bottom-left-radius: 5px; }
.jv-msg.undone > span:first-child { text-decoration: line-through; color: var(--faint); }
.jv-note { color: var(--muted); font-size: 12px; }
.jv-acts { display: flex; gap: 4px; flex-wrap: wrap; margin: 0 -6px -4px; }
.jv-chips { display: flex; gap: 6px; padding: 0 12px 8px; overflow-x: auto; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
.jv-chips::-webkit-scrollbar { display: none; }
.jv-chips button { flex: none; height: 30px; padding: 0 11px; border-radius: 99px; border: 1px solid var(--line-strong); font-size: 13px; font-weight: 600; color: var(--muted); background: var(--surface); }
.jv-chips button:hover { color: var(--ink); background: var(--surface-2); }
.jv-in { display: flex; align-items: center; gap: 6px; padding: 8px 10px 10px 12px; border-top: 1px solid var(--line); }
.kp-card input:not([type="checkbox"]):not([type="number"]), .jv-in input { height: 40px; border: 1px solid var(--line); background: var(--surface); border-radius: 10px; padding: 0 12px; min-width: 0; color: var(--ink); }
.jv-in input { flex: 1; height: 42px; border-radius: 12px; }
.jv-mic { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; background: var(--accent); color: var(--on-accent); flex: none; box-shadow: 0 6px 16px color-mix(in srgb, var(--accent) 35%, transparent); }
.jv-mic .ic { width: 22px; height: 22px; }
.jv-mic.on { background: var(--danger); color: #fff; animation: plus-pulse 1.2s infinite; }

/* settings cards */
.kp-card .kp-home { color: var(--muted); max-width: 60%; text-align: right; overflow-wrap: anywhere; }
.kp-homerow { display: flex; gap: 6px; flex-wrap: wrap; padding: 0 0 10px; }
.kp-homerow input { flex: 1 1 180px; min-width: 0; }
.kp-num { width: 84px; }
.kp-sub { margin: -4px 0 6px; font-size: 13px; }
.kp-h { display: flex; align-items: center; gap: 7px; margin: 14px 0 2px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 15px; font-weight: 680; }
.kp-h .ic { width: 17px; height: 17px; color: var(--accent); }
.kp-ai { display: flex; flex-direction: column; gap: 8px; padding-top: 6px; }
.kp-field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--muted); font-weight: 600; }
.kp-field input { width: 100%; }
.kp-ai-status { font-size: 13px; color: var(--muted); }
.kp-ai-status.ok { color: var(--ok); }
.kp-ai-status.bad { color: var(--danger); }

.plus-acts { display: none; }
/* Narrow screens: the top bar has no room for another button, so the actions sit at the top of the drawer. */
@media (max-width: 819px) {
  .plus-zap { display: none !important; }
  .plus-acts { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 2px 0; }
  .plus-acts button { position: relative; display: flex; align-items: center; gap: 8px; padding: 10px 10px; border-radius: 11px; background: var(--surface-2); font-weight: 600; font-size: 14px; text-align: left; }
  .plus-acts .ic { width: 18px; height: 18px; color: var(--accent); flex: none; }
  .plus-acts button.due::after, body.plus-due .menu-btn::after { content: ""; position: absolute; top: 7px; right: 7px; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 2px var(--bg); }
  body.plus-due .menu-btn { position: relative; }
}
@media (min-width: 700px) and (hover: none) and (pointer: coarse) {
  .jv-fab { right: calc(28px + env(safe-area-inset-right)); bottom: calc(98px + env(safe-area-inset-bottom)); }
}
@media (max-width: 699px) {
  .plus-dlg, .plus-dlg.wide { width: 100vw; }
  .pl-stats b { font-size: 18px; }
  .sd-row { flex-wrap: wrap; }
  .sd-seg { width: 100%; }
  .sd-seg button { flex: 1; }
  .plus-menu { left: 8px; right: 8px !important; }
  .plus-listen { bottom: calc(140px + env(safe-area-inset-bottom)); }
  .jv-fab { width: 48px; height: 48px; right: calc(21px + env(safe-area-inset-right)); bottom: calc(144px + env(safe-area-inset-bottom)); }
  .jv-fab .jv-orb { width: 33px; height: 33px; }
  body:not(.jv-open)[data-page="map"] .jv-fab { display: grid; }
  .jv { left: 0; right: 0; bottom: 0; width: 100%; }
  .jv-card { max-height: 78vh; border-radius: 20px 20px 0 0; padding-bottom: env(safe-area-inset-bottom); }
  .kp-card .kp-home { max-width: 100%; text-align: left; }
}
@media (prefers-reduced-motion: reduce) { .plus-mic.on, .pl-mic-big, .plus-menu, .plus-listen, .jv-orb, .jv-orb i, .jv-mic.on, .jv-card { animation: none !important; } }
`;

// ================================================================ start

function announce() {
  if (P.seen === PLUS_VER) return;
  if (document.querySelector('dialog[open]') || jvOpen()) { setTimeout(announce, 4000); return; }
  P.seen = PLUS_VER; saveP();
  toast('Plus updated: travel time in the calendar, Jarvis, and a study planner for all exams at once.', {
    action: 'Set up', timeout: 12000,
    onAction: () => { const b = document.createElement('button'); b.dataset.act = 'page'; b.dataset.page = 'settings'; b.dataset.anchor = 'set-travel'; b.hidden = true; document.body.appendChild(b); b.click(); b.remove(); },
  });
}

function init() {
  if (document.getElementById('plus-css')) return;
  const st = document.createElement('style');
  st.id = 'plus-css';
  st.textContent = STYLES;
  document.head.appendChild(st);
  document.body.insertAdjacentHTML('beforeend', `<svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">${Object.entries(ICONS).map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${v}</symbol>`).join('')}</svg>`);

  const tb = document.getElementById('tb-right');
  if (tb) new MutationObserver(ensureZap).observe(tb, { childList: true });
  const sb = document.getElementById('sidebar');
  if (sb) new MutationObserver(ensureSidebar).observe(sb, { childList: true });
  // every render of the page: travel bands and the settings cards (before the browser paints)
  const v = document.getElementById('view');
  if (v) new MutationObserver(() => { try { decorate(); injectSettings(); } catch (e) { console.error(e); } }).observe(v, { childList: true });
  ensureZap();
  ensureSidebar();
  ensureJvFab();
  initVoice();
  try { decorate(); injectSettings(); } catch (e) { console.error(e); }
  if (TTS && typeof TTS.addEventListener === 'function') TTS.addEventListener('voiceschanged', () => { if (document.getElementById('set-jarvis')) refreshCards(); });

  document.addEventListener('click', e => {
    const z = e.target.closest('.plus-zap');
    if (z) { toggleMenu(z); return; }
    const item = e.target.closest('[data-pm]');
    if (item) { runAction(item.dataset.pm); return; }
    const m = document.getElementById('plus-menu');
    if (m && !e.target.closest('#plus-menu')) m.remove();
    onSettingsClick(e);
  });
  document.addEventListener('change', onSettingsChange);
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target && e.target.id === 'kp-home-q') { e.preventDefault(); findHome(); return; }
    const m = document.getElementById('plus-menu');
    if (e.key === 'Escape' && m) { m.remove(); return; }
    if (e.key === 'Escape' && jvOpen()) { jvClose(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if ([...document.querySelectorAll('dialog[open]')].some(x => x.id !== 'display')) return;
    if (t && t.closest && t.closest('.leaflet-container')) return;
    if (e.key === 'J') { e.preventDefault(); if (jvOpen()) jvListen(); else openJarvis(); return; }
    const a = { b: 'briefing', e: 'shutdown', p: 'exams', h: 'activity', v: 'voice' }[e.key.toLowerCase()];
    if (!a || e.shiftKey) return;
    e.preventDefault();
    runAction(a);
  });

  // once a day: the briefing when the app first opens (not on the very first launch), the shutdown reminder in the evening
  const hadData = store.items().length > 0;
  setTimeout(() => { if (hadData) maybeBriefing(); eveningCheck(); }, 1200);
  setTimeout(announce, 2600);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => { maybeBriefing(); eveningCheck(); }, 600); });
  setInterval(() => { if (!document.hidden) eveningCheck(); }, 60000);
  // weather only when a morning brief is likely (Jarvis also fetches it when you open it)
  if (P.jvWeather && P.jvBrief && nowMin() >= 240 && nowMin() < 720 && P.jvLast !== today()) setTimeout(() => loadWeather().catch(() => {}), 4000);
}

if (hasDoc) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
}
