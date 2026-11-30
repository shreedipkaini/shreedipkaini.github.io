// Calendar views: month, week / 3 days / day time grid, agenda list, plus the sidebar mini month.
import { store } from './store.js';
import * as D from './dates.js';
import { expand, occurrenceDates, describeRule, ghostDates, nextOccurrence } from './recur.js';
import { esc, icon, calColor } from './ui.js';
import { plainPreview } from './markdown.js';

export const VIEWS = [
  { id: 'month', label: 'Month', key: 'm' },
  { id: 'week', label: 'Week', key: 'w' },
  { id: '3day', label: '3 Days', key: 'x' },
  { id: 'day', label: 'Day', key: 'd' },
  { id: 'agenda', label: 'List', key: 'a' },
];

export const state = { agendaDays: 28 };

const isWeekend = d => { const w = D.weekday(d); return w === 0 || w === 6; };

export function rangeFor(view, date, p) {
  if (view === 'month') { const days = D.monthGrid(date, p.weekStart); return { from: days[0], to: days[41], days }; }
  if (view === 'week') {
    const s = D.startOfWeek(date, p.weekStart);
    let days = Array.from({ length: 7 }, (_, i) => D.addDays(s, i));
    if (!p.showWeekends) days = days.filter(d => !isWeekend(d));
    return { from: days[0], to: days[days.length - 1], days };
  }
  if (view === '3day') { const days = [0, 1, 2].map(i => D.addDays(date, i)); return { from: days[0], to: days[2], days }; }
  if (view === 'day') return { from: date, to: date, days: [date] };
  const to = D.addDays(date, state.agendaDays - 1);
  return { from: date, to, days: Array.from({ length: state.agendaDays }, (_, i) => D.addDays(date, i)) };
}

export function step(view, date, dir) {
  if (view === 'month') return D.addMonths(date, dir);
  if (view === 'week' || view === 'agenda') return D.addDays(date, 7 * dir);
  if (view === '3day') return D.addDays(date, 3 * dir);
  return D.addDays(date, dir);
}

export function viewTitle(view, date, p) {
  if (view === 'month') return D.fmtMonth(date);
  if (view === 'day') return D.fmtDay(date, { long: false, year: -1 });
  const { from, to } = rangeFor(view === 'agenda' ? '3day' : view, date, p);
  if (view === 'agenda') return `From ${D.fmtDay(date, { year: D.parseYmd(D.today()).y })}`;
  const a = D.parseYmd(from), b = D.parseYmd(to);
  if (a.y !== b.y) return `${a.d} ${D.MON3[a.m - 1]} ${a.y} – ${b.d} ${D.MON3[b.m - 1]} ${b.y}`;
  if (a.m !== b.m) return `${a.d} ${D.MON3[a.m - 1]} – ${b.d} ${D.MON3[b.m - 1]} ${b.y}`;
  return `${a.d} – ${b.d} ${D.MON3[a.m - 1]} ${a.y}`;
}

// ---------------------------------------------------------------- data

function occ(o, type) {
  const it = o.item;
  const timed = type === 'event' ? !it.allDay && !!it.start : !!it.start;
  return {
    key: o.key, id: it.id, type, item: it, title: it.title || '(No title)', date: o.date, endDate: o.endDate,
    start: timed ? it.start : null, end: timed && type === 'event' ? (it.end || it.start) : null, allDay: !timed,
    color: calColor(it.calendarId),
    done: type === 'task' ? (it.repeat ? (it.doneDates || []).includes(o.date) : !!it.done) : false,
  };
}

/** Everything visible between two dates, honouring hidden calendars and display toggles. */
export function collect(from, to, p) {
  const hidden = new Set(p.hiddenCalendars || []);
  const vis = it => !hidden.has(it.calendarId);
  const evs = expand(store.items('event').filter(vis), from, to).map(o => occ(o, 'event'));
  const tasks = p.showTasks
    ? expand(store.items('task').filter(t => vis(t) && t.date).map(t => ({ ...t, endDate: null })), from, to).map(o => occ(o, 'task')).filter(o => p.showDone || !o.done)
    : [];
  const notes = p.showNotes
    ? store.items('note').filter(n => vis(n) && n.date && n.date >= from && n.date <= to)
      .map(n => ({ key: `${n.id}@${n.date}`, id: n.id, type: 'note', item: n, title: n.title || plainPreview(n.body, 40) || 'Note', date: n.date, endDate: n.date, allDay: true, color: calColor(n.calendarId) }))
    : [];
  return { evs, tasks, notes };
}

