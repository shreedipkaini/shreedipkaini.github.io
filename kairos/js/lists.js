// Tasks page and Notes page.
import { store, PALETTE } from './store.js';
import * as D from './dates.js';
import { occurrenceDates } from './recur.js';
import { esc, icon, calColor } from './ui.js';
import { renderMarkdown, plainPreview } from './markdown.js';

export const listState = { taskList: '', showCompleted: false, noteQuery: '' };

/** For repeating tasks: the first open occurrence from 30 days ago on (null when none is left). */
export function taskDue(t, today = D.today()) {
  if (!t.date) return { date: null, done: !!t.done };
  if (!t.repeat) return { date: t.date, done: !!t.done };
  const done = new Set(t.doneDates || []);
  const from = D.addDays(today, -30) > t.date ? D.addDays(today, -30) : t.date;
  const next = occurrenceDates({ ...t, endDate: t.date }, from, D.addDays(today, 800)).find(d => !done.has(d));
  return next ? { date: next, done: false } : { date: null, done: true, finished: true };
}

function dueLabel(date, start, today, p) {
  if (!date) return '';
  const diff = D.diffDays(today, date);
  let s;
  if (diff < 0) s = diff === -1 ? 'Yesterday' : `${-diff} days ago`;
  else if (diff === 0) s = 'Today';
  else if (diff === 1) s = 'Tomorrow';
  else if (diff < 7) s = D.DAYS[D.weekday(date)];
  else s = D.fmtDay(date, { year: D.parseYmd(today).y });
  return start ? `${s} ${D.fmtTime(start, p.h12)}` : s;
}

function taskRow(t, due, today, p) {
  const cl = t.checklist || [];
  const late = due.date && due.date < today && !due.done;
  const meta = [];
  if (due.date) meta.push(`<span class="due${late ? ' late' : ''}">${icon('calendar')}${esc(dueLabel(due.date, t.start, today, p))}</span>`);
  if (t.repeat) meta.push(`<span class="mini">${icon('repeat')}</span>`);
  if (cl.length) meta.push(`<span class="mini">${icon('tasks')}${cl.filter(c => c.done).length}/${cl.length}</span>`);
  if ((t.location || '').trim()) meta.push(`<span class="mini loc">${icon('pin')}<span>${esc(t.location)}</span></span>`);
  const cal = store.calendar(t.calendarId);
  meta.push(`<span class="mini cal" style="--c:${PALETTE[cal.color] || cal.color}"><i></i>${esc(cal.name)}</span>`);
  const key = `${t.id}@${due.date || ''}`;
  return `<li class="trow${due.done ? ' done' : ''}${t.priority ? ' p' + t.priority : ''}" style="--c:${calColor(t.calendarId)}">
    <button type="button" class="box" data-act="toggle-task" data-key="${esc(key)}" role="checkbox" aria-checked="${due.done}" aria-label="Done: ${esc(t.title)}">${icon('check')}</button>
    <button type="button" class="trow-main" data-act="open" data-key="${esc(key)}">
      <span class="trow-title">${t.priority ? `<span class="prio p${t.priority}">${'!'.repeat(t.priority)}</span>` : ''}${esc(t.title)}</span>
      <span class="trow-meta">${meta.join('')}</span>
      ${t.notes ? `<span class="det">${esc(plainPreview(t.notes, 140))}</span>` : ''}
    </button></li>`;
}

