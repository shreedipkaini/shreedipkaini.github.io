// Natural-language quick add. Examples:
//   "QM2 tutorial fri 12-14 weekly until 5 feb @C.3201"
//   "todo submit sheet friday !!"             "Lunch with Ana tomorrow 12:30 @Mensa // bring notes"
//   "Gym every mon wed 7:30-9 #personal"      "note: idea for thesis"
import { addDays, weekday, ymd, parseYmd, daysInMonth, toDayNum, isValidYmd, fromMin, startOfWeek, diffDays } from './dates.js';

const WD = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
const WDS = { sundays: 0, mondays: 1, tuesdays: 2, wednesdays: 3, thursdays: 4, fridays: 5, saturdays: 6 };
const MONTHS = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };
const UNIT_DAYS = { d: 1, day: 1, days: 1, w: 7, wk: 7, week: 7, weeks: 7 };
const FREQ_WORD = { daily: ['daily', 1], weekly: ['weekly', 1], monthly: ['monthly', 1], yearly: ['yearly', 1], annually: ['yearly', 1], biweekly: ['weekly', 2], fortnightly: ['weekly', 2] };
const UNIT_FREQ = { day: 'daily', days: 'daily', week: 'weekly', weeks: 'weekly', month: 'monthly', months: 'monthly', year: 'yearly', years: 'yearly' };
const DASH = /^(to|-|–|—)$/;

const clean = w => String(w || '').toLowerCase().replace(/[,;]+$/, '');

/** Reads a time. Bare numbers ("14") only count when allowBare is set (in ranges and after "at"). */
export function parseTime(tok, allowBare = false) {
  const t = clean(tok);
  if (t === 'noon') return { m: 720, mer: true };
  if (t === 'midnight') return { m: 0, mer: true };
  let x = t.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a|p)$/);
  if (x) {
    const h = +x[1], mi = +(x[2] || 0);
    if (h < 1 || h > 12 || mi > 59) return null;
    return { m: ((h % 12) + (x[3][0] === 'p' ? 12 : 0)) * 60 + mi, mer: true };
  }
  x = t.match(/^(\d{1,2}):(\d{2})$/) || t.match(/^(\d{1,2})h(\d{2})?$/);
  if (x) {
    const h = +x[1], mi = +(x[2] || 0);
    if (h > 24 || mi > 59 || (h === 24 && mi)) return null;
    return { m: h * 60 + mi, mer: false };
  }
  if (allowBare) {
    x = t.match(/^(\d{1,2})$/);
    if (x && +x[1] <= 24) return { m: +x[1] * 60, mer: false, bare: true };
  }
  return null;
}

/**
 * "9-11am", "11-1pm", "14-16", "14:00-15:30". Two bare numbers starting before 7 ("3-4") are not
 * read as times unless `lowBare` is set (after "at" or "from"), where "2-4" means 14:00-16:00.
 */
export function parseRange(a, b, lowBare = false) {
  const A = parseTime(a, true), B = parseTime(b, true);
  if (!A || !B) return null;
  let s = A.m, e = B.m;
  if (A.bare && B.bare) {
    if (s < 7 * 60 && !lowBare) return null;
    if (s >= 60 && s <= 6 * 60 && e <= 12 * 60) { s += 720; e += 720; } // "from 2 to 4" means afternoon
    else if (e < s && e + 720 > s && e <= 12 * 60) e += 720;           // "11-1" means 11:00-13:00
  } else if (B.mer && !A.mer && A.m <= 12 * 60) {
    const am = (Math.floor(A.m / 60) % 12) * 60 + (A.m % 60);
    const c = [am, am + 720].filter(x => x < e);
    s = c.length ? Math.max(...c) : am;
  } else if (A.mer && !B.mer && B.m <= 12 * 60) {
    const base = (Math.floor(B.m / 60) % 12) * 60 + (B.m % 60);
    const c = [base, base + 720].filter(x => x > s);
    e = c.length ? Math.min(...c) : base;
  }
  return { s, e };
}

/** "at 5" means 17:00, "at 9" means 09:00. */
function atTime(tok) {
  const t = parseTime(tok, true);
  if (!t) return null;
  if (t.bare && t.m >= 60 && t.m <= 6 * 60) return t.m + 720;
  return t.m;
}

