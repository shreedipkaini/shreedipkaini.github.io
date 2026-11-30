// Starter pack: TUM WiSe 2026/27 lectures and tutorial groups for Quantum Hardware,
// Quantum Many-Body Physics and Quantum Mechanics 2 (as listed in TUMonline on 29 Oct 2026).
// Update of 30 Nov 2026: no class starts at half past (TUMonline's 8:30 means 8:00), the
// Many-Body Physics tutorials are known, the QM2 tutorial (group 1) runs every two weeks
// (24 Nov, 8 Dec, …) and the Quantum Hardware tutorial group is 08. updatePack() brings
// schedules added before that up to date.
import { store } from './store.js';
import * as D from './dates.js';

export const PACK_ID = 'tum-ws2627';
export const PACK_REV = 2;
const BREAK = ['2026-12-24', '2027-01-07']; // no classes in this range

const ROOM = {
  RMH: '2501, Rudolf-Mößbauer-Hörsaal (5101.EG.501)',
  HS2: '2502, Physik Hörsaal 2 (5101.EG.502)',
  HS3: '2503, Physik Hörsaal 3 (5101.EG.503)',
};

const LECTURES = [
  { cal: 'qmbp', title: 'Many-Body Physics lecture', date: '2026-10-13', until: '2027-02-02', start: '16:00', end: '18:00', location: ROOM.HS2 },
  { cal: 'qmbp', title: 'Many-Body Physics lecture', date: '2026-10-14', until: '2027-02-03', start: '08:00', end: '10:00', location: ROOM.HS3 },
  { cal: 'qh', title: 'Quantum Hardware lecture', date: '2026-10-14', until: '2027-02-03', start: '14:00', end: '16:00', location: ROOM.RMH, skip: ['2026-10-21', '2026-12-23'] },
  { cal: 'qh', title: 'Quantum Hardware lecture', date: '2026-10-21', start: '16:00', end: '18:00', location: '003, Hörsaal 2, "Interims II" (5416.01.003)', single: true, note: 'Moved from 14:00 this week.' },
  { cal: 'qh', title: 'Quantum Hardware lecture', date: '2026-10-16', until: '2027-02-05', start: '08:00', end: '10:00', location: ROOM.RMH },
  { cal: 'qm2', title: 'QM2 lecture', date: '2026-10-16', until: '2027-02-05', start: '10:00', end: '12:00', location: ROOM.HS2 },
];

// every: 2 means every other week, counted from `date` (group 1: 13 Oct, … 10 Nov, 24 Nov, 8 Dec, …).
export const QM2_GROUPS = [
  { id: '1', label: 'Gruppe 1 · Tue 14:00–16:00 every 2 weeks · Martina Sabova', date: '2026-10-13', until: '2027-02-02', start: '14:00', end: '16:00', every: 2, location: '2.103, Besprechung (5117.EG.103)' },
  { id: '3', label: 'Gruppe 3 · Fri 12:00–14:00 · Una Slanka', date: '2026-10-16', until: '2027-02-05', start: '12:00', end: '14:00', location: 'C.3201, Tutorraum (5140.01.201)' },
  { id: '2', label: 'Gruppe 2 · Fri 08:00–10:00 · clashes with the QH lecture', date: '2026-10-16', until: '2027-02-05', start: '08:00', end: '10:00', location: 'PH 3343, Handbibliothek Theorie (5101.01.343)' },
];

export const QH_GROUPS = [
  { id: '08', label: 'Gruppe 08 · Mon 16:00–18:00 (from 2 Nov)', date: '2026-11-02', until: '2027-02-01', start: '16:00', end: '18:00', location: '0.001, Seminarraum (5115.EG.001)' },
  { id: '09', label: 'Gruppe 09 · Fri 14:00–16:00', date: '2026-10-30', until: '2027-02-05', start: '14:00', end: '16:00', location: '0.001, Seminarraum (5115.EG.001)', moved: { dates: ['2026-10-30', '2026-12-18'], location: '01.008, Besprechungsraum (5128.01.008)' } },
  { id: '10', label: 'Gruppe 10 · Fri 14:00–16:00', date: '2026-10-30', until: '2027-02-05', start: '14:00', end: '16:00', location: 'WSI S101, Seminarraum (5112.EG.101S)' },
  { id: '11', label: 'Gruppe 11 · Fri 16:00–17:30', date: '2026-10-30', until: '2027-02-05', start: '16:00', end: '17:30', location: 'WSI S101, Seminarraum (5112.EG.101S)' },
  { id: '01', label: 'Gruppe 01 · Mon 08:00–10:00', date: '2026-10-26', until: '2027-02-01', start: '08:00', end: '10:00', location: 'C.3202, Tutorraum (5140.01.202)' },
  { id: '02', label: 'Gruppe 02 · Mon 16:00–18:00', date: '2026-10-26', until: '2027-02-01', start: '16:00', end: '18:00', location: '2.104, Besprechung (5117.EG.104)' },
  { id: '03', label: 'Gruppe 03 · Mon 16:00–18:00', date: '2026-10-26', until: '2027-02-01', start: '16:00', end: '18:00', location: '2.102, Besprechung (5117.EG.102)' },
  { id: '05', label: 'Gruppe 05 · Wed 12:00–14:00', date: '2026-10-28', until: '2027-02-03', start: '12:00', end: '14:00', location: 'C.3202, Tutorraum (5140.01.202)' },
  { id: '06', label: 'Gruppe 06 · Wed 12:00–14:00', date: '2026-10-28', until: '2027-02-03', start: '12:00', end: '14:00', location: '2.104, Besprechung (5117.EG.104)' },
  { id: '07', label: 'Gruppe 07 · Wed 12:00–14:00', date: '2026-10-28', until: '2027-02-03', start: '12:00', end: '14:00', location: '0.001, Seminarraum (5115.EG.001)' },
  { id: '04', label: 'Gruppe 04 · Wed 08:00–10:00 · clashes with the QMBP lecture', date: '2026-10-28', until: '2027-02-03', start: '08:00', end: '10:00', location: 'C.3202, Tutorraum (5140.01.202)' },
];