/**
 * Faint stand-ins for the weeks an "every 2+ weeks" event skips, so the rhythm stays visible
 * (switch off per event in the editor). Display only: never counted as busy, never reminded.
 */
export function ghosts(from, to, p) {
  const hidden = new Set(p.hiddenCalendars || []);
  const out = [];
  for (const it of store.items('event')) {
    const r = it.repeat;
    if (!r || r.freq !== 'weekly' || !(r.interval > 1) || it.ghostWeeks === false || hidden.has(it.calendarId)) continue;
    for (const date of ghostDates(it, from, to)) {
      const o = occ({ item: it, date, endDate: date, key: `${it.id}@${date}~` }, 'event');
      out.push({ ...o, endDate: date, ghost: true, next: nextOccurrence(it, date) });
    }
  }
  return out;
}

const ghostNote = o => `Not this week${o.next ? ` · next ${D.fmtDay(o.next, { year: D.parseYmd(o.date).y })}` : ''}`;

function ghostChip(o, p) {
  return `<span class="chip ev ghost${o.allDay ? ' allday' : ''}" style="--c:${o.color}" title="${esc(`${o.title} · ${ghostNote(o)}`)}">${o.allDay ? '' : `<i class="dot"></i><time>${D.fmtTime(o.start, p.h12)}</time>`}<span class="t">${esc(o.title)}</span></span>`;
}

function ghostRow(o, p) {
  const when = o.allDay ? 'All day' : `${D.fmtTime(o.start, p.h12)}<br><span class="faint">${D.fmtTime(o.end, p.h12)}</span>`;
  return `<li class="row event ghost" style="--c:${o.color}"><div class="row-main">
      <span class="row-time">${when}</span><i class="bar"></i>
      <span class="row-body"><span class="row-title">${esc(o.title)}</span><span class="gh-note">${esc(ghostNote(o))}</span></span>
    </div></li>`;
}

/** Items for one day: all-day events, timed segments (minutes within the day), tasks and notes. */
export function dayItems(d, data) {
  const allday = [], timed = [];
  for (const o of data.evs) {
    if (d < o.date || d > o.endDate) continue;
    if (o.allDay) { allday.push(o); continue; }
    const s = d === o.date ? D.toMin(o.start) : 0;
    let e = d === o.endDate ? D.toMin(o.end) : 1440;
    if (e <= s) e = Math.min(1440, s + 15);
    timed.push({ ...o, s, e, cont: d !== o.date, contNext: d !== o.endDate });
  }
  timed.sort((a, b) => a.s - b.s || b.e - a.e);
  const tasks = data.tasks.filter(o => o.date === d).sort((a, b) => (a.done - b.done) || String(a.start || '99').localeCompare(String(b.start || '99')) || (b.item.priority || 0) - (a.item.priority || 0));
  const notes = data.notes.filter(o => o.date === d);
  allday.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  return { allday, timed, tasks, notes };
}

// ---------------------------------------------------------------- shared pieces

function tip(o, p) {
  const bits = [o.title];
  if (o.type === 'event' && !o.allDay) bits.push(D.fmtRange(o.start, o.end, p.h12));
  if (o.item.location) bits.push(o.item.location);
  return bits.join(' · ');
}

function chip(o, p, d) {
  if (o.type === 'task') {
    return `<div class="chip task${o.done ? ' done' : ''}" style="--c:${o.color}">`
      + `<button type="button" class="box" data-act="toggle-task" data-key="${esc(o.key)}" role="checkbox" aria-checked="${o.done}" aria-label="Done: ${esc(o.title)}">${icon('check')}</button>`
      + `<button type="button" class="t" data-act="open" data-key="${esc(o.key)}">${o.start ? `<time>${D.fmtTime(o.start, p.h12)}</time> ` : ''}${esc(o.title)}</button></div>`;
  }
  if (o.type === 'note') {
    return `<button type="button" class="chip note" style="--c:${o.color}" data-act="open" data-key="${esc(o.key)}">${icon('note')}<span class="t">${esc(o.title)}</span></button>`;
  }
  const cont = o.allDay && d && o.date < d ? ' cont' : '';
  const time = !o.allDay && (!d || d === o.date) ? `<time>${D.fmtTime(o.start, p.h12)}</time>` : '';
  return `<button type="button" class="chip ev${o.allDay ? ' allday' : ''}${cont}" style="--c:${o.color}" data-act="open" data-key="${esc(o.key)}" draggable="true" title="${esc(tip(o, p))}">`
    + `${o.allDay ? '' : '<i class="dot"></i>'}${time}<span class="t">${esc(o.title)}</span>${o.item.repeat ? icon('repeat', 'rp') : ''}</button>`;
}