function parseDuration(words, i) {
  const a = clean(words[i]);
  let x = a.match(/^(\d+(?:\.\d+)?)(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)$/);
  if (x) return { mins: Math.round(+x[1] * (x[2][0] === 'h' ? 60 : 1)), n: 1 };
  x = a.match(/^(\d+)h(\d{1,2})$/);
  if (x) return { mins: +x[1] * 60 + +x[2], n: 1 };
  if (/^\d+(\.\d+)?$/.test(a)) {
    const u = clean(words[i + 1]);
    if (/^(h|hr|hrs|hour|hours)$/.test(u)) return { mins: Math.round(+a * 60), n: 2 };
    if (/^(m|min|mins|minute|minutes)$/.test(u)) return { mins: Math.round(+a), n: 2 };
  }
  return null;
}

function guessYear(m, d, today) {
  const { y } = parseYmd(today);
  if (d > daysInMonth(y, m)) return d <= daysInMonth(y + 1, m) ? y + 1 : null;
  return diffDays(today, ymd(y, m, d)) < -30 ? y + 1 : y;
}

/** Reads a date starting at words[i]. `strict` skips the ambiguous "3.11" form. */
function parseDateAt(words, i, ctx, strict = false) {
  const { today } = ctx;
  const w = clean(words[i]);
  const nx = clean(words[i + 1]);
  if (!w) return null;
  if (w === 'today' || w === 'tod' || w === 'tonight') return { date: today, n: 1, tonight: w === 'tonight' };
  if (w === 'tomorrow' || w === 'tmr' || w === 'tmrw') return { date: addDays(today, 1), n: 1 };
  if (w === 'yesterday') return { date: addDays(today, -1), n: 1 };
  if ((w === 'next' || w === 'this') && nx in WD) {
    const wd = WD[nx];
    if (w === 'this') return { date: addDays(today, (wd - weekday(today) + 7) % 7), n: 2 };
    let d = addDays(today, ((wd - weekday(today) + 7) % 7) || 7);
    if (toDayNum(d) <= toDayNum(addDays(startOfWeek(today, ctx.weekStart), 6))) d = addDays(d, 7);
    return { date: d, n: 2 };
  }
  if (w === 'next' && nx === 'week') return { date: addDays(startOfWeek(today, ctx.weekStart), 7), n: 2 };
  if (w === 'in' && /^\d+$/.test(nx)) {
    const u = clean(words[i + 2]);
    if (u in UNIT_DAYS) return { date: addDays(today, +nx * UNIT_DAYS[u]), n: 3 };
    if (u === 'month' || u === 'months') {
      const { y, m, d } = parseYmd(today);
      const t = y * 12 + m - 1 + +nx, yy = Math.floor(t / 12), mm = (t % 12) + 1;
      return { date: ymd(yy, mm, Math.min(d, daysInMonth(yy, mm))), n: 3 };
    }
  }
  if (w === 'in') { const x = nx.match(/^(\d+)(d|w)$/); if (x) return { date: addDays(today, +x[1] * UNIT_DAYS[x[2]]), n: 2 }; }
  if (w in WD) return { date: addDays(today, (WD[w] - weekday(today) + 7) % 7), n: 1 };
  if (/^\d{4}-\d{2}-\d{2}$/.test(w)) return isValidYmd(w) ? { date: w, n: 1 } : null;
  const x = w.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})?$/) || (!strict && w.match(/^(\d{1,2})\.(\d{1,2})$/));
  if (x) {
    const d = +x[1], m = +x[2];
    const y = x[3] ? (x[3].length === 2 ? 2000 + +x[3] : +x[3]) : (m >= 1 && m <= 12 ? guessYear(m, d, today) : null);
    if (y && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)) return { date: ymd(y, m, d), n: 1 };
    return null;
  }
  const dayNum = s => { const q = s.match(/^(\d{1,2})(st|nd|rd|th)?$/); return q ? +q[1] : null; };
  const yearAt = k => { const q = clean(words[k]); return /^\d{4}$/.test(q) ? +q : null; };
  const tryDM = (d, m) => {
    if (!d || !m || d < 1) return null;
    const yr = yearAt(i + 2);
    const y = yr || guessYear(m, d, today);
    return y && d <= daysInMonth(y, m) ? { date: ymd(y, m, d), n: yr ? 3 : 2 } : null;
  };
  return tryDM(dayNum(w), MONTHS[nx]) || tryDM(dayNum(nx), MONTHS[w]);
}

function parseWeekdayList(words, i) {
  const days = [];
  let k = i;
  for (; k < words.length; k++) {
    const parts = clean(words[k]).split(',').filter(Boolean);
    if (!parts.length) continue;
    if (parts.every(p => p in WD || p in WDS)) { for (const p of parts) days.push(p in WD ? WD[p] : WDS[p]); continue; }
    const next = clean(words[k + 1]);
    if ((parts[0] === 'and' || parts[0] === '&') && days.length && (next in WD || next in WDS)) continue;
    break;
  }
  return days.length ? { days: [...new Set(days)], n: k - i } : null;
}

