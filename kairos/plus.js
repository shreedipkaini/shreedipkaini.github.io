// Kairos Plus: morning briefing, evening shutdown, exam countdown with a study plan,
// voice quick add and a GitHub-style activity heatmap. One file, no build step.
//
// Install: put this file next to index.html and add this line right after the one that loads js/main.js:
//   <script type="module" src="plus.js"></script>
//
// Where: the ⚡ button in the top bar (on phones and small tablets: at the top of the menu drawer),
// the Exams and Activity cards in the sidebar, hold + on a phone to speak, or the mic in quick add.
// Keys: B briefing · E close the day · P exams · H activity · V speak.
// Exams are events, study sessions are tasks and the journal is a note, so all of it syncs like everything else.
import { store } from './js/store.js';
import * as D from './js/dates.js';
import * as Cal from './js/calendar.js';
import { esc, icon, toast, haptic, calColor, confirmDanger } from './js/ui.js';
import { openEditor, openQuickAdd } from './js/editor.js';
import { taskDue } from './js/lists.js';

// ================================================================ settings for this device

const PKEY = 'kairos:plus';
const P = (() => {
  const base = { briefing: true, shutdownOn: true, shutdownAt: '21:00', lastBriefing: '', lastPrompt: '' };
  try { return { ...base, ...JSON.parse(localStorage.getItem(PKEY) || '{}') }; } catch { return base; }
})();
const saveP = () => { try { localStorage.setItem(PKEY, JSON.stringify(P)); } catch { /* storage blocked */ } };

// ================================================================ small helpers

const today = () => D.today();
const nowMin = () => D.nowMinutes();
const fmtM = m => D.fmtTime(D.fromMin(m), store.prefs.h12);
const fmtT = t => D.fmtTime(t, store.prefs.h12);
const plural = (n, w, ws = `${w}s`) => `${n} ${n === 1 ? w : ws}`;
const clone = o => JSON.parse(JSON.stringify(o));
const dayName = d => `${D.DAYS[D.weekday(d)]} ${D.parseYmd(d).d} ${D.MONTHS[D.parseYmd(d).m - 1]}`;
const selectedDate = () => { const el = document.querySelector('#sidebar .mini-d.sel'); return (el && el.dataset.date) || today(); };
const ceil15 = m => Math.ceil(m / 15) * 15;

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

// ================================================================ free time