/** One row in agenda-style lists (agenda view, phone month view, day lists). */
export function row(o, p, d) {
  const it = o.item;
  const det = [];
  if (it.location) det.push(`${icon('pin')}${esc(it.location)}`);
  const descr = o.type === 'event' ? it.description : o.type === 'task' ? it.notes : it.body;
  if (descr) det.push(esc(plainPreview(descr, 140)));
  if (o.type === 'task') {
    const cl = it.checklist || [];
    const meta = [];
    if (it.priority) meta.push(`<span class="prio p${it.priority}">${'!'.repeat(it.priority)}</span>`);
    if (cl.length) meta.push(`<span class="mini">${cl.filter(c => c.done).length}/${cl.length}</span>`);
    if (it.repeat) meta.push(icon('repeat', 'rp'));
    return `<li class="row task${o.done ? ' done' : ''}" style="--c:${o.color}">
      <button type="button" class="box" data-act="toggle-task" data-key="${esc(o.key)}" role="checkbox" aria-checked="${o.done}" aria-label="Done: ${esc(o.title)}">${icon('check')}</button>
      <button type="button" class="row-main" data-act="open" data-key="${esc(o.key)}">
        <span class="row-time">${o.start ? D.fmtTime(o.start, p.h12) : 'Task'}</span>
        <span class="row-body"><span class="row-title">${esc(o.title)} ${meta.join(' ')}</span>${det.length ? `<span class="det">${det.join(' · ')}</span>` : ''}</span>
      </button></li>`;
  }
  let when;
  if (o.type === 'note') when = icon('note');
  else if (o.allDay) when = 'All day';
  else {
    const s = d && d !== o.date ? '…' : D.fmtTime(o.start, p.h12);
    const e = d && d !== o.endDate ? '…' : D.fmtTime(o.end, p.h12);
    when = `${s}<br><span class="faint">${e}</span>`;
  }
  return `<li class="row ${o.type}" style="--c:${o.color}">
    <button type="button" class="row-main" data-act="open" data-key="${esc(o.key)}">
      <span class="row-time">${when}</span><i class="bar"></i>
      <span class="row-body"><span class="row-title">${esc(o.title)} ${it.repeat ? icon('repeat', 'rp') : ''}</span>${det.length ? `<span class="det">${det.join(' · ')}</span>` : ''}</span>
    </button></li>`;
}

function dayList(d, data, p, gh = []) {
  const { allday, timed, tasks, notes } = dayItems(d, data);
  const g = gh.filter(o => o.date === d);
  const timedRows = [...timed.map(o => [o.s, row(o, p, d)]), ...g.filter(o => !o.allDay).map(o => [D.toMin(o.start), ghostRow(o, p)])]
    .sort((a, b) => a[0] - b[0]).map(x => x[1]);
  return [...allday.map(o => row(o, p, d)), ...g.filter(o => o.allDay).map(o => ghostRow(o, p)), ...timedRows, ...tasks.map(o => row(o, p, d)), ...notes.map(o => row(o, p, d))];
}

// ---------------------------------------------------------------- month

