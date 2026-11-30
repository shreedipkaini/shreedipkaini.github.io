// Unit tests for the pure modules. Run: node tests/unit.mjs
import * as D from '../js/dates.js';
import { occurrenceDates, expand, describeRule } from '../js/recur.js';
import { parseQuick, parseRange, parseTime } from '../js/quickadd.js';
import { parseIcs, buildIcs, parseIcsDate } from '../js/ics.js';
import { mergeDocs, purgeTombstones, canonical, emptyDoc } from '../js/merge.js';
import { renderMarkdown, toggleChecklistLine, plainPreview } from '../js/markdown.js';
import { editOccurrence, deleteOccurrence } from '../js/series.js';
import { syncOnce, b64encode, b64decode, makeSetupCode, readSetupCode } from '../js/sync.js';

let pass = 0, fail = 0;
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${name}\n   got:  ${g}\n   want: ${w}`); }
}
function ok(name, cond) { eq(name, !!cond, true); }

// ---------------- dates
eq('weekday thu', D.weekday('2026-10-29'), 4);
eq('addDays month end', D.addDays('2026-10-29', 3), '2026-11-01');
eq('addMonths clamps', D.addMonths('2026-01-31', 1), '2026-02-28');
eq('addMonths year wrap', D.addMonths('2026-12-15', 2), '2027-02-15');
eq('isoWeek', D.isoWeek('2026-10-29'), 44);
eq('isoWeek new year', D.isoWeek('2027-01-01'), 53);
eq('monthGrid start', D.monthGrid('2026-10-15', 1)[0], '2026-09-28');
eq('monthGrid sunday start', D.monthGrid('2026-10-15', 0)[0], '2026-09-27');
eq('startOfWeek', D.startOfWeek('2026-11-01', 1), '2026-10-26');
eq('fmtTime 12h', D.fmtTime('14:05', true), '2:05pm');
eq('fmtTime 12h midnight', D.fmtTime('00:00', true), '12am');
eq('isValidYmd bad', D.isValidYmd('2026-02-30'), false);
eq('diffDays across DST', D.diffDays('2026-10-24', '2026-10-26'), 2);

// ---------------- recurrence
const sem = { date: '2026-10-16', repeat: { freq: 'weekly', interval: 1, byDay: [5], until: '2027-02-05' }, exdates: ['2026-12-25', '2027-01-01'] };
const semDates = occurrenceDates(sem, '2026-10-01', '2027-03-01');
eq('semester count', semDates.length, 15);
eq('semester first/last', [semDates[0], semDates[14]], ['2026-10-16', '2027-02-05']);
eq('semester skips xmas', semDates.includes('2026-12-25'), false);
eq('mon+wed from wed', occurrenceDates({ date: '2026-10-28', repeat: { freq: 'weekly', byDay: [1, 3] } }, '2026-10-01', '2026-11-05'), ['2026-10-28', '2026-11-02', '2026-11-04']);
eq('daily count with exdate', occurrenceDates({ date: '2026-10-29', repeat: { freq: 'daily', count: 5 }, exdates: ['2026-10-30'] }, '2026-10-01', '2026-12-01'), ['2026-10-29', '2026-10-31', '2026-11-01', '2026-11-02']);
eq('monthly 31st skips', occurrenceDates({ date: '2026-01-31', repeat: { freq: 'monthly' } }, '2026-01-01', '2026-06-30'), ['2026-01-31', '2026-03-31', '2026-05-31']);
eq('yearly feb 29', occurrenceDates({ date: '2028-02-29', repeat: { freq: 'yearly' } }, '2028-01-01', '2033-01-01'), ['2028-02-29', '2032-02-29']);
eq('biweekly', occurrenceDates({ date: '2026-10-29', repeat: { freq: 'weekly', interval: 2 } }, '2026-10-29', '2026-12-01'), ['2026-10-29', '2026-11-12', '2026-11-26']);
{
  const it = { date: '2020-01-01', repeat: { freq: 'daily', interval: 3 } };
  const fast = occurrenceDates(it, '2026-10-01', '2026-10-20');
  const naive = []; for (let d = '2020-01-01'; d <= '2026-10-20'; d = D.addDays(d, 3)) if (d >= '2026-10-01') naive.push(d);
  eq('daily jump matches naive', fast, naive);
  const wk = { date: '2019-03-06', repeat: { freq: 'weekly', interval: 3, byDay: [3, 6] } };
  const f2 = occurrenceDates(wk, '2026-10-01', '2026-11-30');
  const all = occurrenceDates({ ...wk, repeat: { ...wk.repeat, count: 100000 } }, '2019-01-01', '2026-11-30').filter(d => d >= '2026-10-01');
  eq('weekly jump matches counted walk', f2, all);
}
eq('multi-day span overlaps', occurrenceDates({ date: '2026-10-30', endDate: '2026-11-01', repeat: { freq: 'weekly' } }, '2026-11-01', '2026-11-01'), ['2026-10-30']);
eq('single date', occurrenceDates({ date: '2026-10-30' }, '2026-10-01', '2026-10-31'), ['2026-10-30']);
eq('expand keys', expand([{ id: 'a', date: '2026-10-30' }], '2026-10-01', '2026-10-31').map(o => o.key), ['a@2026-10-30']);
eq('describe', describeRule({ freq: 'weekly', interval: 1, byDay: [2, 4], until: '2027-02-05' }, '2026-10-13'), 'Weekly on Tue, Thu until 5 Feb 2027');
eq('describe weekdays', describeRule({ freq: 'weekly', byDay: [1, 2, 3, 4, 5] }, '2026-10-13'), 'Weekly on weekdays');

// ---------------- quick add (today is Thu 29 Oct 2026)
const T = '2026-10-29';
const q = (s, o = {}) => parseQuick(s, { today: T, ...o });
const pick = (r, keys) => Object.fromEntries(keys.map(k => [k, r[k]]));
eq('qa tutorial', pick(q('QM2 tutorial fri 12-14 weekly until 5 feb @C.3201'), ['type', 'title', 'date', 'start', 'end', 'location', 'repeat']),
  { type: 'event', title: 'QM2 tutorial', date: '2026-10-30', start: '12:00', end: '14:00', location: 'C.3201', repeat: { freq: 'weekly', interval: 1, byDay: [5], until: '2027-02-05' } });
eq('qa todo', pick(q('todo submit sheet friday !!'), ['type', 'title', 'date', 'priority']), { type: 'task', title: 'submit sheet', date: '2026-10-30', priority: 2 });
eq('qa lunch', pick(q('Lunch with Ana tomorrow 12:30 @Mensa // bring notes'), ['type', 'title', 'date', 'start', 'end', 'location', 'description']),
  { type: 'event', title: 'Lunch with Ana', date: '2026-10-30', start: '12:30', end: '13:30', location: 'Mensa', description: 'bring notes' });
eq('qa gym', pick(q('Gym every mon wed 7:30-9 #personal'), ['type', 'title', 'date', 'start', 'end', 'tag', 'repeat']),
  { type: 'event', title: 'Gym', date: '2026-11-02', start: '07:30', end: '09:00', tag: 'personal', repeat: { freq: 'weekly', interval: 1, byDay: [1, 3] } });
eq('qa note', pick(q('note: idea for thesis'), ['type', 'title']), { type: 'note', title: 'idea for thesis' });
eq('qa next tue', pick(q('Dentist next tue at 3pm'), ['title', 'date', 'start', 'end']), { title: 'Dentist', date: '2026-11-03', start: '15:00', end: '16:00' });
eq('qa next sat skips this week', q('Hike next sat 9am').date, '2026-11-07');
eq('qa at 5', pick(q('Call mom at 5'), ['title', 'date', 'start']), { title: 'Call mom', date: T, start: '17:00' });
eq('qa dotted date', pick(q('Exam 3.2.2027 9:00-11:00'), ['title', 'date', 'start', 'end']), { title: 'Exam', date: '2027-02-03', start: '09:00', end: '11:00' });
eq('qa past midnight', pick(q('Party sat 22-1'), ['date', 'endDate', 'start', 'end']), { date: '2026-10-31', endDate: '2026-11-01', start: '22:00', end: '01:00' });
eq('qa plain task', pick(q('Buy milk'), ['type', 'title', 'date']), { type: 'task', title: 'Buy milk', date: null });
eq('qa all day', pick(q('Trip to Berlin 3 nov all day'), ['type', 'title', 'date', 'allDay']), { type: 'event', title: 'Trip to Berlin', date: '2026-11-03', allDay: true });
eq('qa standup', pick(q('Standup every weekday 9:15 for 15m'), ['date', 'start', 'end', 'repeat']), { date: '2026-10-29', start: '09:15', end: '09:30', repeat: { freq: 'weekly', interval: 1, byDay: [1, 2, 3, 4, 5] } });
eq('qa in 2 weeks', pick(q('Meeting 14:00 - 15:30 in 2 weeks'), ['title', 'date', 'start', 'end']), { title: 'Meeting', date: '2026-11-12', start: '14:00', end: '15:30' });
eq('qa from to', pick(q('Seminar from 2 to 4pm on friday'), ['title', 'date', 'start', 'end']), { title: 'Seminar', date: '2026-10-30', start: '14:00', end: '16:00' });
eq('qa location words', pick(q('Lecture @Physik HS 2 tue 16-18'), ['title', 'location', 'date', 'start', 'end']), { title: 'Lecture', location: 'Physik HS 2', date: '2026-11-03', start: '16:00', end: '18:00' });
eq('qa yearly', pick(q('Birthday Ana 12 dec yearly'), ['type', 'date', 'allDay', 'repeat']), { type: 'event', date: '2026-12-12', allDay: true, repeat: { freq: 'yearly', interval: 1, byDay: [] } });
eq('qa checkbox prefix', pick(q('[] read paper'), ['type', 'title']), { type: 'task', title: 'read paper' });
eq('qa ampm range', pick(q('Sprint review 9am-11am tomorrow'), ['start', 'end', 'date']), { start: '09:00', end: '11:00', date: '2026-10-30' });
eq('qa 11-1pm', pick(q('11-1pm brunch sun'), ['title', 'start', 'end', 'date']), { title: 'brunch', start: '11:00', end: '13:00', date: '2026-11-01' });
eq('qa duration', pick(q('Workshop 2026-11-14 10:00 for 2h'), ['date', 'start', 'end']), { date: '2026-11-14', start: '10:00', end: '12:00' });
eq('qa dinner at place', pick(q("Dinner at Luigi's 19:30"), ['title', 'start']), { title: "Dinner at Luigi's", start: '19:30' });
eq('qa base date', q('Lunch 12:30', { baseDate: '2026-11-05' }).date, '2026-11-05');
eq('qa tasks page default', pick(q('Read chapter 3 tomorrow', { defaultType: 'task' }), ['type', 'title', 'date']), { type: 'task', title: 'Read chapter 3', date: '2026-10-30' });
eq('qa next year', q('New year party 1 jan 20:00').date, '2027-01-01');
eq('qa count', q('Course every tue 10:00 10 times').repeat, { freq: 'weekly', interval: 1, byDay: [2], count: 10 });
eq('qa repeating task', pick(q('todo water plants every sat'), ['type', 'date', 'repeat']), { type: 'task', date: '2026-10-31', repeat: { freq: 'weekly', interval: 1, byDay: [6] } });
eq('qa tonight', pick(q('Movie tonight'), ['type', 'date', 'start']), { type: 'event', date: T, start: '19:00' });
eq('range 2-4 afternoon after at/from', parseRange('2', '4', true), { s: 840, e: 960 });
eq('range 3-4 alone is not a time', parseRange('3', '4'), null);
eq('qa chapter range stays', pick(q('Read chapter 3-4'), ['type', 'title', 'start']), { type: 'task', title: 'Read chapter 3-4', start: null });
eq('qa sun cream', pick(q('Sun cream'), ['title', 'date']), { title: 'Sun cream', date: null });
eq('qa at 2 to 4', pick(q('Seminar at 2 to 4'), ['title', 'start', 'end']), { title: 'Seminar', start: '14:00', end: '16:00' });
eq('range 9-11', parseRange('9', '11'), { s: 540, e: 660 });
eq('time noon', parseTime('noon').m, 720);

// ---------------- ics
const sample = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:TUM', 'X-WR-TIMEZONE:Europe/Berlin',
  'BEGIN:VEVENT', 'UID:a1', 'DTSTART;TZID=Europe/Berlin:20261016T100000', 'DTEND;TZID=Europe/Berlin:20261016T120000',
  'SUMMARY:Quantum Mechanics 2\\, lecture', 'LOCATION:2502\\, Physik Hörsaal 2 (5101.EG.502)',
  'RRULE:FREQ=WEEKLY;BYDAY=FR;UNTIL=20270205T235959Z', 'EXDATE;TZID=Europe/Berlin:20261225T100000,20270101T100000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:a1', 'RECURRENCE-ID;TZID=Europe/Berlin:20261023T100000', 'DTSTART;TZID=Europe/Berlin:20261023T140000',
  'DTEND;TZID=Europe/Berlin:20261023T160000', 'SUMMARY:QM2 (moved)', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:z1', 'DTSTART:20261113T090000Z', 'DURATION:PT1H30M', 'SUMMARY:UTC event with a very long title that should be folded across several lines because it exceeds seventy-five octets', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:d1', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261227', 'SUMMARY:Holidays', 'END:VEVENT',
  'BEGIN:VTODO', 'UID:t1', 'SUMMARY:Sheet 3', 'DUE;VALUE=DATE:20261106', 'PRIORITY:1', 'STATUS:NEEDS-ACTION', 'END:VTODO',
  'END:VCALENDAR',
].join('\r\n');
const P = parseIcs(sample);
eq('ics counts', [P.events.length, P.tasks.length, P.calendarName], [4, 1, 'TUM']);
const qm2 = P.events.find(e => e.uid === 'a1' && e.repeat);
eq('ics series', pick(qm2, ['title', 'date', 'start', 'end', 'location']), { title: 'Quantum Mechanics 2, lecture', date: '2026-10-16', start: '10:00', end: '12:00', location: '2502, Physik Hörsaal 2 (5101.EG.502)' });
eq('ics rrule', qm2.repeat, { freq: 'weekly', interval: 1, byDay: [5], until: '2027-02-05' });
eq('ics exdates incl. override', qm2.exdates, ['2026-12-25', '2027-01-01', '2026-10-23']);
eq('ics override', pick(P.events.find(e => e.title === 'QM2 (moved)'), ['date', 'start', 'end', 'repeat']), { date: '2026-10-23', start: '14:00', end: '16:00', repeat: null });
eq('ics utc to calendar zone', pick(P.events.find(e => e.uid === 'z1'), ['date', 'start', 'end']), { date: '2026-11-13', start: '10:00', end: '11:30' });
eq('ics all-day', pick(P.events.find(e => e.uid === 'd1'), ['date', 'endDate', 'allDay']), { date: '2026-12-24', endDate: '2026-12-26', allDay: true });
eq('ics todo', pick(P.tasks[0], ['title', 'date', 'priority', 'done']), { title: 'Sheet 3', date: '2026-11-06', priority: 3, done: false });
eq('ics utc summer', parseIcsDate('20261016T080000Z', {}, 'Europe/Berlin'), { date: '2026-10-16', time: '10:00' });
{
  const built = buildIcs({ events: P.events.map((e, i) => ({ ...e, id: 'e' + i })), tasks: P.tasks.map((t, i) => ({ ...t, id: 't' + i })), calName: () => 'Study' });
  ok('ics lines folded', built.split('\r\n').every(l => new TextEncoder().encode(l).length <= 75));
  const back = parseIcs(built);
  eq('ics roundtrip events', back.events.map(e => pick(e, ['title', 'date', 'endDate', 'start', 'end', 'allDay', 'repeat'])), P.events.map(e => pick(e, ['title', 'date', 'endDate', 'start', 'end', 'allDay', 'repeat'])));
  eq('ics roundtrip exdates', back.events.find(e => e.repeat).exdates, ['2026-12-25', '2027-01-01', '2026-10-23']);
  eq('ics roundtrip task', pick(back.tasks[0], ['title', 'date', 'priority']), { title: 'Sheet 3', date: '2026-11-06', priority: 3 });
}

// ---------------- merge
{
  const a = emptyDoc(), b = emptyDoc();
  a.items.x = { id: 'x', title: 'local', updatedAt: 2, rev: 'a' };
  b.items.x = { id: 'x', title: 'remote', updatedAt: 1, rev: 'z' };
  b.items.y = { id: 'y', title: 'only remote', updatedAt: 5, rev: 'q' };
  a.items.z = { id: 'z', deleted: true, updatedAt: 9, rev: 'm' };
  b.items.z = { id: 'z', title: 'old', updatedAt: 3, rev: 'n' };
  const m = mergeDocs(a, b);
  eq('merge newer wins', m.items.x.title, 'local');
  eq('merge union', m.items.y.title, 'only remote');
  eq('merge tombstone wins', m.items.z.deleted, true);
  const t1 = { id: 'k', title: 'one', updatedAt: 7, rev: 'b' }, t2 = { id: 'k', title: 'two', updatedAt: 7, rev: 'c' };
  eq('merge tie symmetric', [mergeDocs({ items: { k: t1 } }, { items: { k: t2 } }).items.k.title, mergeDocs({ items: { k: t2 } }, { items: { k: t1 } }).items.k.title], ['two', 'two']);
  const old = { items: { o: { id: 'o', deleted: true, updatedAt: 1 } } };
  eq('purge old tombstone', Object.keys(purgeTombstones(old, 1 + 100 * 864e5).items), []);
  eq('canonical order-insensitive', canonical({ items: { b: { id: 'b', v: 1 }, a: { id: 'a', v: 2 } } }), canonical({ items: { a: { id: 'a', v: 2 }, b: { id: 'b', v: 1 } } }));
}

// ---------------- markdown
ok('md escapes html', !renderMarkdown('<script>alert(1)</script>').includes('<script>'));
ok('md no js links', !renderMarkdown('[x](javascript:alert(1))').includes('href'));
ok('md link', renderMarkdown('see [TUM](https://www.tum.de)').includes('href="https://www.tum.de"'));
ok('md checklist', renderMarkdown('- [ ] a\n- [x] b').includes('data-line="1" checked'));
eq('md toggle', toggleChecklistLine('- [ ] a\n- [x] b', 0), '- [x] a\n- [x] b');
ok('md bold italics', renderMarkdown('**b** and *i*').includes('<strong>b</strong> and <em>i</em>'));
eq('md preview', plainPreview('# Title\n- [ ] item'), 'Title item');


// ---------------- series edits
{
  const S = { id: 's', type: 'event', title: 'QM2', date: '2026-10-16', endDate: '2026-10-16', start: '10:00', end: '12:00', repeat: { freq: 'weekly', interval: 1, byDay: [5], until: '2027-02-05' }, exdates: ['2026-12-25'] };
  const one = editOccurrence(S, { ...S, date: '2026-10-23', endDate: '2026-10-23', start: '14:00', end: '16:00' }, '2026-10-23', 'one');
  eq('one: series gets exdate', one.save[0].exdates, ['2026-10-23', '2026-12-25']);
  eq('one: single event', [one.save[1].id, one.save[1].date, one.save[1].start, one.save[1].repeat], [undefined, '2026-10-23', '14:00', null]);
  const fol = editOccurrence(S, { ...S, date: '2026-11-06', endDate: '2026-11-06', title: 'QM2 new room' }, '2026-11-06', 'following');
  eq('following: head until', fol.save[0].repeat.until, '2026-11-05');
  eq('following: tail', [fol.save[1].date, fol.save[1].title, fol.save[1].repeat.until, fol.save[1].exdates], ['2026-11-06', 'QM2 new room', '2027-02-05', ['2026-12-25']]);
  const all = editOccurrence(S, { ...S, date: '2026-10-22', endDate: '2026-10-22' }, '2026-10-23', 'all');
  eq('all: shifted a day earlier', [all.save[0].date, all.save[0].repeat.byDay, all.save[0].exdates], ['2026-10-15', [4], ['2026-12-24']]);
  const C = { ...S, repeat: { freq: 'weekly', byDay: [5], count: 10 } };
  const fc = editOccurrence(C, { ...C, date: '2026-10-30', endDate: '2026-10-30' }, '2026-10-30', 'following');
  eq('following keeps remaining count', fc.save[1].repeat.count, 8);
  eq('delete one', deleteOccurrence(S, '2026-10-30', 'one').save[0].exdates, ['2026-10-30', '2026-12-25']);
  eq('delete following', deleteOccurrence(S, '2026-10-30', 'following').save[0].repeat.until, '2026-10-29');
  eq('delete all', deleteOccurrence(S, '2026-10-30', 'all').remove, ['s']);
  eq('following from first = all', editOccurrence(S, { ...S, title: 'X' }, '2026-10-16', 'following').save.length, 1);
}

// ---------------- sync against a fake GitHub
{
  const gh = { content: null, sha: null, puts: 0 };
  const res = (status, body) => ({ ok: status < 300, status, statusText: String(status), json: async () => body, text: async () => JSON.stringify(body) });
  const fake = async (url, opts = {}) => {
    if (opts.method === 'PUT') {
      const b = JSON.parse(opts.body);
      if (gh.sha && b.sha !== gh.sha) return res(409, { message: 'conflict' });
      gh.content = b.content; gh.sha = 'sha' + (++gh.puts); return res(200, { content: { sha: gh.sha } });
    }
    return gh.content ? res(200, { content: gh.content, encoding: 'base64', sha: gh.sha }) : res(404, { message: 'Not Found' });
  };
  const cfg = { owner: 'me', repo: 'r', path: 'kairos-data.json', token: 't' };
  let devA = { app: 'kairos', version: 1, items: { a: { id: 'a', title: 'from A', updatedAt: 5, rev: 'x' } }, calendars: {} };
  let devB = { app: 'kairos', version: 1, items: { b: { id: 'b', title: 'from B', updatedAt: 6, rev: 'y' } }, calendars: {} };
  const r1 = await syncOnce({ getDoc: () => devA, setDoc: d => { devA = d; }, cfg, f: fake });
  const r2 = await syncOnce({ getDoc: () => devB, setDoc: d => { devB = d; }, cfg, f: fake });
  const r3 = await syncOnce({ getDoc: () => devA, setDoc: d => { devA = d; }, cfg, f: fake });
  eq('sync: first push', [r1.pushed, r1.pulled], [true, false]);
  eq('sync: B merges and pushes', [r2.pushed, r2.pulled, Object.keys(devB.items).sort()], [true, true, ['a', 'b']]);
  eq('sync: A pulls, nothing to push', [r3.pushed, r3.pulled, Object.keys(devA.items).sort()], [false, true, ['a', 'b']]);
  eq('sync: commits', gh.puts, 2);
  const stored = JSON.parse(b64decode(gh.content));
  eq('sync: stored file', Object.keys(stored.items).sort(), ['a', 'b']);
  eq('base64 utf8 roundtrip', b64decode(b64encode('Hörsaal ✓ 日本')), 'Hörsaal ✓ 日本');
  eq('setup code roundtrip', readSetupCode(makeSetupCode({ ...cfg, branch: '' })), { owner: 'me', repo: 'r', path: 'kairos-data.json', branch: '', token: 't' });
  eq('setup code rejects junk', readSetupCode('hello'), null);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
