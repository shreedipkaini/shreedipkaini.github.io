// Calendar dates are plain 'YYYY-MM-DD' strings and times are 'HH:MM' strings.
// All arithmetic goes through UTC day numbers, so daylight-saving changes never shift a date.

const pad = n => String(n).padStart(2, '0');

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MON3 = MONTHS.map(m => m.slice(0, 3));
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DAY3 = DAYS.map(d => d.slice(0, 3));
export const DAY1 = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export function ymd(y, m, d) { return `${y}-${pad(m)}-${pad(d)}`; }

export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

export function isValidYmd(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const { y, m, d } = parseYmd(s);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export function isValidTime(t) {
  if (typeof t !== 'string' || !/^\d{2}:\d{2}$/.test(t)) return false;
  const [h, m] = t.split(':').map(Number);
  return (h < 24 && m < 60) || (h === 24 && m === 0);
}

export function toDayNum(s) {
  const { y, m, d } = parseYmd(s);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function fromDayNum(n) {
  const dt = new Date(n * 86400000);
  return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(s, n) { return fromDayNum(toDayNum(s) + n); }

/** Whole days from a to b (b - a). */
export function diffDays(a, b) { return toDayNum(b) - toDayNum(a); }

/** 0 = Sunday … 6 = Saturday. 1970-01-01 was a Thursday. */
export function weekday(s) { return (((toDayNum(s) + 4) % 7) + 7) % 7; }

export function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

export function today(now = new Date()) { return ymd(now.getFullYear(), now.getMonth() + 1, now.getDate()); }

export function nowMinutes(now = new Date()) { return now.getHours() * 60 + now.getMinutes(); }

export function startOfWeek(s, weekStart = 1) {
  return addDays(s, -((weekday(s) - weekStart + 7) % 7));
}

export function startOfMonth(s) { const { y, m } = parseYmd(s); return ymd(y, m, 1); }

export function addMonths(s, n) {
  const { y, m, d } = parseYmd(s);
  const t = y * 12 + (m - 1) + n;
  const ny = Math.floor(t / 12);
  const nm = t - ny * 12 + 1;
  return ymd(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

/** The 42 dates (6 weeks) shown in a month grid. */
export function monthGrid(s, weekStart = 1) {
  const start = startOfWeek(startOfMonth(s), weekStart);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** ISO 8601 week number. */
export function isoWeek(s) {
  const n = toDayNum(s);
  const mondayBased = (weekday(s) + 6) % 7;
  const thursday = n - mondayBased + 3;
  const ty = new Date(thursday * 86400000).getUTCFullYear();
  return 1 + Math.floor((thursday - toDayNum(ymd(ty, 1, 1))) / 7);
}

export function toMin(t) {
  if (!t) return null;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export function fromMin(n) {
  n = Math.max(0, Math.min(1440, Math.round(n)));
  return `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
}

export function fmtTime(t, h12 = false) {
  if (!t) return '';
  if (!h12) return t;
  const m = toMin(t);
  const h = Math.floor(m / 60) % 24;
  const mm = m % 60;
  const ap = h >= 12 ? 'pm' : 'am';
  const hh = h % 12 || 12;
  return mm ? `${hh}:${pad(mm)}${ap}` : `${hh}${ap}`;
}

export function fmtRange(a, b, h12 = false) {
  if (!a) return '';
  return b ? `${fmtTime(a, h12)}–${fmtTime(b, h12)}` : fmtTime(a, h12);
}

/** 'Thu 29 Oct', with the year added when it differs from refYear. */
export function fmtDay(s, { long = false, year = null, weekday: wd = true } = {}) {
  const { y, m, d } = parseYmd(s);
  const w = wd ? (long ? DAYS : DAY3)[weekday(s)] + ' ' : '';
  const mon = long ? MONTHS[m - 1] : MON3[m - 1];
  const yr = year !== null && y !== year ? ` ${y}` : '';
  return `${w}${d} ${mon}${yr}`;
}

export function fmtMonth(s) { const { y, m } = parseYmd(s); return `${MONTHS[m - 1]} ${y}`; }

/** Friendly relative label: Today, Tomorrow, Yesterday, or a short date. */
export function relDay(s, ref) {
  const d = diffDays(ref, s);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  return fmtDay(s, { year: parseYmd(ref).y });
}

/** '1 h 20 min', '25 min', '3 d' */
export function fmtDuration(mins) {
  mins = Math.round(mins);
  if (mins < 60) return `${mins} min`;
  if (mins < 1440) { const h = Math.floor(mins / 60), m = mins % 60; return m ? `${h} h ${m} min` : `${h} h`; }
  const d = Math.round(mins / 1440);
  return `${d} d`;
}
