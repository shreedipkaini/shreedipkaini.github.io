// iCalendar (.ics) import and export.
// Times are "floating": an event at 10:00 stays at 10:00 wherever you open the app.
// On import, TZID times are kept as written; UTC times (ending in Z) are converted to the
// calendar's X-WR-TIMEZONE when present, otherwise to this device's time zone.
import { ymd, addDays, fromMin, toMin, isValidYmd } from './dates.js';

const BYDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const DAYCODE = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function unfold(text) {
  return String(text).replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '');
}

function unescapeText(v) {
  return v.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

function parseLine(line) {
  let inQ = false, colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQ = !inQ;
    else if (c === ':' && !inQ) { colon = i; break; }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts = head.split(';');
  const name = parts.shift().toUpperCase();
  const params = {};
  for (const p of parts) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name, params, value };
}

function partsInZone(ms, timeZone) {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` };
  } catch {
    const d = new Date(ms);
    return { date: ymd(d.getFullYear(), d.getMonth() + 1, d.getDate()), time: fromMin(d.getHours() * 60 + d.getMinutes()) };
  }
}

/** Parses DATE or DATE-TIME values into { date, time|null }. */
export function parseIcsDate(value, params = {}, zone) {
  const v = String(value).trim();
  let m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m || params.VALUE === 'DATE') {
    m = m || v.match(/^(\d{4})(\d{2})(\d{2})/);
    return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: null } : null;
  }
  m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!m) return null;
  if (m[7]) {
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    return partsInZone(ms, zone || undefined);
  }
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
}

function parseDuration(v) {
  const m = String(v).match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const mins = (+(m[2] || 0)) * 7 * 1440 + (+(m[3] || 0)) * 1440 + (+(m[4] || 0)) * 60 + (+(m[5] || 0));
  return m[1] === '-' ? -mins : mins;
}

function parseRrule(v) {
  const o = {};
  for (const kv of String(v).split(';')) { const [k, val] = kv.split('='); if (k) o[k.toUpperCase()] = val || ''; }
  const freq = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' }[o.FREQ];
  if (!freq) return { rule: null, simplified: true };
  const rule = { freq, interval: Math.max(1, parseInt(o.INTERVAL || '1', 10) || 1), byDay: [] };
  let simplified = false;
  if (o.BYDAY) {
    const codes = o.BYDAY.split(',');
    if (freq === 'weekly' && codes.every(c => c in BYDAY)) rule.byDay = codes.map(c => BYDAY[c]);
    else simplified = true;
  }
  if (o.UNTIL) { const u = o.UNTIL.match(/^(\d{4})(\d{2})(\d{2})/); if (u) rule.until = `${u[1]}-${u[2]}-${u[3]}`; }
  if (o.COUNT) rule.count = parseInt(o.COUNT, 10) || null;
  for (const k of ['BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'BYYEARDAY', 'BYWEEKNO', 'BYHOUR', 'BYMINUTE']) if (o[k]) simplified = true;
  return { rule, simplified };
}

/**
 * @returns {{ events: object[], tasks: object[], calendarName: string|null, skipped: number }}
 */
export function parseIcs(text) {
  const lines = unfold(text).split('\n');
  const stack = [];
  const comps = [];
  let calName = null, calZone = null, cur = null;
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const ln = parseLine(raw);
    if (!ln) continue;
    if (ln.name === 'BEGIN') {
      stack.push(ln.value.toUpperCase());
      if (ln.value.toUpperCase() === 'VEVENT' || ln.value.toUpperCase() === 'VTODO') cur = { kind: ln.value.toUpperCase(), props: [] };
      continue;
    }
    if (ln.name === 'END') {
      const top = stack.pop();
      if ((top === 'VEVENT' || top === 'VTODO') && cur) { comps.push(cur); cur = null; }
      continue;
    }
    const where = stack[stack.length - 1];
    if (where === 'VCALENDAR') {
      if (ln.name === 'X-WR-CALNAME') calName = unescapeText(ln.value);
      if (ln.name === 'X-WR-TIMEZONE') calZone = ln.value.trim();
    } else if (cur && (where === 'VEVENT' || where === 'VTODO')) {
      cur.props.push(ln);
    }
  }

  const events = [], tasks = [];
  let skipped = 0;
  const masters = new Map();
  const overrides = [];
  for (const c of comps) {
    const get = n => c.props.find(p => p.name === n);
    const all = n => c.props.filter(p => p.name === n);
    const text = n => { const p = get(n); return p ? unescapeText(p.value).trim() : ''; };
    const uid = text('UID');
    if (c.kind === 'VEVENT') {
      const ds = get('DTSTART') && parseIcsDate(get('DTSTART').value, get('DTSTART').params, calZone);
      if (!ds || !isValidYmd(ds.date)) { skipped++; continue; }
      if (text('STATUS').toUpperCase() === 'CANCELLED') { skipped++; continue; }
      let de = get('DTEND') && parseIcsDate(get('DTEND').value, get('DTEND').params, calZone);
      const allDay = !ds.time;
      let endDate = ds.date, start = ds.time, end = null;
      if (allDay) {
        if (de && de.date > ds.date) endDate = addDays(de.date, -1);
        else if (get('DURATION')) { const d = parseDuration(get('DURATION').value); if (d && d >= 1440) endDate = addDays(ds.date, Math.round(d / 1440) - 1); }
      } else {
        if (!de && get('DURATION')) {
          const d = parseDuration(get('DURATION').value) || 0;
          const total = toMin(ds.time) + Math.max(0, d);
          de = { date: addDays(ds.date, Math.floor(total / 1440)), time: fromMin(total % 1440) };
        }
        if (de && de.time) { endDate = de.date; end = de.time; }
        else end = ds.time;
        if (endDate < ds.date) { endDate = ds.date; end = ds.time; }
      }
      let description = text('DESCRIPTION');
      let repeat = null;
      if (get('RRULE')) {
        const { rule, simplified } = parseRrule(get('RRULE').value);
        repeat = rule;
        if (simplified) description = (description ? description + '\n\n' : '') + '(The repeat rule was simplified on import.)';
      }
      const exdates = [];
      for (const ex of all('EXDATE')) {
        for (const v of ex.value.split(',')) { const d = parseIcsDate(v, ex.params, calZone); if (d) exdates.push(d.date); }
      }
      const ev = {
        type: 'event', title: text('SUMMARY') || '(No title)', date: ds.date, endDate, allDay,
        start: allDay ? null : start, end: allDay ? null : end,
        location: text('LOCATION'), description, repeat, exdates, uid: uid || null,
      };
      const rid = get('RECURRENCE-ID');
      if (rid) {
        const r = parseIcsDate(rid.value, rid.params, calZone);
        overrides.push({ uid, date: r && r.date, ev: { ...ev, repeat: null, exdates: [] } });
      } else {
        events.push(ev);
        if (uid && repeat) masters.set(uid, ev);
      }
    } else {
      const due = get('DUE') && parseIcsDate(get('DUE').value, get('DUE').params, calZone);
      const status = text('STATUS').toUpperCase();
      const pr = parseInt(text('PRIORITY') || '0', 10) || 0;
      const rr = get('RRULE') && due ? parseRrule(get('RRULE').value).rule : null;
      tasks.push({
        type: 'task', title: text('SUMMARY') || '(No title)', date: due ? due.date : null, start: due ? due.time : null, repeat: rr, doneDates: [],
        done: status === 'COMPLETED' || !!get('COMPLETED'), priority: pr === 0 ? 0 : pr <= 4 ? 3 : pr === 5 ? 2 : 1,
        notes: text('DESCRIPTION'), checklist: [], uid: uid || null,
      });
    }
  }
  for (const o of overrides) {
    const m = masters.get(o.uid);
    if (m && o.date && !m.exdates.includes(o.date)) m.exdates.push(o.date);
    events.push(o.ev);
  }
  return { events, tasks, calendarName: calName, skipped };
}

// ---------------------------------------------------------------- export

function esc(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function fold(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = '', bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const dstr = d => d.replace(/-/g, '');
const dtstr = (d, t) => `${dstr(d)}T${t.replace(':', '')}00`;

function stamp(ms = Date.now()) {
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

function rrule(r, allDay) {
  const parts = [`FREQ=${r.freq.toUpperCase()}`];
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (r.freq === 'weekly' && r.byDay && r.byDay.length) parts.push(`BYDAY=${r.byDay.map(d => DAYCODE[d]).join(',')}`);
  if (r.until) parts.push(`UNTIL=${allDay ? dstr(r.until) : `${dstr(r.until)}T235959`}`);
  else if (r.count > 0) parts.push(`COUNT=${r.count}`);
  return parts.join(';');
}

/** Builds an .ics file from events and tasks. calName(id) returns the calendar name for CATEGORIES. */
export function buildIcs({ events = [], tasks = [], calName = () => '', name = 'Kairos' } = {}) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kairos//Calendar//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(name)}`];
  const now = stamp();
  for (const e of events) {
    L.push('BEGIN:VEVENT', `UID:${esc(e.uid || e.id + '@kairos')}`, `DTSTAMP:${now}`);
    if (e.allDay || !e.start) {
      L.push(`DTSTART;VALUE=DATE:${dstr(e.date)}`, `DTEND;VALUE=DATE:${dstr(addDays(e.endDate || e.date, 1))}`);
    } else {
      L.push(`DTSTART:${dtstr(e.date, e.start)}`, `DTEND:${dtstr(e.endDate || e.date, e.end || e.start)}`);
    }
    L.push(`SUMMARY:${esc(e.title)}`);
    if (e.location) L.push(`LOCATION:${esc(e.location)}`);
    if (e.description) L.push(`DESCRIPTION:${esc(e.description)}`);
    const cn = calName(e.calendarId); if (cn) L.push(`CATEGORIES:${esc(cn)}`);
    if (e.repeat && e.repeat.freq) {
      L.push(`RRULE:${rrule(e.repeat, e.allDay || !e.start)}`);
      if (e.exdates && e.exdates.length) {
        if (e.allDay || !e.start) L.push(`EXDATE;VALUE=DATE:${e.exdates.map(dstr).join(',')}`);
        else L.push(`EXDATE:${e.exdates.map(d => dtstr(d, e.start)).join(',')}`);
      }
    }
    L.push('END:VEVENT');
  }
  for (const t of tasks) {
    L.push('BEGIN:VTODO', `UID:${esc(t.uid || t.id + '@kairos')}`, `DTSTAMP:${now}`, `SUMMARY:${esc(t.title)}`);
    if (t.date) L.push(t.start ? `DUE:${dtstr(t.date, t.start)}` : `DUE;VALUE=DATE:${dstr(t.date)}`);
    if (t.notes) L.push(`DESCRIPTION:${esc(t.notes)}`);
    if (t.priority) L.push(`PRIORITY:${{ 1: 9, 2: 5, 3: 1 }[t.priority]}`);
    L.push(`STATUS:${t.done ? 'COMPLETED' : 'NEEDS-ACTION'}`);
    if (t.repeat && t.repeat.freq && t.date) L.push(`RRULE:${rrule(t.repeat, !t.start)}`);
    L.push('END:VTODO');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- export for calendar apps (Apple, Google)
// Times carry the time zone (TZID plus a VTIMEZONE block), events get alerts (VALARM), and the output only
// changes when the data does (DTSTAMP comes from the item's last edit), so a feed can tell real changes apart.

/** Minutes east of UTC for an instant in a time zone. */
function zoneOffset(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
  return Math.round((local - Math.floor(ms / 60000) * 60000) / 60000);
}

const offStr = m => `${m < 0 ? '-' : '+'}${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}${String(Math.abs(m) % 60).padStart(2, '0')}`;

function localStamp(ms) {
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}00`;
}

/** VTIMEZONE for an IANA zone, with every offset change between two years (found through Intl). */
export function vtimezone(tz, fromYear, toYear) {
  const changes = [];
  let t = Date.UTC(fromYear, 0, 1), prev = zoneOffset(t, tz);
  const first = prev;
  const stop = Date.UTC(toYear + 1, 0, 1);
  for (t += 86400000; t <= stop; t += 86400000) {
    const off = zoneOffset(t, tz);
    if (off === prev) continue;
    let lo = t - 86400000, hi = t; // offset changes somewhere in (lo, hi]
    while (hi - lo > 60000) { const mid = lo + Math.floor((hi - lo) / 120000) * 60000; if (zoneOffset(mid, tz) === prev) lo = mid; else hi = mid; }
    changes.push({ ms: hi, from: prev, to: off });
    prev = off;
  }
  const L = ['BEGIN:VTIMEZONE', `TZID:${tz}`];
  if (!changes.length) L.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${offStr(first)}`, `TZOFFSETTO:${offStr(first)}`, 'END:STANDARD');
  else {
    const std = Math.min(...changes.map(c => Math.min(c.from, c.to)));
    L.push(`BEGIN:${first > std ? 'DAYLIGHT' : 'STANDARD'}`, 'DTSTART:19700101T000000', `TZOFFSETFROM:${offStr(first)}`, `TZOFFSETTO:${offStr(first)}`, `END:${first > std ? 'DAYLIGHT' : 'STANDARD'}`);
    for (const c of changes) {
      const kind = c.to > std ? 'DAYLIGHT' : 'STANDARD';
      L.push(`BEGIN:${kind}`, `DTSTART:${localStamp(c.ms + c.from * 60000)}`, `TZOFFSETFROM:${offStr(c.from)}`, `TZOFFSETTO:${offStr(c.to)}`, `END:${kind}`);
    }
  }
  L.push('END:VTIMEZONE');
  return L;
}

