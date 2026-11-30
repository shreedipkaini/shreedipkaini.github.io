// Unit tests for 1.3: off weeks of every-2-weeks events, the calendar-app export, the TUM schedule update.
// Run: node tests/v13.mjs
import * as D from '../js/dates.js';
import { occurrenceDates, ghostDates, nextOccurrence } from '../js/recur.js';
import { vtimezone, buildCalendarFeed, parseIcs } from '../js/ics.js';
import { store } from '../js/store.js';
import { installPack, packChanges, updatePack, PACK_ID, QH_GROUPS, QM2_GROUPS } from '../js/starter.js';

let pass = 0, fail = 0;
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${name}\n   got:  ${g}\n   want: ${w}`); }
}
const ok = (name, c) => eq(name, !!c, true);

// ---------------- off weeks
const qm2 = { id: 'q', date: '2026-10-13', endDate: '2026-10-13', start: '14:00', end: '16:00', repeat: { freq: 'weekly', interval: 2, byDay: [2], until: '2027-02-02' }, exdates: ['2026-12-29', '2027-01-05'] };
eq('real dates', occurrenceDates(qm2, '2026-11-20', '2027-02-10'), ['2026-11-24', '2026-12-08', '2026-12-22', '2027-01-19', '2027-02-02']);
eq('off weeks (break skipped)', ghostDates(qm2, '2026-11-20', '2027-02-10'), ['2026-12-01', '2026-12-15', '2027-01-12', '2027-01-26']);
eq('no off weeks after the series ends', ghostDates(qm2, '2027-02-03', '2027-03-31'), []);
eq('no off weeks before it starts', ghostDates(qm2, '2026-09-01', '2026-10-12'), []);
eq('weekly series has none', ghostDates({ ...qm2, repeat: { ...qm2.repeat, interval: 1 } }, '2026-11-01', '2026-12-31'), []);
eq('next after an off week', nextOccurrence(qm2, '2026-11-30'), '2026-12-08');
eq('next across the break', nextOccurrence(qm2, '2026-12-23'), '2027-01-19');
eq('next after the end', nextOccurrence(qm2, '2027-02-03'), null);
const tri = { id: 't', date: '2026-11-02', endDate: '2026-11-02', repeat: { freq: 'weekly', interval: 3, byDay: [1, 3], count: 4 }, exdates: [] };
eq('every 3 weeks, 4 times: real', occurrenceDates(tri, '2026-11-01', '2027-03-01'), ['2026-11-02', '2026-11-04', '2026-11-23', '2026-11-25']);
eq('every 3 weeks, 4 times: off weeks stop at the end', ghostDates(tri, '2026-11-01', '2027-03-01'), ['2026-11-09', '2026-11-11', '2026-11-16', '2026-11-18']);

// ---------------- time zones
const vtz = vtimezone('Europe/Berlin', 2026, 2027).join('\n');
ok('Berlin: summer time starts 29 Mar 2026 02:00', vtz.includes('DTSTART:20260329T020000\nTZOFFSETFROM:+0100\nTZOFFSETTO:+0200'));
ok('Berlin: winter time 25 Oct 2026 03:00', vtz.includes('DTSTART:20261025T030000\nTZOFFSETFROM:+0200\nTZOFFSETTO:+0100'));
ok('Berlin: 2027 changes too', vtz.includes('DTSTART:20271031T030000'));
ok('Kathmandu: one fixed offset', vtimezone('Asia/Kathmandu', 2026, 2026).join('\n').includes('TZOFFSETFROM:+0545\nTZOFFSETTO:+0545'));

// ---------------- calendar app export
const ev = { ...qm2, id: 'ev-q', type: 'event', title: 'QM2 tutorial, group 1', location: '2.103; Besprechung', description: 'Bring sheet 5\nand questions', calendarId: 'c', updatedAt: Date.UTC(2026, 10, 30, 9) };
const exam = { id: 'ev-x', type: 'event', title: 'QM2 exam', date: '2027-02-10', endDate: '2027-02-10', start: '09:00', end: '11:00', exam: { course: 'QM2' }, calendarId: 'c', updatedAt: 1 };
const task = { id: 'tk', type: 'task', title: 'QM2: Angular momentum', date: '2027-01-20', start: '12:15', plusMin: 90, calendarId: 'c', updatedAt: 2 };
const feed = buildCalendarFeed({ events: [ev, exam], tasks: [task], calName: () => 'Quantum Mechanics 2', tz: 'Europe/Berlin', alarm: 10 });
const flat = feed.replace(/\r\n /g, '');
ok('CRLF line ends', feed.includes('\r\n') && !/[^\r]\n/.test(feed));
ok('lines at most 75 bytes', feed.split('\r\n').every(l => Buffer.byteLength(l) <= 75));
ok('zone block', flat.includes('BEGIN:VTIMEZONE\r\nTZID:Europe/Berlin'));
ok('start with zone', flat.includes('DTSTART;TZID=Europe/Berlin:20261013T140000'));
ok('every 2 weeks, UNTIL in UTC', flat.includes('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;UNTIL=20270202T225900Z'));
ok('skipped dates with zone', flat.includes('EXDATE;TZID=Europe/Berlin:20261229T140000,20270105T140000'));
ok('text escaped', flat.includes('SUMMARY:QM2 tutorial\\, group 1') && flat.includes('LOCATION:2.103\\; Besprechung') && flat.includes('DESCRIPTION:Bring sheet 5\\nand questions'));
ok('alert 10 min', flat.includes('TRIGGER:-PT10M'));
ok('exam gets a day-before alert', flat.includes('TRIGGER:-P1D'));
ok('stable DTSTAMP from the last edit', flat.includes('DTSTAMP:20261130T090000Z'));
ok('timed task as a free 90-min event', flat.includes('DTSTART;TZID=Europe/Berlin:20270120T121500') && flat.includes('DTEND;TZID=Europe/Berlin:20270120T134500') && flat.includes('TRANSP:TRANSPARENT'));
eq('same data, same file', buildCalendarFeed({ events: [ev, exam], tasks: [task], calName: () => 'Quantum Mechanics 2', tz: 'Europe/Berlin', alarm: 10 }), feed);
const back = parseIcs(feed);
eq('reads back: times as written', [back.events[0].date, back.events[0].start, back.events[0].repeat.interval, back.events[0].exdates], ['2026-10-13', '14:00', 2, ['2026-12-29', '2027-01-05']]);
const floating = buildCalendarFeed({ events: [ev], tz: '', alarm: 0 });
ok('no zone: floating times, no alert', floating.includes('DTSTART:20261013T140000') && !floating.includes('VALARM') && !floating.includes('VTIMEZONE'));
ok('bad zone falls back to floating', buildCalendarFeed({ events: [ev], tz: 'Mars/Olympus' }).includes('DTSTART:20261013T140000'));

// ---------------- TUM schedule: fresh install
ok('QH default is group 08', QH_GROUPS[0].id === '08');
ok('no listed start at half past (except group 11 ends at 17:30)', ![...QH_GROUPS, ...QM2_GROUPS].some(g => /:30$/.test(g.start)));
store.wipeItems();
installPack();
const fresh = store.items();
eq('fresh: QM2 tutorial every 2 weeks', fresh.find(i => /^QM2 tutorial/.test(i.title)).repeat.interval, 2);
eq('fresh: three Many-Body Physics tutorials', fresh.filter(i => /Many-Body Physics (open|online) tutorial/.test(i.title)).length, 3);
eq('fresh: nothing to update', packChanges(), null);
const n1 = store.items().length;
installPack();
eq('adding again does not double the tutorials', store.items().filter(i => /Many-Body Physics (open|online) tutorial/.test(i.title)).length, 3);
eq('adding again resets instead of doubling', store.items().length, n1);

// ---------------- TUM schedule: update an older one
store.wipeItems();
const old = installPack({ qm2: '1', qh: '09' });
for (const it of store.items()) store.upsert({ ...it, packRev: undefined, start: it.title === 'Many-Body Physics lecture' && it.date === '2026-10-14' ? '08:30' : it.start, repeat: it.repeat && /^QM2 tutorial/.test(it.title) ? { ...it.repeat, interval: 1 } : it.repeat });
for (const it of store.items()) if (/Many-Body Physics (open|online) tutorial/.test(it.title)) store.remove(it.id);
store.upsert({ type: 'task', title: 'Find the Many-Body Physics tutorial time (Moodle / TUMonline)', date: '2026-11-01', done: false, pack: PACK_ID, calendarId: store.items()[0].calendarId });
store.upsert({ type: 'event', title: 'Language exchange', date: '2026-11-04', endDate: '2026-11-04', start: '18:30', end: '20:00', calendarId: 'cal-personal' });
const res = updatePack();
ok('update ran', res && res.notes.length === 4);
const up = store.items();
ok('group 09 gone (with its room changes)', !up.some(i => /Gruppe 09/.test(i.title)));
ok('group 08 there', up.some(i => i.title === 'Quantum Hardware tutorial (Gruppe 08)'));
eq('QM2 every 2 weeks, still from 13 Oct', [up.find(i => /^QM2 tutorial/.test(i.title)).repeat.interval, up.find(i => /^QM2 tutorial/.test(i.title)).date], [2, '2026-10-13']);
eq('8:30 became 8:00', up.find(i => i.title === 'Many-Body Physics lecture' && i.date === '2026-10-14').start, '08:00');
ok('tutorial task done', up.find(i => /^Find the Many-Body/.test(i.title)).done);
eq('own events untouched', up.find(i => i.title === 'Language exchange').start, '18:30');
eq('runs once', updatePack(), null);
res.undo();
ok('undo restores group 09 and the weekly QM2 tutorial', store.items().some(i => /Gruppe 09/.test(i.title)) && store.items().find(i => /^QM2 tutorial/.test(i.title)).repeat.interval === 1);
eq('after undo it stays as it was', updatePack(), null);
// a QM2 tutorial whose start week is off: moved one week so 24 Nov is a tutorial week
store.wipeItems();
installPack({ qm2: '1', qh: '' });
const q = store.items().find(i => /^QM2 tutorial/.test(i.title));
store.upsert({ ...q, date: '2026-10-20', endDate: '2026-10-20', packRev: undefined, repeat: { ...q.repeat, interval: 1 } });
updatePack();
const q2 = store.items().find(i => /^QM2 tutorial/.test(i.title));
ok('aligned so 24 Nov is a tutorial week', occurrenceDates(q2, '2026-11-20', '2026-12-10').join() === '2026-11-24,2026-12-08');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