/** Busy intervals (minutes) on a day: every timed event, plus planned study sessions. */
function busyOn(d, { buffer = 0, skipExam = null } = {}) {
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

/**
 * Revision sessions for one exam: a first pass per topic spread over the first half of the time left,
 * reviews 1, 3, 7 and 14 days after each first pass, and a long final review the day before the exam.
 * Every session goes into a free slot; days hold at most perDay sessions (the final review is extra).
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

  const load = new Map(), taken = new Map(), lastOn = new Map();   // lastOn: topic → day index of its latest session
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
      for (let i = Math.max(s.at, lastOn.get(s.topic) + 1); i < N - 1; i++) order.push(i);   // each review after the last one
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

const sessionTitle = (course, s) => (s.kind === 'final' ? `${course}: final review` : s.kind === 'review' ? `${course} review: ${s.topic}` : `${course}: ${s.topic}`);
const kindText = s => (s.kind === 'final' ? 'Final review of all topics' : s.kind === 'review' ? `Review ${s.step}` : 'First pass');

function ensureExamCalendar(id) {
  if (id !== 'cal-exams' || store.calendars().some(c => c.id === 'cal-exams')) return id;
  store.upsertCalendar({ id: 'cal-exams', name: 'Exams', color: 'crimson', order: 90 });
  return id;
}

function planExam(exam) {
  const cfg = exam.exam;
  const d = today();
  const old = sessionsOf(exam.id).filter(t => !t.done && t.date && t.date >= d);
  const removed = old.map(clone);
  for (const t of old) store.remove(t.id);
  const res = planSessions({
    topics: cfg.topics, from: cfg.from, examDate: exam.date, minutes: cfg.minutes || 90, perDay: cfg.perDay || 2,
    today: d, nowMin: nowMin(), window: studyWindow(), busy: day => busyOn(day, { buffer: 10, skipExam: exam.id }),
  });
  const tasks = res.sessions.map(s => ({
    type: 'task', title: sessionTitle(cfg.course, s), date: s.date, start: D.fromMin(s.start), done: false,
    priority: s.kind === 'final' ? 2 : s.kind === 'learn' ? 1 : 0,
    notes: `${kindText(s)} · ${s.len} min, for the ${cfg.course} exam on ${D.fmtDay(exam.date)}.`,
    checklist: [], repeat: null, doneDates: [], calendarId: exam.calendarId,
    plusExam: exam.id, plusKind: s.kind, plusTopic: s.topic, plusMin: s.len,
  }));
  const created = tasks.length ? store.upsertMany(tasks) : [];
  return { ...res, created: created.map(t => t.id), removed };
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
  const pick = due.find(x => !x.t.start) || due[0];
  const upcoming = exams().filter(e => daysLeft(e.date) >= 0).slice(0, 4);
  const yest = journalEntry(D.addDays(d, -1));
  const off = Cal.ghosts ? Cal.ghosts(d, d, p) : []; // every-2-weeks events that skip this week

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

  const stats = [`<span><b>${timed.length + allDay.length}</b> ${timed.length + allDay.length === 1 ? 'event' : 'events'}</span>`,
    `<span><b>${due.length}</b> ${due.length === 1 ? 'task' : 'tasks'} due</span>`,
    `<span><b>${freeMin >= 60 ? `${Math.floor(freeMin / 60)} h${freeMin % 60 ? ` ${freeMin % 60}` : ''}` : `${freeMin} min`}</b> free${now > (p.dayStart ?? 7) * 60 ? ' from now' : ''}</span>`];
  return `${top(greet, `${dayName(d)} · week ${D.isoWeek(d)}`)}
  <div class="pl-body">
    <div class="pl-stats">${stats.join('')}</div>
    <section class="pl-sec"><h3 class="pl-h">${icon('calendar')}Today</h3>
      ${timed.length || allDay.length ? `<ul class="pl-list">${allDay.map(o => `<li class="pl-ev allday" style="--c:${o.color}"><button type="button" data-p="open" data-key="${esc(o.key)}"><span class="pl-time">all day</span><span class="pl-what"><b>${esc(o.title)}</b>${o.item.location ? `<small>${icon('pin')}${esc(o.item.location)}</small>` : ''}</span></button></li>`).join('')}${timed.map(evRow).join('')}</ul>`
        : '<p class="pl-empty">Nothing on the calendar today.</p>'}
      ${off.map(o => `<p class="pl-off" style="--c:${o.color}"><b>${esc(o.title)}</b> is not this week${o.next ? ` · next ${esc(relLower(o.next))}` : ''}</p>`).join('')}</section>
    <section class="pl-sec"><h3 class="pl-h">${icon('clock')}First free time</h3>
      ${gaps.length ? `<p class="pl-gap"><b>${fmtM(gaps[0][0])}–${fmtM(gaps[0][1])}</b> · ${D.fmtDuration(gaps[0][1] - gaps[0][0])}${pick ? `<span>Good for: ${esc(pick.t.title)}</span>` : ''}</p>` : '<p class="pl-empty">No free block of 30 minutes or more left today.</p>'}</section>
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
  if (!store.items().length || document.querySelector('dialog[open]')) return;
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
    // Left means "not today": tomorrow for a one-off task, keep for a repeating one (it comes back anyway).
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
        ${n >= 0 ? `<button type="button" class="btn sm" data-p="ex-plan" data-id="${esc(e.id)}">${icon('sparkle')}${ss.length ? 'Re-plan' : 'Plan sessions'}</button>` : ''}
        ${ss.length ? `<button type="button" class="btn sm ghost" data-p="ex-sessions" data-id="${esc(e.id)}">Sessions</button>` : ''}
        <button type="button" class="btn sm ghost" data-p="ex-edit" data-id="${esc(e.id)}">Edit</button></div></li>`;
  };
  return `${top('Exams', up.length ? `${up.length} coming up` : 'Countdown and study plan', `<button type="button" class="btn sm primary" data-p="ex-new">${icon('plus')}Add exam</button>`)}
  <div class="pl-body">
    ${up.length ? `<ul class="pl-exams">${up.map(card).join('')}</ul>` : `<div class="pl-emptybox">${icon('grad')}<p><b>No exams yet.</b> Add one with its topics, and Kairos plans study sessions in your free time: a first pass for each topic, short reviews 1, 3, 7 and 14 days later, and a long final review the day before.</p><button type="button" class="btn primary" data-p="ex-new">${icon('plus')}Add an exam</button></div>`}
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
      <div class="ed-field"><label for="ex-per">Per day</label><select id="ex-per" name="perDay">${[1, 2, 3, 4].map(n => opt(n, `${n} max`, c.perDay || 2)).join('')}</select></div>
    </div>
    <div class="ed-field"><label for="ex-cal">Calendar</label><select id="ex-cal" name="cal">${calOpts.map(([id, name]) => opt(id, name, calSel)).join('')}</select></div>
    <p class="hint">Leave “Start studying” empty to begin three weeks before the exam (or today, if that is sooner). Sessions are tasks with a time, placed around your events. Reviews are half as long, and the final review is twice as long.</p>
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
  if (plan && daysLeft(saved.date) >= 1) return runPlan(saved.id);
  if (plan) toast('The exam is today or over, so there is nothing to plan.');
  else toast('Exam saved');
  EX.screen = 'list';
  renderExams();
}

function runPlan(id) {
  const exam = store.get(id);
  if (!exam) return;
  const res = planExam(exam);
  EX = { screen: 'plan', id, result: res };
  renderExams();
}

function planResultHtml() {
  const exam = store.get(EX.id);
  const r = EX.result;
  if (!exam || !r) { EX.screen = 'list'; return examListHtml(); }
  const s = r.sessions;
  const byDay = new Map();
  for (const x of s) { if (!byDay.has(x.date)) byDay.set(x.date, []); byDay.get(x.date).push(x); }
  const missing = r.unplaced.length;
  return `${top(`${esc(exam.exam.course)} study plan`, `exam ${dayName(exam.date)} · ${countdown(daysLeft(exam.date))}`)}
  <div class="pl-body">
    ${r.error ? `<p class="pl-lead">${esc(r.error)}</p>` : `<p class="pl-lead"><b>${plural(s.length, 'session')}</b> planned${s.length ? ` from ${D.fmtDay(s[0].date)} to ${D.fmtDay(s[s.length - 1].date)}` : ''}.${missing ? ` <span class="warn">${plural(missing, 'session')} did not fit, so try a longer window or more sessions per day.</span>` : ''}</p>`}
    <ol class="pl-plan">${[...byDay].map(([d, xs]) => `<li><b>${D.fmtDay(d)}</b><ul>${xs.map(x => `<li class="k-${x.kind}"><span>${fmtM(x.start)}</span>${esc(x.kind === 'final' ? 'Final review, all topics' : x.topic)}<small>${x.kind === 'review' ? `review ${x.step} · ` : x.kind === 'learn' ? 'first pass · ' : ''}${x.len} min</small></li>`).join('')}</ul></li>`).join('')}</ol>
  </div>
  <footer class="pl-foot"><button type="button" class="btn ghost" data-p="ex-undo">Undo plan</button><span class="grow"></span><button type="button" class="btn primary" data-p="ex-back">Done</button></footer>`;
}

function sessionsHtml() {
  const exam = store.get(EX.id);
  if (!exam) { EX.screen = 'list'; return examListHtml(); }
  const ss = sessionsOf(exam.id);
  const done = ss.filter(t => t.done).length;
  return `${top(`${esc(exam.exam.course)} sessions`, `${done} of ${ss.length} done · exam ${countdown(daysLeft(exam.date))}`)}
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
  for (const id of r.created) store.remove(id);
  for (const t of r.removed) store.restore(t);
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

// ================================================================ 15. voice quick add

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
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

let rec = null;
const speechLang = () => { const l = navigator.language || 'en-US'; return /^en/i.test(l) ? l : 'en-US'; };
const voiceError = code => ({
  'not-allowed': 'Microphone access is blocked. Allow it for this site in the browser settings.',
  'service-not-allowed': 'Speech recognition is turned off in this browser.',
  'no-speech': 'Didn’t hear anything. Try again a little closer to the mic.',
  network: 'Speech recognition needs an internet connection.',
  'audio-capture': 'No microphone found.',
}[code] || 'Voice input stopped. Try again.');

/** Listens once. onText(text) gets live results; onDone(text) runs when listening stops; onError(message) explains a failure. */
function listen(onText, onDone, onError = msg => toast(msg)) {
  if (!SR) { onError('Voice input isn’t available in this browser. Try Chrome or Safari.'); return false; }
  stopListening();
  const r = new SR();
  r.lang = speechLang(); r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
  let fin = '', mid = '', err = '';
  r.onresult = e => {
    fin = ''; mid = '';
    for (let i = 0; i < e.results.length; i++) { const res = e.results[i]; if (res.isFinal) fin += res[0].transcript; else mid += res[0].transcript; }
    onText(`${fin} ${mid}`.trim());
  };
  r.onerror = e => { err = e.error; };
  r.onend = () => {
    if (rec === r) rec = null;
    setVoiceUi(false);
    const text = `${fin || mid}`.trim();
    if (!text && err !== 'aborted') onError(voiceError(err || 'no-speech'));
    onDone(text);
  };
  try { r.start(); } catch { onError('Couldn’t start the microphone.'); return false; }
  rec = r;
  setVoiceUi(true);
  return true;
}
function stopListening() { if (rec) { try { rec.stop(); } catch { /* already stopped */ } } }

function micButton(cls) { return SR ? `<button type="button" class="plus-mic ${cls}" data-mic="${cls}" aria-label="Speak" title="Speak (V)">${icon('mic')}</button>` : ''; }

function setVoiceUi(on) {
  document.querySelectorAll('.plus-mic').forEach(b => b.classList.toggle('on', on && b.dataset.live === '1'));
  if (!on) document.querySelectorAll('.plus-mic').forEach(b => delete b.dataset.live);
  const ov = document.getElementById('plus-listen');
  if (ov && !on) ov.remove();
}

/** Speaks into an input that already has its own live preview (top bar or the quick-add sheet). */
function speakInto(input, btn) {
  if (rec) { stopListening(); return; }
  if (btn) btn.dataset.live = '1';
  // inside the quick-add sheet a toast would sit under the dialog, so the message goes into the sheet
  const sheet = input.closest('dialog');
  const pv = sheet && sheet.querySelector('#qa-preview');
  const onError = msg => { if (pv) pv.innerHTML = `<p class="hint qa-examples">${esc(msg)}</p>`; else toast(msg); };
  const ok = listen(text => {
    input.value = spoken(text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, text => {
    if (text) { input.value = spoken(text); input.dispatchEvent(new Event('input', { bubbles: true })); }
    input.focus();
  }, onError);
  if (ok && btn) btn.classList.add('on');
}

/** Speaks with a floating card, then opens quick add with the result to check before adding. */
function speakOverlay(hold = false) {
  if (rec) { stopListening(); return; }
  const ov = document.createElement('div');
  ov.id = 'plus-listen';
  ov.className = 'plus-listen';
  ov.setAttribute('role', 'status');
  ov.innerHTML = `<span class="pl-mic-big">${icon('mic')}</span><div><b>Listening…</b><small id="plus-heard">${hold ? 'Release when you’re done.' : 'Say it like you’d type it: “Lunch tomorrow 12:30 at Mensa”.'}</small></div><button type="button" class="ib sm" aria-label="Stop">${icon('x')}</button>`;
  ov.querySelector('button').addEventListener('click', stopListening);
  document.body.appendChild(ov);
  const base = selectedDate();
  const ok = listen(text => {
    const h = document.getElementById('plus-heard');
    if (h) h.textContent = text;
  }, text => {
    if (text) openQuickAdd({ baseDate: base, text: spoken(text) });
  });
  if (!ok) ov.remove();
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
  // hold the + button to speak
  const fab = document.getElementById('fab');
  if (fab) {
    let timer = null, startedAt = 0, long = false;
    fab.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      long = false;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; long = true; startedAt = Date.now(); haptic(18); speakOverlay(true); }, 420);
    });
    const cancel = () => { clearTimeout(timer); timer = null; };
    fab.addEventListener('pointerup', () => { cancel(); if (long && rec && Date.now() - startedAt > 900) stopListening(); });
    fab.addEventListener('pointerleave', cancel);
    fab.addEventListener('pointercancel', cancel);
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
  else speakOverlay(false);
}

