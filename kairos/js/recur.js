// Recurrence expansion. A rule looks like
//   { freq: 'daily'|'weekly'|'monthly'|'yearly', interval: 1, byDay: [1, 3], until: 'YYYY-MM-DD'|null, count: 10|null }
// Skipped single dates live in item.exdates. Like RFC 5545, skipped dates still count towards `count`.
import { toDayNum, fromDayNum, weekday, parseYmd, ymd, daysInMonth } from './dates.js';

export const FREQS = ['daily', 'weekly', 'monthly', 'yearly'];

/** Number of extra days an occurrence covers (0 for a single-day item). */
export function spanDays(item) {
  if (!item.endDate || !item.date) return 0;
  return Math.max(0, toDayNum(item.endDate) - toDayNum(item.date));
}

/**
 * Start dates of all occurrences whose [date, date + span] overlaps [from, to] (inclusive strings).
 */
export function occurrenceDates(item, from, to) {
  const start = item.date;
  if (!start) return [];
  const span = spanDays(item);
  const lo = toDayNum(from) - span;
  const hi = toDayNum(to);
  const s0 = toDayNum(start);
  const r = item.repeat;
  if (!r || !FREQS.includes(r.freq)) return s0 >= lo && s0 <= hi ? [start] : [];

  const ex = new Set(item.exdates || []);
  const interval = Math.max(1, parseInt(r.interval, 10) || 1);
  const count = r.count > 0 ? r.count : Infinity;
  const untilN = r.until ? toDayNum(r.until) : Infinity;
  const end = Math.min(hi, untilN);
  const out = [];
  let n = 0;
  // returns false when generation should stop
  const take = dn => {
    if (dn > end) return false;
    n += 1;
    if (n > count) return false;
    if (dn >= lo) { const ds = fromDayNum(dn); if (!ex.has(ds)) out.push(ds); }
    return true;
  };
  const counted = Number.isFinite(count);

  if (r.freq === 'daily') {
    let k = counted ? 0 : Math.max(0, Math.ceil((lo - s0) / interval));
    if (!counted) n = k; // n only matters when counted
    for (; ; k++) if (!take(s0 + k * interval)) break;
  } else if (r.freq === 'weekly') {
    const days = (Array.isArray(r.byDay) && r.byDay.length ? [...new Set(r.byDay)] : [weekday(start)])
      .map(d => ((d % 7) + 7) % 7);
    const offsets = days.map(d => (d + 6) % 7).sort((a, b) => a - b); // Monday-based offsets
    const week0 = s0 - ((weekday(start) + 6) % 7); // Monday of the start week
    let w = 0;
    if (!counted) {
      w = Math.max(0, Math.floor((lo - week0) / 7) - 1);
      w -= w % interval;
    }
    let guard = 0;
    outer: for (; ; w += interval) {
      for (const off of offsets) {
        const dn = week0 + w * 7 + off;
        if (dn < s0) continue;
        if (!take(dn)) break outer;
      }
      if (++guard > 100000) break;
    }
  } else if (r.freq === 'monthly') {
    const { y, m, d } = parseYmd(start);
    for (let k = 0, guard = 0; guard < 100000; k += interval, guard++) {
      const t = y * 12 + (m - 1) + k;
      const yy = Math.floor(t / 12), mm = t - yy * 12 + 1;
      if (d > daysInMonth(yy, mm)) { if (toDayNum(ymd(yy, mm, 1)) > end) break; continue; }
      if (!take(toDayNum(ymd(yy, mm, d)))) break;
    }
  } else if (r.freq === 'yearly') {
    const { y, m, d } = parseYmd(start);
    for (let k = 0, guard = 0; guard < 10000; k += interval, guard++) {
      const yy = y + k;
      if (d > daysInMonth(yy, m)) { if (toDayNum(ymd(yy, m, 1)) > end) break; continue; }
      if (!take(toDayNum(ymd(yy, m, d)))) break;
    }
  }
  return out;
}

/** Expand items into occurrences overlapping [from, to]. */
export function expand(items, from, to) {
  const out = [];
  for (const item of items) {
    const span = spanDays(item);
    for (const date of occurrenceDates(item, from, to)) {
      out.push({ item, date, endDate: span ? fromDayNum(toDayNum(date) + span) : date, key: `${item.id}@${date}` });
    }
  }
  return out;
}

/**
 * Weeks a "every 2+ weeks" series skips: the dates it would fall on if it ran every week, inside the
 * series' own range, minus real occurrences and skipped dates (such as a holiday break). Display only.
 */
export function ghostDates(item, from, to) {
  const r = item.repeat;
  if (!item.date || !r || r.freq !== 'weekly') return [];
  const iv = Math.max(1, parseInt(r.interval, 10) || 1);
  if (iv < 2) return [];
  let end = to;
  if (r.until && r.until < end) end = r.until;
  if (r.count > 0) {
    const all = occurrenceDates({ ...item, endDate: item.date, exdates: [] }, item.date, fromDayNum(toDayNum(item.date) + 7 * iv * (r.count + 1)));
    const last = all[all.length - 1];
    if (last && last < end) end = last;
  }
  if (end < from || end < item.date) return [];
  const one = { ...item, endDate: item.date };
  const real = new Set(occurrenceDates({ ...one, exdates: [] }, from, end));
  return occurrenceDates({ ...one, repeat: { ...r, interval: 1, count: null, until: end } }, from, end).filter(d => !real.has(d));
}

/** First real occurrence on or after `date` (looks a year ahead), or null. */
export function nextOccurrence(item, date) {
  return occurrenceDates({ ...item, endDate: item.date }, date, fromDayNum(toDayNum(date) + 366))[0] || null;
}

/** True when the series has an (unskipped) occurrence starting on `date`. */
export function hasOccurrenceOn(item, date) {
  return occurrenceDates({ ...item, endDate: item.date }, date, date).includes(date);
}

/** Human summary such as "Weekly on Tue, Thu until 5 Feb 2027". */
export function describeRule(r, startDate) {
  if (!r || !FREQS.includes(r.freq)) return '';
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const iv = Math.max(1, parseInt(r.interval, 10) || 1);
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[r.freq];
  let s = iv === 1 ? { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' }[r.freq] : `Every ${iv} ${unit}s`;
  if (r.freq === 'weekly') {
    const days = (r.byDay && r.byDay.length ? r.byDay : [weekday(startDate)]).slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    const key = days.join(',');
    s += key === '1,2,3,4,5' ? ' on weekdays' : ` on ${days.map(d => names[d]).join(', ')}`;
  }
  if (r.until) {
    const { y, m, d } = parseYmd(r.until);
    s += ` until ${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
  } else if (r.count > 0) s += `, ${r.count} times`;
  return s;
}