const STRONG_IN_LOCATION = /^(today|tod|tonight|tomorrow|tmr|tmrw|yesterday|next|this|in)$/;

/**
 * Parses a quick-add line into a draft item.
 * @param {string} text
 * @param {{today: string, baseDate?: string, defaultType?: 'auto'|'event'|'task'|'note', defaultDuration?: number, weekStart?: number}} opts
 */
export function parseQuick(text, opts) {
  const today = opts.today;
  const ctx = { today, weekStart: opts.weekStart ?? 1 };
  const baseDate = opts.baseDate || today;
  const defaultDuration = opts.defaultDuration || 60;
  let s = String(text || '').trim();
  let type = null;

  const prefixes = [
    [/^(?:todo|to-do)\b[:\s]*/i, 'task'], [/^(?:task|reminder):\s*/i, 'task'], [/^-?\s*\[\s?\]\s*/, 'task'],
    [/^note:\s*/i, 'note'], [/^note\s+/i, 'note'], [/^event:\s*/i, 'event'],
  ];
  for (const [re, t] of prefixes) { if (re.test(s)) { s = s.replace(re, ''); type = t; break; } }

  let description = '';
  const di = s.search(/(^|\s)\/\/(\s|$)/);
  if (di >= 0) { description = s.slice(di).replace(/^\s*\/\/\s?/, '').trim(); s = s.slice(0, di).trim(); }

  const base = { description, location: '', tag: null, priority: 0, date: null, endDate: null, start: null, end: null, allDay: false, repeat: null };
  if (type === 'note') return { ...base, type, explicitType: true, title: s };

  const words = s.split(/\s+/).filter(Boolean);
  const title = [], loc = [];
  let date = null, startMin = null, endMin = null, duration = null, allDay = false, tonight = false;
  let repeat = null, until = null, count = null, priority = 0, tag = null, inLoc = false;
  const setRange = r => { startMin = r.s; endMin = r.e; };

  for (let i = 0; i < words.length;) {
    const raw = words[i];
    const w = clean(raw);
    const nx = clean(words[i + 1]);
    const n2 = clean(words[i + 2]);
    let n = 0;

    if (/^@/.test(raw)) { inLoc = true; if (raw.length > 1) loc.push(raw.slice(1)); i += 1; continue; }

    if (/^#[\p{L}\p{N}_-]+$/u.test(raw)) { tag = raw.slice(1); n = 1; }
    else if (/^!{1,3}$/.test(w)) { priority = w.length; n = 1; }
    else if (w === 'allday' || w === 'all-day') { allDay = true; n = 1; }
    else if (w === 'all' && nx === 'day') { allDay = true; n = 2; }
    else if (w in FREQ_WORD) { const [f, iv] = FREQ_WORD[w]; repeat = { freq: f, interval: iv, byDay: [] }; n = 1; }
    else if (w === 'every' && nx) {
      if (nx in UNIT_FREQ && !nx.endsWith('s')) { repeat = { freq: UNIT_FREQ[nx], interval: 1, byDay: [] }; n = 2; }
      else if (nx === 'weekday' || nx === 'weekdays') { repeat = { freq: 'weekly', interval: 1, byDay: [1, 2, 3, 4, 5] }; n = 2; }
      else if (nx === 'weekend' || nx === 'weekends') { repeat = { freq: 'weekly', interval: 1, byDay: [6, 0] }; n = 2; }
      else if (nx === 'other' && n2 in UNIT_FREQ) { repeat = { freq: UNIT_FREQ[n2], interval: 2, byDay: [] }; n = 3; }
      else if (nx === 'other' && n2 in WD) { repeat = { freq: 'weekly', interval: 2, byDay: [WD[n2]] }; n = 3; }
      else if (/^\d+$/.test(nx) && n2 in UNIT_FREQ) { repeat = { freq: UNIT_FREQ[n2], interval: Math.max(1, +nx), byDay: [] }; n = 3; }
      else { const l = parseWeekdayList(words, i + 1); if (l) { repeat = { freq: 'weekly', interval: 1, byDay: l.days }; n = 1 + l.n; } }
    }
    else if (w in WDS || (w === 'on' && nx in WDS)) {
      const l = parseWeekdayList(words, w === 'on' ? i + 1 : i);
      repeat = { freq: 'weekly', interval: 1, byDay: l.days }; n = l.n + (w === 'on' ? 1 : 0);
    }
    else if (w === 'until' || w === 'till') {
      const dd = parseDateAt(words, i + 1, ctx, true);
      const t = parseTime(nx, true);
      if (dd) { until = dd.date; n = 1 + dd.n; }
      else if (t && startMin != null) { endMin = t.m; n = 2; }
    }
    else if (/^\d+$/.test(w) && (nx === 'times' || nx === 'x')) { count = +w; n = 2; }
    else if (w === 'for' && /^\d+$/.test(nx) && /^(times|weeks|occurrences)$/.test(n2)) { count = +nx; n = 3; }
    else if (w === 'for' && parseDuration(words, i + 1)) { const d = parseDuration(words, i + 1); duration = d.mins; n = 1 + d.n; }
    else if (w === 'from' && /^(to|until|till|-|–|—)$/.test(n2) && parseRange(words[i + 1], words[i + 3], true)) { setRange(parseRange(words[i + 1], words[i + 3], true)); n = 4; }
    else if (DASH.test(nx) && words[i + 2] && (parseTime(raw) || parseTime(words[i + 2])) && parseRange(raw, words[i + 2])) { setRange(parseRange(raw, words[i + 2])); n = 3; }
    else if (/^[^-–—]+[-–—][^-–—]+$/.test(w) && !/^\d{4}/.test(w)) {
      const [a, b] = w.split(/[-–—]/);
      const r = parseRange(a, b);
      if (r) { setRange(r); n = 1; }
    }

    if (!n && (w === 'at' || w === 'from') && atTime(nx) != null && !(inLoc && !parseTime(nx))) {
      startMin = atTime(nx); n = 2;
      if (/^(to|-|–|—|until|till)$/.test(n2) && words[i + 3]) {
        const r = parseRange(words[i + 1], words[i + 3], true);
        if (r) { setRange(r.s < 720 && startMin >= 720 && r.e <= 720 ? { s: r.s + 720, e: r.e + 720 } : r); n = 4; }
      }
    }
    if (!n && parseTime(raw)) { const t = parseTime(raw); if (startMin == null) startMin = t.m; else if (endMin == null) endMin = t.m; n = 1; }
    if (!n && (w === 'on' || w === 'by' || w === 'due')) {
      const dd = parseDateAt(words, i + 1, ctx, inLoc);
      if (dd) { date = dd.date; tonight = !!dd.tonight; n = 1 + dd.n; }
    }
    if (!n) {
      const dd = parseDateAt(words, i, ctx, inLoc);
      const okInLoc = !inLoc || w in WD || STRONG_IN_LOCATION.test(w) || /^\d{4}-\d{2}-\d{2}$/.test(w);
      const wordy = i === 0 && (w === 'sun' || w === 'sat'); // "Sun cream", "Sat exam prep"
      if (dd && okInLoc && !wordy) { date = dd.date; tonight = !!dd.tonight; n = dd.n; }
    }

    if (n) { i += n; inLoc = false; continue; }
    (inLoc ? loc : title).push(raw);
    i += 1;
  }

  // ---- assemble
  if (repeat) { if (until) repeat.until = until; if (count) repeat.count = count; }
  else if (until && !date) date = until;
  if (tonight && startMin == null) startMin = 19 * 60;
  const hasTime = startMin != null;
  const explicitType = !!type;
  if (!type) type = opts.defaultType && opts.defaultType !== 'auto' ? opts.defaultType : (hasTime || repeat || allDay ? 'event' : 'task');
  if (type === 'note') return { ...base, type, explicitType, title: words.join(' '), date };

  if (repeat && repeat.freq === 'weekly' && repeat.byDay.length && !date) {
    for (let k = 0; k < 7; k++) { const d = addDays(baseDate, k); if (repeat.byDay.includes(weekday(d))) { date = d; break; } }
  }
  if (!date && (type === 'event' || hasTime || repeat)) date = baseDate;
  if (repeat && repeat.freq === 'weekly' && !repeat.byDay.length && date) repeat.byDay = [weekday(date)];

  let start = null, end = null, endDate = date;
  if (type === 'event') {
    if (hasTime && !allDay) {
      let e = endMin != null ? endMin : startMin + (duration || defaultDuration);
      if (endMin != null && endMin <= startMin) e = endMin + 1440;
      if (e > 1440) { endDate = addDays(date, 1); e -= 1440; }
      start = fromMin(startMin); end = fromMin(e);
    } else allDay = true;
  } else if (hasTime) start = fromMin(startMin);

  return {
    ...base, type, explicitType,
    title: title.join(' ').replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, ''),
    location: loc.join(' ').trim(), tag, priority,
    date, endDate, start, end, allDay: type === 'event' && allDay, repeat,
  };
}