// ================================================================ entry points: top-bar button, sidebar cards, keys

const MENU = [
  ['briefing', 'sun', 'Morning briefing', 'B'],
  ['shutdown', 'moon', 'Close the day', 'E'],
  ['exams', 'grad', 'Exams and study plan', 'P'],
  ['activity', 'grid', 'Activity', 'H'],
  ['voice', 'mic', 'Speak to add', 'V'],
];

function ensureZap() {
  const host = document.getElementById('tb-right');
  if (!host || host.querySelector('.plus-zap')) return;
  const html = `<button type="button" class="ib plus-zap${shutdownDue() ? ' due' : ''}" aria-haspopup="menu" aria-label="Briefing, close the day, exams, activity" title="Briefing, close the day, exams, activity">${icon('zap')}</button>`;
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
  if (a === 'briefing') openBriefing();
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
      return `<li style="--c:${calColor(e.calendarId)}"><button type="button" data-pm="exams"><span class="t">${esc(e.exam.course || e.title)}</span><span class="n">${n === 0 ? 'today' : n === 1 ? 'tomorrow' : `${n} days`}</span>${ss.length ? `<i class="bar"><i style="width:${Math.round((done / ss.length) * 100)}%"></i></i>` : ''}</button></li>`;
    }).join('')}</ul></div>` : '';
  return `${ex}<div class="plus-card extra"><h4>Activity<small>${n20} done in 20 weeks</small></h4>
    <button type="button" class="plus-hmbtn" data-pm="activity" aria-label="Open activity">${heatmapHtml(20, { counts })}</button></div>`;
}

function actsHtml() {
  const label = { briefing: 'Briefing', shutdown: 'Close the day', exams: 'Exams', activity: 'Activity' };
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
  else if (a === 'sd-close') closeDay();
  else if (a === 'sd-undo') { const undo = LAST; closeDlg(); if (undo) { undo(); toast('Day reopened'); } updateZap(); }
  else if (a === 'sd-all') { for (const r of (SD && SD.rows) || []) setChoice(r.t.id, b.dataset.v === 'tomorrow' && r.t.repeat ? 'keep' : b.dataset.v); }
  else if (a === 'ex-new') { EX = { screen: 'form', id: null, result: null }; renderExams(); setTimeout(() => { const f = dlg().querySelector('#ex-course'); if (f) f.focus(); }, 30); }
  else if (a === 'ex-edit') { EX = { screen: 'form', id: b.dataset.id, result: null }; renderExams(); }
  else if (a === 'ex-back') { EX = { screen: 'list', id: null, result: null }; renderExams(); }
  else if (a === 'ex-save') saveExamForm(false);
  else if (a === 'ex-plan') runPlan(b.dataset.id);
  else if (a === 'ex-sessions') { EX = { screen: 'sessions', id: b.dataset.id, result: null }; renderExams(); }
  else if (a === 'ex-undo') undoPlan();
  else if (a === 'ex-delete') deleteExam(b.dataset.id);
}

function onDlgChange(e) {
  const t = e.target;
  if (t.dataset.pref) { P[t.dataset.pref] = t.checked; saveP(); updateZap(); }
  else if (t.id === 'sd-at' && D.isValidTime(t.value)) { P.shutdownAt = t.value; P.lastPrompt = ''; saveP(); updateZap(); }
}

function tick(id, date) {
  const t = store.get(id);
  if (!t) return;
  haptic();
  const before = clone(t);
  let done;
  if (t.repeat) {
    const dd = new Set(t.doneDates || []);
    done = !dd.has(date);
    if (done) dd.add(date); else dd.delete(date);
    store.upsert({ ...t, doneDates: [...dd].sort() });
  } else {
    done = !t.done;
    store.upsert({ ...t, done, doneAt: done ? Date.now() : null });
  }
  void before; void done;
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
.pl-plan ul li { display: flex; gap: 10px; align-items: baseline; padding: 6px 10px; border-radius: 9px; background: var(--surface-2); font-weight: 600; font-size: 14px; }
.pl-plan ul li span { width: 46px; flex: none; font-variant-numeric: tabular-nums; color: var(--muted); font-weight: 650; }
.pl-plan ul li small { margin-left: auto; color: var(--faint); font-weight: 500; font-size: 12px; white-space: nowrap; }
.pl-plan li.k-final { background: color-mix(in srgb, var(--accent) 12%, var(--surface-2)); }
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
.hm-scroll > * { width: max-content; padding-right: 3px; } /* room for the outline of the last column when scrolled to the end */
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
.plus-listen > div { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.plus-listen small { opacity: .75; font-size: 13.5px; overflow-wrap: anywhere; }
.plus-listen .ib { color: inherit; }
.pl-mic-big { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: var(--danger); color: #fff; flex: none; animation: plus-pulse 1.2s infinite; }
@keyframes plus-pulse { 0% { box-shadow: 0 0 0 0 rgb(209 41 28 / .5); } 70% { box-shadow: 0 0 0 12px rgb(209 41 28 / 0); } 100% { box-shadow: 0 0 0 0 rgb(209 41 28 / 0); } }
#fab { -webkit-touch-callout: none; user-select: none; -webkit-user-select: none; }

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
@media (max-width: 699px) {
  .plus-dlg, .plus-dlg.wide { width: 100vw; }
  .pl-stats b { font-size: 18px; }
  .sd-row { flex-wrap: wrap; }
  .sd-seg { width: 100%; }
  .sd-seg button { flex: 1; }
  .plus-menu { left: 8px; right: 8px !important; }
  .plus-listen { bottom: calc(140px + env(safe-area-inset-bottom)); }
}
@media (prefers-reduced-motion: reduce) { .plus-mic.on, .pl-mic-big, .plus-menu, .plus-listen { animation: none; } }
`;