export function renderMonth(date, selected, p) {
  const { from, to, days } = rangeFor('month', date, p);
  const data = collect(from, to, p);
  const gh = ghosts(from, to, p);
  const today = D.today();
  const { m: curM } = D.parseYmd(date);
  const max = p.density === 'compact' ? 5 : 4;
  const heads = days.slice(0, 7).map(d => `<div class="mh${isWeekend(d) ? ' we' : ''}"><span class="lg">${D.DAY3[D.weekday(d)]}</span><span class="sm">${D.DAY1[D.weekday(d)]}</span></div>`).join('');
  let cells = '';
  days.forEach((d, i) => {
    const { m, d: dn } = D.parseYmd(d);
    const it = dayItems(d, data);
    const all = [...it.allday, ...it.timed, ...it.tasks, ...it.notes];
    const shown = all.slice(0, all.length > max ? max - 1 : max);
    const more = all.length - shown.length;
    const g = gh.filter(o => o.date === d);
    const gChips = more > 0 ? [] : g.slice(0, Math.max(0, max - all.length));
    const dots = all.slice(0, 4).map(o => `<i style="--c:${o.color}" class="${o.type}${o.done ? ' done' : ''}"></i>`).join('')
      + g.slice(0, Math.max(0, 4 - all.length)).map(o => `<i style="--c:${o.color}" class="ghost"></i>`).join('');
    const wk = p.weekNumbers && i % 7 === 0 ? `<span class="wkno">W${D.isoWeek(d)}</span>` : '';
    cells += `<div class="mcell${m !== curM ? ' out' : ''}${d === today ? ' today' : ''}${d === selected ? ' sel' : ''}${isWeekend(d) ? ' we' : ''}" data-act="select-day" data-date="${d}" data-drop="${d}">
      <div class="mnum">${wk}<button type="button" class="num" data-act="goto-day" data-date="${d}" aria-label="${D.fmtDay(d, { long: true })}">${dn}</button><button type="button" class="madd" data-act="new-on" data-date="${d}" aria-label="New on ${D.fmtDay(d)}">${icon('plus')}</button></div>
      <div class="mitems">${shown.map(o => chip(o, p, d)).join('')}${gChips.map(o => ghostChip(o, p)).join('')}${more > 0 ? `<button type="button" class="more" data-act="goto-day" data-date="${d}">+${more} more</button>` : ''}</div>
      <div class="mdots" aria-hidden="true">${dots}${all.length > 4 ? '<b>+</b>' : ''}</div>
    </div>`;
  });
  const sel = selected && selected >= from && selected <= to ? selected : date;
  const list = dayList(sel, data, p, gh);
  return `<div class="month">
    <div class="mhead">${heads}</div>
    <div class="mgrid">${cells}</div>
    <section class="mday" aria-label="${D.fmtDay(sel, { long: true })}">
      <header><h3>${dayHeading(sel, today)[0]}<small>${dayHeading(sel, today)[1]}</small></h3><button type="button" class="btn sm" data-act="new-on" data-date="${sel}">${icon('plus')}Add</button></header>
      ${list.length ? `<ul class="rows">${list.join('')}</ul>` : `<p class="empty">Nothing planned.<span class="hint"> Tap + to add something.</span></p>`}
    </section>
  </div>`;
}

// ---------------------------------------------------------------- time grid (week, 3 days, day)

function lanes(items) {
  const clusters = [];
  let cur = null, end = -1;
  for (const b of items) {
    if (!cur || b.s >= end) { cur = []; clusters.push(cur); end = -1; }
    cur.push(b); end = Math.max(end, b.e);
  }
  for (const c of clusters) {
    const ends = [];
    for (const b of c) {
      let l = ends.findIndex(e => e <= b.s);
      if (l < 0) { l = ends.length; ends.push(0); }
      ends[l] = b.e; b.lane = l;
    }
    for (const b of c) b.lanes = ends.length;
  }
  return items;
}

export function hourHeight(p) { return p.density === 'compact' ? 40 : 52; }