// Many-Body Physics tutorials (from the course page, 30 Nov 2026). Added from this week on.
const ZOOM = 'Zoom · Meeting ID 681 7751 7263 · Passcode 960483\nhttps://eu02web.zoom-x.de/j/68177517263?pwd=OAgn6hdGbzzaGt8ATzeXWTRpQltODT.1';
export const QMBP_TUTORIALS = [
  { key: 'open-fri', cal: 'qmbp', title: 'Many-Body Physics open tutorial', date: '2026-12-04', until: '2027-02-05', start: '12:00', end: '14:00', location: 'Galileo, 8120.EG.002', note: 'Open tutorial, in person.' },
  { key: 'online-wed10', cal: 'qmbp', title: 'Many-Body Physics online tutorial', date: '2026-12-02', until: '2027-02-03', start: '10:00', end: '12:00', location: 'PH 3344 (5101.01.344)', note: ZOOM },
  { key: 'online-wed16', cal: 'qmbp', title: 'Many-Body Physics online tutorial', date: '2026-12-02', until: '2027-02-03', start: '16:00', end: '18:00', location: 'PH 3344 (5101.01.344)', note: ZOOM },
];
const tutId = k => `${PACK_ID}-qmbp-tut-${k}`;
const qhId = g => `${PACK_ID}-qh-tut-${g}`;

function breakDates(date, until) {
  const out = [];
  const wd = D.weekday(date);
  for (let d = BREAK[0]; d <= BREAK[1]; d = D.addDays(d, 1)) if (D.weekday(d) === wd && d >= date && d <= until) out.push(d);
  return out;
}

function series(def, calendarId, extra = {}) {
  const ex = [...breakDates(def.date, def.until || def.date), ...(def.skip || [])];
  return {
    type: 'event', title: def.title, date: def.date, endDate: def.date, start: def.start, end: def.end, allDay: false,
    location: def.location, description: def.note || '', calendarId, pack: PACK_ID, packRev: PACK_REV, exdates: [...new Set(ex)].sort(),
    repeat: def.single ? null : { freq: 'weekly', interval: def.every || 1, byDay: [D.weekday(def.date)], until: def.until },
    ...extra,
  };
}

export function packInstalled() {
  return store.items().some(i => i.pack === PACK_ID);
}

/** Adds the calendars, lecture series and the chosen tutorial groups. Returns the number of items added. */
function packCalendars() {
  const cals = {};
  const want = { qh: ['Quantum Hardware', 'teal'], qmbp: ['Many-Body Physics', 'iris'], qm2: ['Quantum Mechanics 2', 'amber'] };
  const existing = store.calendars();
  let order = existing.length;
  for (const [k, [name, color]] of Object.entries(want)) {
    const found = existing.find(c => c.name === name);
    cals[k] = found ? found.id : store.upsertCalendar({ name, color, order: order++ }).id;
  }
  return cals;
}

function qhTutorial(g, calId) {
  const main = { ...series({ ...g, title: `Quantum Hardware tutorial (Gruppe ${g.id})`, skip: g.moved ? g.moved.dates : [] }, calId), id: qhId(g.id) };
  const out = [main];
  if (g.moved) for (const d of g.moved.dates) out.push({ ...series({ ...g, title: main.title, date: d, until: d, single: true, location: g.moved.location, note: 'Different room this week.' }, calId), id: `${qhId(g.id)}-${d}` });
  return out;
}

const tutorials = cals => QMBP_TUTORIALS.map(t => ({ ...series(t, cals[t.cal]), id: tutId(t.key) }));

/** Adds the calendars, lecture series and the chosen tutorial groups. Returns the number of items added. */
export function installPack({ qm2 = '1', qh = '08' } = {}) {
  const cals = packCalendars();
  // fixed ids: adding the courses again resets them instead of doubling them
  const items = LECTURES.map(l => ({ ...series(l, cals[l.cal]), id: `${PACK_ID}-lec-${l.cal}-${l.date}-${l.start.replace(':', '')}` }));
  items.push(...tutorials(cals));
  const g2 = QM2_GROUPS.find(g => g.id === qm2);
  if (g2) items.push({ ...series({ ...g2, title: `QM2 tutorial (Gruppe ${g2.id})` }, cals.qm2), id: `${PACK_ID}-qm2-tut-${g2.id}` });
  const g1 = QH_GROUPS.find(g => g.id === qh);
  if (g1) items.push(...qhTutorial(g1, cals.qh));
  store.upsertMany(items);
  return items.length;
}