/** The UTC instant of a wall-clock time in a zone. */
function zonedToUtc(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  let ms = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) ms = Date.UTC(y, m - 1, d, hh, mm) - zoneOffset(ms, tz) * 60000;
  return ms;
}

/**
 * Events (and optional timed tasks, as events) for Apple or Google Calendar.
 * @param opts.tz     IANA zone for the times (falls back to floating times when empty)
 * @param opts.alarm  minutes before timed events for an alert (0: none); exams also get one the day before
 */
export function buildCalendarFeed({ events = [], tasks = [], calName = () => '', name = 'Kairos', tz = '', alarm = 10, url = '' } = {}) {
  let zone = '';
  try { if (tz) { new Intl.DateTimeFormat('en-US', { timeZone: tz }); zone = tz; } } catch { zone = ''; }
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kairos//Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(name)}`, 'X-PUBLISHED-TTL:PT1H', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H'];
  if (zone) L.push(`X-WR-TIMEZONE:${zone}`);
  if (url) L.push(`URL:${esc(url)}`);
  const years = [...events, ...tasks].map(e => +String(e.date || '').slice(0, 4)).filter(Boolean);
  if (zone && years.length) L.push(...vtimezone(zone, Math.min(...years) - 1, Math.max(...years, new Date().getFullYear()) + 2));
  const tzp = zone ? `;TZID=${zone}` : '';
  const dt = (d, t) => `${tzp}:${dtstr(d, t)}`;
  const untilStr = (r, allDay, start) => {
    if (!r.until) return '';
    if (allDay) return dstr(r.until);
    return zone ? stamp(zonedToUtc(r.until, '23:59', zone)) : `${dstr(r.until)}T235959`;
  };
  const rule = (r, allDay, start) => {
    const parts = [`FREQ=${r.freq.toUpperCase()}`];
    if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
    if (r.freq === 'weekly' && r.byDay && r.byDay.length) parts.push(`BYDAY=${r.byDay.map(d => DAYCODE[d]).join(',')}`);
    if (r.until) parts.push(`UNTIL=${untilStr(r, allDay, start)}`);
    else if (r.count > 0) parts.push(`COUNT=${r.count}`);
    return parts.join(';');
  };
  const alarmLines = (mins, text) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(text)}`, `TRIGGER:${mins >= 1440 && mins % 1440 === 0 ? `-P${mins / 1440}D` : `-PT${mins}M`}`, 'END:VALARM'];
  const vevent = (e, extra = []) => {
    const allDay = e.allDay || !e.start;
    L.push('BEGIN:VEVENT', `UID:${esc(e.uid || e.id + '@kairos')}`, `DTSTAMP:${stamp(e.updatedAt || e.createdAt || Date.UTC(2026, 0, 1))}`);
    if (e.updatedAt) L.push(`LAST-MODIFIED:${stamp(e.updatedAt)}`);
    if (allDay) L.push(`DTSTART;VALUE=DATE:${dstr(e.date)}`, `DTEND;VALUE=DATE:${dstr(addDays(e.endDate || e.date, 1))}`);
    else L.push(`DTSTART${dt(e.date, e.start)}`, `DTEND${dt(e.endDate || e.date, e.end || e.start)}`);
    L.push(`SUMMARY:${esc(e.title)}`);
    if (e.location) L.push(`LOCATION:${esc(e.location)}`);
    if (e.description) L.push(`DESCRIPTION:${esc(e.description)}`);
    const cn = calName(e.calendarId); if (cn) L.push(`CATEGORIES:${esc(cn)}`);
    if (e.repeat && e.repeat.freq) {
      L.push(`RRULE:${rule(e.repeat, allDay, e.start)}`);
      if (e.exdates && e.exdates.length) {
        if (allDay) L.push(`EXDATE;VALUE=DATE:${e.exdates.map(dstr).join(',')}`);
        else L.push(`EXDATE${tzp}:${e.exdates.map(d => dtstr(d, e.start)).join(',')}`);
      }
    }
    L.push(...extra);
    if (!allDay && alarm > 0) L.push(...alarmLines(alarm, e.title));
    if (e.exam) L.push(...alarmLines(1440, `Tomorrow: ${e.title}`));
    L.push('END:VEVENT');
  };
  for (const e of events) vevent(e);
  for (const t of tasks) {
    if (!t.date || !t.start) continue;
    const len = Math.max(15, t.plusMin || 30);
    const endMin = Math.min(1439, toMin(t.start) + len);
    vevent({ ...t, type: 'event', allDay: false, endDate: t.date, end: fromMin(endMin), description: t.notes || '', repeat: t.repeat && t.repeat.freq ? t.repeat : null, exdates: [] }, ['TRANSP:TRANSPARENT']);
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