export function renderGrid(view, date, p) {
  const { from, to, days } = rangeFor(view, date, p);
  const data = collect(from, to, p);
  const gh = ghosts(from, to, p);
  const today = D.today();
  const H = hourHeight(p);
  const nowM = D.nowMinutes();
  const per = days.map(d => dayItems(d, data));
  const heads = days.map(d => {
    const { d: dn } = D.parseYmd(d);
    return `<button type="button" class="tg-dh${d === today ? ' today' : ''}${isWeekend(d) ? ' we' : ''}" data-act="goto-day" data-date="${d}"><span>${D.DAY3[D.weekday(d)]}</span><b>${dn}</b></button>`;
  }).join('');
  const maxAd = view === 'day' ? 8 : 3;
  const allday = per.map((it, i) => {
    const list = [...it.allday, ...it.tasks, ...it.notes];
    const shown = list.slice(0, list.length > maxAd ? maxAd - 1 : maxAd);
    const more = list.length - shown.length;
    const g = more > 0 ? [] : gh.filter(o => o.allDay && o.date === days[i]).slice(0, Math.max(0, maxAd - list.length));
    return `<div class="tg-ad" data-date="${days[i]}" data-drop="${days[i]}">${shown.map(o => chip(o, p, days[i])).join('')}${g.map(o => ghostChip(o, p)).join('')}${more > 0 ? `<button type="button" class="more" data-act="goto-day" data-date="${days[i]}">+${more}</button>` : ''}</div>`;
  }).join('');
  const hasAllday = per.some(it => it.allday.length || it.tasks.length || it.notes.length) || gh.some(o => o.allDay);
  let hours = '';
  for (let h = 1; h < 24; h++) hours += `<span style="top:${h * H}px">${D.fmtTime(D.fromMin(h * 60), p.h12)}</span>`;
  const a = p.dayStart * H, b = p.dayEnd * H;
  const cols = per.map((it, i) => {
    const d = days[i];
    const blocks = lanes(it.timed.map(o => ({ ...o }))).map(o => {
      const top = (o.s * H) / 60, h = Math.max(18, ((o.e - o.s) * H) / 60 - 2);
      const w = 100 / o.lanes, left = o.lane * w;
      const short = (o.e - o.s) < 45;
      const loc = o.item.location ? `<span class="det">${icon('pin')}${esc(o.item.location)}</span>` : '';
      const desc = o.item.description && !short ? `<span class="det desc">${esc(plainPreview(o.item.description, 200))}</span>` : '';
      return `<div class="blk${short ? ' short' : ''}${o.cont ? ' cont' : ''}${o.contNext ? ' cont-next' : ''}" style="top:${top + 1}px;height:${h}px;left:calc(${left}% + 1px);width:calc(${w}% - 3px);--c:${o.color}" data-act="open" data-key="${esc(o.key)}" data-drag="move" tabindex="0" role="button" aria-label="${esc(tip(o, p))}">
        <div class="blk-in"><b class="t">${esc(o.title)}</b><span class="tm">${D.fmtRange(o.cont ? '00:00' : o.start, o.contNext ? '24:00' : o.end, p.h12)}</span>${loc}${desc}</div>
        ${o.contNext ? '' : '<i class="rs" data-drag="resize" aria-hidden="true"></i>'}
      </div>`;
    }).join('');
    const ghostBlocks = gh.filter(o => !o.allDay && o.date === d).map(o => {
      const s = D.toMin(o.start), e = Math.max(s + 15, D.toMin(o.end) || 1440);
      const top = (s * H) / 60, h = Math.max(18, ((e - s) * H) / 60 - 2);
      return `<div class="blk ghost${e - s < 45 ? ' short' : ''}" style="top:${top + 1}px;height:${h}px;left:1px;width:calc(100% - 3px);--c:${o.color}" title="${esc(`${o.title} · ${ghostNote(o)}`)}" aria-hidden="true">
        <div class="blk-in"><b class="t">${esc(o.title)}</b><span class="tm">${esc(ghostNote(o))}</span></div></div>`;
    }).join('');
    const now = d === today ? `<div class="now" style="top:${(nowM * H) / 60}px"><i></i></div>` : '';
    return `<div class="tg-col${d === today ? ' today' : ''}${isWeekend(d) ? ' we' : ''}" data-date="${d}" data-act="slot" style="--a:${a}px;--b:${b}px">${ghostBlocks}${blocks}${now}</div>`;
  }).join('');
  return `<div class="tg tg-${view}" style="--days:${days.length};--hour:${H}px">
    <div class="tg-head"><div class="tg-gut">${p.weekNumbers ? `W${D.isoWeek(days[0])}` : ''}</div>${heads}</div>
    <div class="tg-allday${hasAllday ? '' : ' empty'}"><div class="tg-gut">all-day</div>${allday}</div>
    <div class="tg-scroll" id="tg-scroll"><div class="tg-body" style="height:${24 * H}px"><div class="tg-hours">${hours}</div>${cols}</div></div>
  </div>`;
}

// ---------------------------------------------------------------- agenda