// ---------------------------------------------------------------- bringing an older schedule up to date

const isOld = it => it.pack === PACK_ID && !(it.packRev >= PACK_REV);
const QH_TUT = /^Quantum Hardware tutorial \(Gruppe (\d+)\)/;

/** What updatePack() would change; empty when the schedule is current (or was never added). */
export function packChanges() {
  const all = store.items();
  const old = all.filter(isOld);
  if (!old.length) return null;
  const cals = { qh: null, qmbp: null, qm2: null };
  for (const c of store.calendars()) {
    if (c.name === 'Quantum Hardware') cals.qh = c.id;
    if (c.name === 'Many-Body Physics') cals.qmbp = c.id;
    if (c.name === 'Quantum Mechanics 2') cals.qm2 = c.id;
  }
  const save = [], remove = [], notes = [];
  const note = n => { if (!notes.includes(n)) notes.push(n); };
  const touched = new Set();
  const put = it => { touched.add(it.id); save.push({ ...it, packRev: PACK_REV }); };
  // Quantum Hardware tutorial: group 08
  const qhOld = old.filter(it => it.type === 'event' && QH_TUT.test(it.title || '') && QH_TUT.exec(it.title)[1] !== '08');
  for (const it of qhOld) { remove.push(it.id); touched.add(it.id); }
  const has08 = all.some(it => it.type === 'event' && QH_TUT.test(it.title || '') && QH_TUT.exec(it.title)[1] === '08');
  const qhCal = cals.qh || (qhOld[0] && qhOld[0].calendarId);
  if (!has08 && qhCal) { save.push(...qhTutorial(QH_GROUPS.find(g => g.id === '08'), qhCal)); note('Quantum Hardware tutorial is now group 8 (Mon 16:00)'); }
  // QM2 tutorial group 1 (Tuesday): every two weeks, on the weeks of 24 Nov, 8 Dec, …
  for (const it of old) {
    if (it.type !== 'event' || !/^QM2 tutorial/.test(it.title || '') || !it.repeat || it.repeat.freq !== 'weekly' || D.weekday(it.date) !== 2) continue;
    if ((it.repeat.interval || 1) === 2) continue;
    let date = it.date;
    if ((D.diffDays(date, '2026-11-24') / 7) % 2 !== 0) date = D.addDays(date, 7);
    put({ ...it, date, endDate: date, repeat: { ...it.repeat, interval: 2 } });
    note('the QM2 tutorial is every 2 weeks');
  }
  // no class starts at half past: 8:30 means 8:00
  const half = old.filter(it => it.type === 'event' && !touched.has(it.id) && /^\d\d:30$/.test(it.start || ''));
  for (const it of half) put({ ...it, start: `${it.start.slice(0, 2)}:00` });
  if (half.length === 1) note(`the ${D.DAY3[D.weekday(half[0].date)]} ${half[0].start} ${/lecture/.test(half[0].title) ? 'lecture' : 'class'} starts at ${half[0].start.slice(0, 2)}:00`);
  else if (half.length) note('classes listed at half past start on the hour');
  // Many-Body Physics tutorials
  const qmbpCal = cals.qmbp || (old.find(it => /^Many-Body Physics/.test(it.title || '')) || {}).calendarId;
  if (qmbpCal) {
    const fresh = tutorials({ qmbp: qmbpCal }).filter(t => !store.get(t.id));
    if (fresh.length) { save.push(...fresh); note('the Many-Body Physics tutorials are in'); }
  }
  // the reminder to look the tutorial up is done now
  for (const it of old) if (it.type === 'task' && /^Find the Many-Body Physics tutorial/.test(it.title || '') && !it.done) put({ ...it, done: true, doneAt: Date.now() });
  // everything else from the old pack: mark as current so this runs once
  for (const it of old) if (!touched.has(it.id)) save.push({ ...it, packRev: PACK_REV });
  return { save, remove, notes };
}

/**
 * Updates a schedule added before 30 Nov 2026 (runs at start-up and after a sync; does nothing once done).
 * Returns { notes, undo } when something changed, else null.
 */
export function updatePack() {
  const ch = packChanges();
  if (!ch) return null;
  const before = [...ch.save.map(it => store.get(it.id)).filter(Boolean), ...ch.remove.map(id => store.get(id)).filter(Boolean)].map(it => ({ ...it }));
  const added = ch.save.filter(it => it.id && !store.get(it.id)).map(it => it.id);
  for (const id of ch.remove) store.remove(id);
  store.upsertMany(ch.save);
  return {
    notes: ch.notes,
    undo() {
      for (const id of added) store.remove(id);
      store.upsertMany(before.map(it => ({ ...it, packRev: PACK_REV })));
    },
  };
}