export function renderTasks(p) {
  const today = D.today();
  const all = store.items('task');
  const lists = store.calendars();
  const tasks = listState.taskList ? all.filter(t => t.calendarId === listState.taskList) : all;
  const groups = { overdue: [], today: [], tomorrow: [], week: [], later: [], none: [], done: [] };
  for (const t of tasks) {
    const due = taskDue(t, today);
    if (due.done) { groups.done.push([t, due]); continue; }
    if (!due.date) { groups.none.push([t, due]); continue; }
    const diff = D.diffDays(today, due.date);
    if (diff < 0) groups.overdue.push([t, due]);
    else if (diff === 0) groups.today.push([t, due]);
    else if (diff === 1) groups.tomorrow.push([t, due]);
    else if (diff <= 7) groups.week.push([t, due]);
    else groups.later.push([t, due]);
  }
  const sorter = ([a, da], [b, db]) => String(da.date || '').localeCompare(String(db.date || '')) || String(a.start || '99').localeCompare(String(b.start || '99')) || (b.priority || 0) - (a.priority || 0) || a.title.localeCompare(b.title);
  for (const k of Object.keys(groups)) groups[k].sort(sorter);
  groups.done.sort(([a], [b]) => (b.doneAt || b.updatedAt || 0) - (a.doneAt || a.updatedAt || 0));
  const sec = (k, title) => groups[k].length ? `<section class="tsec ${k}"><h3>${title}<span class="count">${groups[k].length}</span></h3><ul class="tlist">${groups[k].map(([t, d]) => taskRow(t, d, today, p)).join('')}</ul></section>` : '';
  const open = groups.overdue.length + groups.today.length + groups.tomorrow.length + groups.week.length + groups.later.length + groups.none.length;
  const chips = `<div class="filters" role="tablist" aria-label="Lists">
    <button type="button" class="fchip${!listState.taskList ? ' on' : ''}" data-act="task-list" data-id="">All</button>
    ${lists.map(c => `<button type="button" class="fchip${listState.taskList === c.id ? ' on' : ''}" style="--c:${PALETTE[c.color] || c.color}" data-act="task-list" data-id="${c.id}"><i></i>${esc(c.name)}</button>`).join('')}</div>`;
  return `<div class="page tasks-page">
    <form class="inline-add" data-form="task-add"><span class="box ghost">${icon('plus')}</span><input name="q" autocomplete="off" enterkeyhint="done" placeholder="Add a task… try “submit sheet fri !!”" aria-label="New task"></form>
    ${chips}
    ${open ? '' : `<p class="empty big">${groups.done.length ? 'All done.' : 'No tasks yet.'}<span class="hint"> Type above and press Enter. Dates like “fri” or “tomorrow 9am” become due dates.</span></p>`}
    ${sec('overdue', 'Overdue')}${sec('today', 'Today')}${sec('tomorrow', 'Tomorrow')}${sec('week', 'Next 7 days')}${sec('later', 'Later')}${sec('none', 'Someday')}
    ${groups.done.length ? `<section class="tsec done-sec"><h3><button type="button" class="linkish" data-act="toggle-completed" aria-expanded="${listState.showCompleted}">${icon(listState.showCompleted ? 'chevron-down' : 'chevron-right')}Completed<span class="count">${groups.done.length}</span></button></h3>
      ${listState.showCompleted ? `<ul class="tlist">${groups.done.slice(0, 200).map(([t, d]) => taskRow(t, d, today, p)).join('')}</ul>` : ''}</section>` : ''}
  </div>`;
}

// ---------------------------------------------------------------- notes

const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function noteCard(n, p) {
  const date = n.date ? `<span class="due">${icon('calendar')}${esc(D.fmtDay(n.date, { year: D.parseYmd(D.today()).y }))}</span>` : '';
  const edited = new Date(n.updatedAt || n.createdAt || Date.now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `<article class="ncard${n.pinned ? ' pinned' : ''}" style="--c:${calColor(n.calendarId)}" data-act="open" data-key="${esc(n.id)}@${esc(n.date || '')}" tabindex="0" role="button" aria-label="${esc(n.title || 'Note')}">
    <h4>${n.pinned ? icon('pinned', 'pin-ic') : ''}${esc(n.title || plainPreview(n.body, 48) || 'Untitled note')}</h4>
    ${n.body ? `<div class="md det nbody">${renderMarkdown(n.body)}</div>` : ''}
    <footer>${date}<span class="faint">Edited ${edited}</span></footer>
  </article>`;
}

export function renderNotesList(p) {
  const q = fold(listState.noteQuery.trim());
  const notes = store.items('note').filter(n => !q || fold(`${n.title} ${n.body}`).includes(q))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
  if (!notes.length) return q ? `<p class="empty big">No notes match “${esc(listState.noteQuery)}”.</p>` : `<p class="empty big">No notes yet.<span class="hint"> Notes can hold lists, checklists and links. Give one a date to see it on the calendar.</span></p>`;
  const pinned = notes.filter(n => n.pinned), rest = notes.filter(n => !n.pinned);
  return `${pinned.length ? `<h3 class="nsec">Pinned</h3><div class="ngrid">${pinned.map(n => noteCard(n, p)).join('')}</div>` : ''}
    ${rest.length ? `${pinned.length ? '<h3 class="nsec">Others</h3>' : ''}<div class="ngrid">${rest.map(n => noteCard(n, p)).join('')}</div>` : ''}`;
}

export function renderNotes(p) {
  return `<div class="page notes-page">
    <div class="notes-bar"><label class="search-field">${icon('search')}<input type="search" id="note-filter" value="${esc(listState.noteQuery)}" placeholder="Search notes" aria-label="Search notes" autocomplete="off"></label>
    <button type="button" class="btn primary" data-act="new" data-type="note">${icon('plus')}New note</button></div>
    <div id="notes-list">${renderNotesList(p)}</div>
  </div>`;
}