/** Big and small labels for a day heading: ['Tomorrow', 'Friday 30 October'] or ['Saturday', '31 October']. */
export function dayHeading(d, today) {
  const diff = D.diffDays(today, d);
  const { y, m, d: dn } = D.parseYmd(d);
  const date = `${dn} ${D.MONTHS[m - 1]}${y !== D.parseYmd(today).y ? ' ' + y : ''}`;
  if (Math.abs(diff) <= 1) return [D.relDay(d, today), `${D.DAYS[D.weekday(d)]} ${date}`];
  return [D.DAYS[D.weekday(d)], date];
}

export function renderAgenda(date, p) {
  const { from, to, days } = rangeFor('agenda', date, p);
  const data = collect(from, to, p);
  const gh = ghosts(from, to, p);
  const today = D.today();
  let html = '';
  for (const d of days) {
    let rows = dayList(d, data, p);
    if (!rows.length && d !== today) continue;
    if (gh.length) rows = dayList(d, data, p, gh);
    const [big, small] = dayHeading(d, today);
    html += `<section class="ag-day${d === today ? ' today' : ''}"><h3 class="ag-date"><button type="button" data-act="goto-day" data-date="${d}">${big}</button><small>${small}</small></h3>
      ${rows.length ? `<ul class="rows">${rows.join('')}</ul>` : '<p class="empty">Nothing planned today.</p>'}</section>`;
  }
  if (!html) html = `<p class="empty big">Nothing in the next ${state.agendaDays} days.<span class="hint"> Add something with the + button.</span></p>`;
  return `<div class="agenda">${html}<button type="button" class="btn ghost more-days" data-act="agenda-more">Show ${state.agendaDays >= 365 ? 'no more' : 'more days'}</button></div>`;
}

// ---------------------------------------------------------------- sidebar helpers

export function renderMini(month, selected, p) {
  const days = D.monthGrid(month, p.weekStart);
  const data = collect(days[0], days[41], { ...p, showNotes: false, showDone: false });
  const busy = new Set();
  for (const o of data.evs) for (let d = o.date; d <= o.endDate; d = D.addDays(d, 1)) busy.add(d);
  for (const o of data.tasks) busy.add(o.date);
  const today = D.today();
  const { m } = D.parseYmd(month);
  const heads = days.slice(0, 7).map(d => `<span>${D.DAY1[D.weekday(d)]}</span>`).join('');
  const cells = days.map(d => {
    const x = D.parseYmd(d);
    return `<button type="button" class="mini-d${x.m !== m ? ' out' : ''}${d === today ? ' today' : ''}${d === selected ? ' sel' : ''}${busy.has(d) ? ' busy' : ''}" data-act="mini-pick" data-date="${d}">${x.d}</button>`;
  }).join('');
  return `<div class="minical">
    <div class="mini-top"><b>${D.fmtMonth(month)}</b><span><button type="button" class="ib sm" data-act="mini-step" data-dir="-1" aria-label="Previous month">${icon('chevron-left')}</button><button type="button" class="ib sm" data-act="mini-step" data-dir="1" aria-label="Next month">${icon('chevron-right')}</button></span></div>
    <div class="mini-g">${heads}${cells}</div></div>`;
}

/** The next event that is running now or starts within a week. */
export function upNext(p) {
  const now = new Date();
  const today = D.today(now);
  const nowM = D.nowMinutes(now);
  const data = collect(today, D.addDays(today, 7), { ...p, showTasks: false, showNotes: false });
  const cand = data.evs.filter(o => !o.allDay).map(o => {
    const startAbs = D.toDayNum(o.date) * 1440 + D.toMin(o.start);
    const endAbs = D.toDayNum(o.endDate) * 1440 + D.toMin(o.end);
    return { o, startAbs, endAbs };
  }).filter(x => x.endAbs > D.toDayNum(today) * 1440 + nowM).sort((a, b) => a.startAbs - b.startAbs);
  if (!cand.length) return null;
  const x = cand[0];
  const nowAbs = D.toDayNum(today) * 1440 + nowM;
  const label = x.startAbs <= nowAbs ? `Now · ends in ${D.fmtDuration(x.endAbs - nowAbs)}` : x.startAbs - nowAbs < 12 * 60 ? `In ${D.fmtDuration(x.startAbs - nowAbs)}` : `${D.relDay(x.o.date, today)} · ${D.fmtTime(x.o.start, p.h12)}`;
  return { o: x.o, label };
}

export { occurrenceDates, describeRule };