// ================================================================ start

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
  ensureZap();
  ensureSidebar();
  initVoice();

  document.addEventListener('click', e => {
    const z = e.target.closest('.plus-zap');
    if (z) { toggleMenu(z); return; }
    const item = e.target.closest('[data-pm]');
    if (item) { runAction(item.dataset.pm); return; }
    const m = document.getElementById('plus-menu');
    if (m && !e.target.closest('#plus-menu')) m.remove();
  });
  document.addEventListener('keydown', e => {
    const m = document.getElementById('plus-menu');
    if (e.key === 'Escape' && m) { m.remove(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if ([...document.querySelectorAll('dialog[open]')].some(x => x.id !== 'display')) return;
    if (t && t.closest && t.closest('.leaflet-container')) return;
    const a = { b: 'briefing', e: 'shutdown', p: 'exams', h: 'activity', v: 'voice' }[e.key.toLowerCase()];
    if (!a) return;
    e.preventDefault();
    runAction(a);
  });

  // once a day: the briefing when the app first opens (not on the very first launch), the shutdown reminder in the evening
  const hadData = store.items().length > 0;
  setTimeout(() => { if (hadData) maybeBriefing(); eveningCheck(); }, 1200);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => { maybeBriefing(); eveningCheck(); }, 600); });
  setInterval(() => { if (!document.hidden) eveningCheck(); }, 60000);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
}
