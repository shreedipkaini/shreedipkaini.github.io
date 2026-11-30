// App shell: navigation, top bar, sidebar, gestures, keyboard, drag and drop, reminders, sync triggers.
import { store, ACCENTS, PALETTE } from './store.js';
import * as D from './dates.js';
import * as Cal from './calendar.js';
import { renderTasks, renderNotes, renderNotesList, listState, taskDue } from './lists.js';
import { renderSettings, bindSettings, updateSyncBlock, tumPack } from './settings.js';
import { openEditor, initEditor, openQuickAdd, quickSave, applyResult, parseFor, itemFromParse, previewHtml } from './editor.js';
import { editOccurrence } from './series.js';
import { openSearch, initSearch } from './search.js';
import { runSync, scheduleSync, status as syncStatus, onStatus, initSyncStatus } from './sync.js';
import { SPRITE } from './icons.js';
import { $, $$, esc, icon, toast, ask, haptic, isPhone, calColor } from './ui.js';
import { toggleChecklistLine } from './markdown.js';
import * as MapPage from './map.js';
import { updatePack } from './starter.js';
import { initCalendarFeed } from './applecal.js';

const app = {
  page: store.prefs.page || 'calendar',
  view: store.prefs.view || 'month',
  date: D.today(),
  selected: D.today(),
  mini: D.today(),
  drawer: false,
};
const PAGES = [['calendar', 'Calendar', 'calendar'], ['tasks', 'Tasks', 'tasks'], ['notes', 'Notes', 'note'], ['map', 'Map', 'map'], ['settings', 'Settings', 'settings']];
const view = () => $('#view');
const splitKey = k => { const i = String(k).lastIndexOf('@'); return i < 0 ? [k, ''] : [k.slice(0, i), k.slice(i + 1)]; };
const dated = () => app.page === 'calendar' || app.page === 'map';
/** Previous / next period: the calendar view's step, or a day (week) on the map. */
const stepDate = dir => (app.page === 'map' ? D.addDays(app.date, (store.prefs.mapRange === 'week' ? 7 : 1) * dir) : Cal.step(app.view, app.date, dir));
const openKey = key => { const [id, date] = splitKey(key); openEditor({ id, occurrence: date || null }); };

// ---------------------------------------------------------------- theme & prefs
function applyPrefs() {
  const p = store.prefs, root = document.documentElement;
  if (p.theme === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', p.theme);
  root.style.setProperty('--accent', ACCENTS[p.accent] || ACCENTS.vermilion);
  root.classList.toggle('compact', p.density === 'compact');
  root.classList.toggle('minimal', !!p.minimal);
  root.classList.toggle('nodetails', !p.showDetails);
  root.classList.toggle('sb-collapsed', !!p.collapsedSidebar);
  const dark = p.theme === 'dark' || (p.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  for (const m of $$('meta[name="theme-color"]')) m.setAttribute('content', dark ? '#0f1115' : '#f5f6f8');
}

// ---------------------------------------------------------------- shell
function renderSidebar() {
  const p = store.prefs;
  const cals = store.calendars();
  const hidden = new Set(p.hiddenCalendars);
  const today = D.today();
  const nx = Cal.upNext(p);
  const due = store.items('task').map(t => [t, taskDue(t, today)]).filter(([, d]) => !d.done && d.date && d.date <= today)
    .sort((a, b) => a[1].date.localeCompare(b[1].date) || (b[0].priority || 0) - (a[0].priority || 0)).slice(0, 5);
  $('#sidebar').innerHTML = `
    <div class="sb-brand"><span class="logo" aria-hidden="true"></span><b>Kairos</b><button type="button" class="ib sm sb-close" data-act="drawer" aria-label="Close menu">${icon('x')}</button></div>
    <nav class="sb-nav" aria-label="Pages">${PAGES.map(([id, label, ic]) => `<button type="button" class="${app.page === id ? 'on' : ''}" data-act="page" data-page="${id}" aria-current="${app.page === id ? 'page' : 'false'}">${icon(ic)}<span>${label}</span></button>`).join('')}</nav>
    ${Cal.renderMini(app.mini, dated() ? app.selected : today, p)}
    ${nx ? `<button type="button" class="upnext extra" style="--c:${nx.o.color}" data-act="open" data-key="${esc(nx.o.key)}"><small>${esc(nx.label)}</small><b>${esc(nx.o.title)}</b>${nx.o.item.location ? `<span class="det">${icon('pin')}${esc(nx.o.item.location)}</span>` : ''}</button>` : ''}
    ${due.length ? `<div class="sb-tasks extra"><h4>Due</h4><ul>${due.map(([t, d]) => `<li class="${d.date < today ? 'late' : ''}" style="--c:${calColor(t.calendarId)}"><button type="button" class="box" data-act="toggle-task" data-key="${esc(t.id)}@${d.date}" role="checkbox" aria-checked="false" aria-label="Done: ${esc(t.title)}">${icon('check')}</button><button type="button" class="t" data-act="open" data-key="${esc(t.id)}@${d.date}">${esc(t.title)}</button></li>`).join('')}</ul></div>` : ''}
    <div class="sb-cals"><h4>Calendars<button type="button" class="ib sm" data-act="page" data-page="settings" data-anchor="set-cals" aria-label="Manage calendars">${icon('sliders')}</button></h4>
      <ul>${cals.map(c => `<li><label style="--c:${PALETTE[c.color] || c.color}"><input type="checkbox" data-act-change="cal-vis" data-id="${c.id}"${hidden.has(c.id) ? '' : ' checked'}><i class="cb"></i><span>${esc(c.name)}</span></label></li>`).join('')}</ul></div>
    <p class="sb-foot hint">Press <kbd>N</kbd> to add anything, <kbd>/</kbd> to search.</p>`;
}

function syncButton() {
  const s = syncStatus.state;
  const name = s === 'off' ? 'cloud-off' : s === 'ok' || s === 'idle' ? 'cloud-ok' : s === 'syncing' ? 'refresh' : 'cloud';
  const label = { off: 'Sync is off. Set it up in Settings', ok: 'Synced with GitHub', idle: 'Connected to GitHub', pending: 'Changes waiting to sync', syncing: 'Syncing…', offline: 'Offline', error: 'Sync problem', auth: 'Sync token problem' }[s] || 'Sync';
  return `<button type="button" class="ib sync-btn s-${s}" data-act="sync" aria-label="${label}" title="${esc(syncStatus.message || label)}">${icon(name, s === 'syncing' ? 'spin' : '')}</button>`;
}

function renderTopbar() {
  const p = store.prefs;
  const cal = app.page === 'calendar';
  const title = cal ? Cal.viewTitle(app.view, app.date, p) : PAGES.find(x => x[0] === app.page)[1];
  const seg = (short) => `<div class="seg views" role="tablist" aria-label="Calendar view">${Cal.VIEWS.map(v => `<button type="button" role="tab" aria-selected="${app.view === v.id}" class="${app.view === v.id ? 'on' : ''}" data-act="view" data-view="${v.id}">${short ? v.label.replace('3 Days', '3D') : v.label}</button>`).join('')}</div>`;
  $('#tb-left').innerHTML = `<button type="button" class="ib menu-btn" data-act="drawer" aria-label="Menu">${icon('menu')}</button>
    <button type="button" class="ib sb-toggle" data-act="collapse" aria-label="${p.collapsedSidebar ? 'Show' : 'Hide'} sidebar">${icon('sidebar')}</button>
    <h1 class="title">${esc(title)}</h1>
    ${cal ? `<span class="navbtns"><button type="button" class="ib" data-act="prev" aria-label="Previous">${icon('chevron-left')}</button><button type="button" class="btn sm today-btn" data-act="today">Today</button><button type="button" class="ib" data-act="next" aria-label="Next">${icon('chevron-right')}</button></span>` : ''}`;
  $('#tb-right').innerHTML = `${cal ? seg(false) : ''}
    <button type="button" class="ib eye-btn${p.showDetails ? '' : ' off'}" data-act="eye" aria-pressed="${!p.showDetails}" aria-label="${p.showDetails ? 'Hide details' : 'Show details'}" title="${p.showDetails ? 'Hide details (.)' : 'Show details (.)'}">${icon(p.showDetails ? 'eye' : 'eye-off')}</button>
    <button type="button" class="ib" data-act="display" aria-label="Display options" title="Display options">${icon('sliders')}</button>
    <button type="button" class="ib" data-act="search" aria-label="Search" title="Search (/)">${icon('search')}</button>
    ${syncButton()}`;
  $('#subbar').innerHTML = cal ? `<button type="button" class="ib" data-act="prev" aria-label="Previous">${icon('chevron-left')}</button>${seg(true)}<button type="button" class="ib" data-act="next" aria-label="Next">${icon('chevron-right')}</button><button type="button" class="btn sm" data-act="today">Today</button>` : '';
  $('#subbar').hidden = !cal;
  $('#tabbar').innerHTML = PAGES.map(([id, label, ic]) => `<button type="button" class="${app.page === id ? 'on' : ''}" data-act="page" data-page="${id}" aria-current="${app.page === id ? 'page' : 'false'}">${icon(ic)}<span>${label}</span></button>`).join('');
  document.body.dataset.page = app.page;
  const qa = $('#tb-qa-input');
  if (qa) qa.placeholder = app.page === 'tasks' ? 'Add a task…  e.g. “submit sheet fri !!”' : app.page === 'notes' ? 'Add a note…' : 'Add anything…  e.g. “Lunch tomorrow 12:30 @Mensa”';
}

// ---------------------------------------------------------------- page rendering
let lastCtx = '';
const gridScroll = {};

function renderPage() {
  const p = store.prefs;
  const v = view();
  if (app.page === 'map') {
    if (v.dataset.view !== 'map') { v.innerHTML = ''; v.scrollTop = 0; }
    v.dataset.view = 'map';
    lastCtx = `map|${app.date}`;
    MapPage.show(v, { date: app.date, openItem: openKey, setDate: d => setDate(d) });
    return;
  }
  MapPage.leave();
  const ctx = `${app.page}|${app.view}|${app.date}`;
  const keepScroll = ctx === lastCtx;
  const prevTop = v.scrollTop;
  const tg = $('#tg-scroll');
  if (tg) gridScroll[lastCtx.split('|').slice(0, 2).join('|')] = tg.scrollTop;
  let html = '';
  if (app.page === 'calendar') {
    if (app.view === 'month') html = Cal.renderMonth(app.date, app.selected, p);
    else if (app.view === 'agenda') html = Cal.renderAgenda(app.date, p);
    else html = Cal.renderGrid(app.view, app.date, p);
  } else if (app.page === 'tasks') html = renderTasks(p);
  else if (app.page === 'notes') html = renderNotes(p);
  else html = renderSettings(p);
  v.innerHTML = html;
  v.dataset.view = app.page === 'calendar' ? app.view : app.page;
  if (keepScroll) v.scrollTop = prevTop; else v.scrollTop = 0;
  const g = $('#tg-scroll');
  if (g) {
    const H = Cal.hourHeight(p);
    const key = `${app.page}|${app.view}`;
    const nowM = D.nowMinutes();
    const showsToday = Cal.rangeFor(app.view, app.date, p).days.includes(D.today());
    const target = gridScroll[key] !== undefined && keepScroll ? gridScroll[key]
      : showsToday && nowM / 60 > p.dayStart + 4 ? Math.max(0, (nowM / 60 - 2) * H) : Math.max(0, p.dayStart * H - 14);
    g.scrollTop = target;
  }
  lastCtx = ctx;
  if (refocus) { const el = $(refocus); refocus = null; el && el.focus(); }
}

let refocus = null;
let pending = false;
function render() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; applyPrefs(); renderTopbar(); renderSidebar(); renderPage(); });
}

function go(page, anchor) {
  app.page = page;
  app.drawer = false;
  document.body.classList.remove('drawer-open');
  store.setPrefs({ page }, true);
  render();
  if (anchor) setTimeout(() => { const el = document.getElementById(anchor); el && el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 80);
}

function setView(v) { app.view = v; store.setPrefs({ view: v }, true); render(); }
function setDate(d, sel = true) { app.date = d; if (sel) app.selected = d; app.mini = d; render(); }

// ---------------------------------------------------------------- tasks
function toggleTask(key) {
  const [id, date] = splitKey(key);
  const t = store.get(id);
  if (!t) return;
  haptic();
  if (t.repeat && date) {
    const dd = new Set(t.doneDates || []);
    const was = dd.has(date);
    if (was) dd.delete(date); else dd.add(date);
    store.upsert({ ...t, doneDates: [...dd].sort() });
    if (!was) toast(`Done for ${D.relDay(date, D.today()).toLowerCase()}`, { action: 'Undo', onAction: () => { const x = store.get(id); if (x) store.upsert({ ...x, doneDates: (x.doneDates || []).filter(d => d !== date) }); } });
    return;
  }
  const done = !t.done;
  store.upsert({ ...t, done, doneAt: done ? Date.now() : null });
  if (done) toast(`Completed “${t.title}”`, { action: 'Undo', onAction: () => { const x = store.get(id); if (x) store.upsert({ ...x, done: false, doneAt: null }); } });
}

// ---------------------------------------------------------------- display popover
function openDisplay(btn) {
  const p = store.prefs;
  const dlg = $('#display');
  const row = (k, label) => `<label class="toggle"><span class="tg-text"><b>${label}</b></span><input type="checkbox" data-disp="${k}"${p[k] ? ' checked' : ''}><i class="sw"></i></label>`;
  dlg.innerHTML = `<div class="disp"><h3>Show</h3>
    ${row('showDetails', 'Details (places, notes)')}${row('showTasks', 'Tasks on calendar')}${row('showNotes', 'Notes on calendar')}${row('showDone', 'Completed tasks')}${row('showWeekends', 'Weekends in week view')}${row('weekNumbers', 'Week numbers')}${row('minimal', 'Minimal interface')}
    <div class="seg disp-density"><button type="button" class="${p.density !== 'compact' ? 'on' : ''}" data-disp-density="comfortable">Comfortable</button><button type="button" class="${p.density === 'compact' ? 'on' : ''}" data-disp-density="compact">Compact</button></div></div>`;
  const r = btn.getBoundingClientRect();
  dlg.style.top = `${Math.round(r.bottom + 6)}px`;
  dlg.style.right = `${Math.max(8, Math.round(innerWidth - r.right))}px`;
  if (dlg.open) dlg.close(); else dlg.show();
}

// ---------------------------------------------------------------- clicks
let suppressClick = 0;
async function onClick(e) {
  if (Date.now() < suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
  const disp = $('#display');
  if (disp.open && !e.target.closest('#display') && !e.target.closest('[data-act="display"]')) disp.close();
  const qaPop = $('#tb-qa-pop');
  if (qaPop && !e.target.closest('#tb-qa')) qaPop.hidden = true;

  // note checklists inside note cards
  const cb = e.target.closest('.ncard input[data-line]');
  if (cb) {
    e.stopPropagation();
    const [id] = splitKey(cb.closest('.ncard').dataset.key);
    const n = store.get(id);
    if (n) store.upsert({ ...n, body: toggleChecklistLine(n.body, +cb.dataset.line) });
    return;
  }
  if (e.target.closest('.ncard a')) return;

  const el = e.target.closest('[data-act]');
  if (!el) return;
  const a = el.dataset.act;
  switch (a) {
    case 'page': go(el.dataset.page, el.dataset.anchor); break;
    case 'view': setView(el.dataset.view); break;
    case 'prev': setDate(stepDate(-1)); break;
    case 'next': setDate(stepDate(1)); break;
    case 'today': setDate(D.today()); break;
    case 'select-day': {
      if (e.target.closest('.chip, .more, .num, .madd')) break;
      app.selected = el.dataset.date;
      if (el.classList.contains('out')) app.date = el.dataset.date;
      render();
      break;
    }
    case 'goto-day': app.selected = el.dataset.date; app.date = el.dataset.date; app.mini = el.dataset.date; setView('day'); break;
    case 'new-on': openEditor({ type: 'event', draft: { date: el.dataset.date } }); break;
    case 'new': openEditor({ type: el.dataset.type || 'event', draft: { date: el.dataset.type === 'event' ? app.selected : null } }); break;
    case 'open': {
      e.preventDefault();
      const [id, date] = splitKey(el.dataset.key);
      openEditor({ id, occurrence: date || null });
      break;
    }
    case 'toggle-task': e.stopPropagation(); toggleTask(el.dataset.key); break;
    case 'slot': {
      if (e.target !== el) break;
      const H = Cal.hourHeight(store.prefs);
      const y = e.clientY - el.getBoundingClientRect().top;
      const m = Math.max(0, Math.min(23 * 60 + 30, Math.floor((y / H) * 2) * 30));
      openEditor({ type: 'event', draft: { date: el.dataset.date, start: D.fromMin(m) } });
      break;
    }
    case 'mini-pick': app.mini = el.dataset.date; if (!dated()) { app.page = 'calendar'; store.setPrefs({ page: 'calendar' }, true); } setDate(el.dataset.date); closeDrawer(); break;
    case 'mini-step': app.mini = D.addMonths(D.startOfMonth(app.mini), +el.dataset.dir); renderSidebar(); break;
    case 'agenda-more': Cal.state.agendaDays = Math.min(365, Cal.state.agendaDays + 28); render(); break;
    case 'task-list': listState.taskList = el.dataset.id; render(); break;
    case 'toggle-completed': listState.showCompleted = !listState.showCompleted; render(); break;
    case 'eye': store.setPrefs({ showDetails: !store.prefs.showDetails }); toast(store.prefs.showDetails ? 'Details shown' : 'Details hidden', { timeout: 1600 }); break;
    case 'display': openDisplay(el); break;
    case 'search': openSearch(); break;
    case 'sync': if (store.sync && store.sync.token) runSync(); else go('settings', 'set-sync'); break;
    case 'drawer': toggleDrawer(); break;
    case 'collapse': store.setPrefs({ collapsedSidebar: !store.prefs.collapsedSidebar }); break;
    case 'fab': openQuickAdd({ baseDate: dated() ? app.selected : null, defaultType: app.page === 'tasks' ? 'task' : app.page === 'notes' ? 'note' : 'auto' }); break;
    case 'welcome-tum': $('#ask').close(); tumPack(); break;
    case 'welcome-sync': $('#ask').close(); go('settings', 'set-sync'); break;
    default: break;
  }
}

function toggleDrawer() { app.drawer = !app.drawer; document.body.classList.toggle('drawer-open', app.drawer); }
function closeDrawer() { app.drawer = false; document.body.classList.remove('drawer-open'); }

function onChange(e) {
  const t = e.target;
  if (t.dataset.actChange === 'cal-vis') {
    const hidden = new Set(store.prefs.hiddenCalendars);
    if (t.checked) hidden.delete(t.dataset.id); else hidden.add(t.dataset.id);
    store.setPrefs({ hiddenCalendars: [...hidden] });
  }
  if (t.dataset.disp) store.setPrefs({ [t.dataset.disp]: t.checked });
}

// ---------------------------------------------------------------- top-bar quick add (laptop / tablet)
let qaForced = null;
function updateTopQa() {
  const inp = $('#tb-qa-input'), pop = $('#tb-qa-pop');
  const text = inp.value;
  if (!text.trim()) { pop.hidden = true; qaForced = null; return; }
  const item = itemFromParse(parseFor(text, { baseDate: dated() ? app.selected : null, forceType: qaForced || (app.page === 'tasks' ? 'task' : app.page === 'notes' ? 'note' : null) }));
  pop.innerHTML = `<div class="qa-title">${esc(item.title || 'Untitled')}</div><div class="pv-row">${previewHtml(item)}</div><p class="qa-keys hint"><kbd>Enter</kbd> add · <kbd>Shift</kbd>+<kbd>Enter</kbd> more options · <kbd>Esc</kbd> cancel</p>`;
  pop.hidden = false;
}

function initTopQa() {
  const form = $('#tb-qa'), inp = $('#tb-qa-input'), pop = $('#tb-qa-pop');
  inp.addEventListener('input', updateTopQa);
  inp.addEventListener('focus', updateTopQa);
  pop.addEventListener('mousedown', e => e.preventDefault());
  pop.addEventListener('click', e => { const b = e.target.closest('[data-qa-type]'); if (b) { qaForced = b.dataset.qaType; updateTopQa(); } });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Escape') { inp.value = ''; pop.hidden = true; inp.blur(); }
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      const item = itemFromParse(parseFor(inp.value, { baseDate: app.selected, forceType: qaForced }));
      inp.value = ''; pop.hidden = true; qaForced = null;
      openEditor({ type: item.type, draft: item });
    }
  });
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (!inp.value.trim()) return;
    const forced = qaForced || (app.page === 'tasks' ? 'task' : app.page === 'notes' ? 'note' : null);
    const saved = quickSave(inp.value, { baseDate: dated() ? app.selected : null, forceType: forced });
    inp.value = ''; pop.hidden = true; qaForced = null;
    if (app.page === 'calendar' && saved.date && saved.type !== 'note') {
      const { from, to } = Cal.rangeFor(app.view, app.date, store.prefs);
      if (saved.date < from || saved.date > to) { app.date = saved.date; app.selected = saved.date; render(); }
    }
  });
}

// ---------------------------------------------------------------- forms inside pages
function onSubmit(e) {
  const f = e.target;
  if (f.dataset.form === 'task-add') {
    e.preventDefault();
    const v = f.q.value.trim();
    if (!v) return;
    quickSave(v, { forceType: 'task' });
    refocus = '[data-form="task-add"] input';
  }
}

function onInput(e) {
  if (e.target.id === 'note-filter') { listState.noteQuery = e.target.value; $('#notes-list').innerHTML = renderNotesList(store.prefs); }
}

// ---------------------------------------------------------------- keyboard
function typing(t) { return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); }
function onKey(e) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); return; }
  if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey || $$('dialog[open]').some(d => d.id !== 'display')) return;
  if (e.target.closest && e.target.closest('.leaflet-container')) return; // arrows and +/- move the map there
  const k = e.key;
  const cal = app.page === 'calendar';
  const nav = dated();
  if (k === '/') { e.preventDefault(); openSearch(); }
  else if (k === 'n' || k === 'N') {
    e.preventDefault();
    const inp = $('#tb-qa-input');
    if (inp && inp.offsetParent) inp.focus();
    else openQuickAdd({ baseDate: nav ? app.selected : null, defaultType: app.page === 'tasks' ? 'task' : app.page === 'notes' ? 'note' : 'auto' });
  }
  else if (k === '.') store.setPrefs({ showDetails: !store.prefs.showDetails });
  else if (/^[1-9]$/.test(k) && +k <= PAGES.length) go(PAGES[+k - 1][0]);
  else if (nav && (k === 't' || k === 'T')) setDate(D.today());
  else if (nav && (k === 'ArrowLeft' || k === 'j')) setDate(stepDate(-1));
  else if (nav && (k === 'ArrowRight' || k === 'k')) setDate(stepDate(1));
  else if (cal) { const v = Cal.VIEWS.find(x => x.key === k.toLowerCase()); if (v) setView(v.id); }
  if (k === 'Escape') { closeDrawer(); const d = $('#display'); if (d.open) d.close(); }
}

// ---------------------------------------------------------------- swipe (phones)
function initSwipe() {
  let sx = 0, sy = 0, st = 0, ok = false;
  view().addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || drag) { ok = false; return; }
    ok = app.page === 'calendar' && !e.target.closest('.tg-scroll .blk');
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now();
  }, { passive: true });
  view().addEventListener('touchend', e => {
    if (!ok || drag) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (Date.now() - st < 600 && Math.abs(dx) > 70 && Math.abs(dy) < 45) setDate(Cal.step(app.view, app.date, dx < 0 ? 1 : -1));
  }, { passive: true });
}

// ---------------------------------------------------------------- drag in the time grid
let drag = null;
function cols() { return $$('.tg-col'); }

async function commitMove(key, date, start, end) {
  const [id, occ] = splitKey(key);
  const orig = store.get(id);
  if (!orig) return render();
  const before = JSON.parse(JSON.stringify(orig));
  const edited = { ...orig, date, endDate: date, start, end, allDay: false };
  if (orig.repeat) {
    const scope = await ask({ title: 'Move a repeating event', message: `Move “${orig.title}” to ${D.fmtDay(date)} ${start}?`, choices: [{ label: 'Only this date', value: 'one' }, { label: 'This and later dates', value: 'following' }, { label: 'All dates', value: 'all', tone: 'primary' }] });
    if (!scope) return render();
    const created = applyResult(editOccurrence(orig, edited, occ, scope));
    toast(`Moved to ${D.fmtDay(date)}, ${D.fmtTime(start, store.prefs.h12)}`, { action: 'Undo', onAction: () => { store.restore(before); for (const c of created) store.remove(c); } });
    return;
  }
  store.upsert(edited);
  toast(`Moved to ${D.fmtDay(date)}, ${D.fmtTime(start, store.prefs.h12)}`, { action: 'Undo', onAction: () => store.restore(before) });
}

function initDrag() {
  const v = view();
  v.addEventListener('pointerdown', e => {
    const h = e.target.closest('[data-drag]');
    if (!h || e.button > 0) return;
    const blk = h.closest('.blk');
    if (!blk || blk.classList.contains('cont') || blk.classList.contains('cont-next')) return;
    const [id] = splitKey(blk.dataset.key);
    const it = store.get(id);
    if (!it || it.type !== 'event') return;
    drag = {
      mode: h.dataset.drag, blk, key: blk.dataset.key, x0: e.clientX, y0: e.clientY, top0: parseFloat(blk.style.top), h0: parseFloat(blk.style.height),
      touch: e.pointerType === 'touch', active: false, H: Cal.hourHeight(store.prefs), dur: D.toMin(it.end) - D.toMin(it.start), col: blk.parentElement,
      start: D.toMin(it.start), end: D.toMin(it.end),
    };
    if (drag.touch) drag.timer = setTimeout(() => { if (drag) { begin(); haptic(15); } }, 380);
  });
  const begin = () => { drag.active = true; drag.blk.classList.add('dragging'); document.body.classList.add('is-dragging'); drag.blk.style.left = '1px'; drag.blk.style.width = 'calc(100% - 3px)'; };
  const cancel = () => { if (!drag) return; clearTimeout(drag.timer); if (drag.active) { document.body.classList.remove('is-dragging'); render(); } drag = null; };
  window.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.active) {
      if (drag.touch) { if (Math.hypot(dx, dy) > 8) { clearTimeout(drag.timer); drag = null; } return; }
      if (Math.hypot(dx, dy) < 5) return;
      begin();
    }
    e.preventDefault();
    const H = drag.H, snap = m => Math.round(m / 15) * 15;
    if (drag.mode === 'resize') {
      const end = Math.max(drag.start + 15, Math.min(1440, snap(drag.start + ((drag.h0 + 2 + dy) / H) * 60)));
      drag.end = end;
      drag.blk.style.height = `${((end - drag.start) * H) / 60 - 2}px`;
    } else {
      const over = cols().find(c => { const r = c.getBoundingClientRect(); return e.clientX >= r.left && e.clientX < r.right; });
      if (over && over !== drag.col) { over.appendChild(drag.blk); drag.col = over; }
      const start = Math.max(0, Math.min(1440 - drag.dur, snap(((drag.top0 - 1 + dy) / H) * 60)));
      drag.start = start; drag.end = start + drag.dur;
      drag.blk.style.top = `${(start * H) / 60 + 1}px`;
    }
    const tm = drag.blk.querySelector('.tm');
    if (tm) tm.textContent = D.fmtRange(D.fromMin(drag.start), D.fromMin(drag.end), store.prefs.h12);
  }, { passive: false });
  window.addEventListener('pointerup', () => {
    if (!drag) return;
    clearTimeout(drag.timer);
    if (!drag.active) { drag = null; return; }
    const d = drag; drag = null;
    document.body.classList.remove('is-dragging');
    suppressClick = Date.now() + 350;
    const [id, occ] = splitKey(d.key);
    const it = store.get(id);
    const date = d.col.dataset.date;
    if (!it || (date === occ && D.fromMin(d.start) === it.start && D.fromMin(d.end) === it.end)) { render(); return; }
    commitMove(d.key, date, D.fromMin(d.start), D.fromMin(d.end));
  });
  window.addEventListener('pointercancel', cancel);
  v.addEventListener('touchmove', e => { if (drag && drag.active) e.preventDefault(); }, { passive: false });
  v.addEventListener('contextmenu', e => { if (drag) e.preventDefault(); });

  // month view and all-day row: native drag and drop on desktop
  v.addEventListener('dragstart', e => {
    const c = e.target.closest('.chip.ev[data-key]');
    if (!c) return;
    e.dataTransfer.setData('text/kairos-key', c.dataset.key);
    e.dataTransfer.effectAllowed = 'move';
  });
  v.addEventListener('dragover', e => {
    const cell = e.target.closest('[data-drop]');
    if (!cell || !e.dataTransfer.types.includes('text/kairos-key')) return;
    e.preventDefault();
    $$('.drop-on').forEach(x => x !== cell && x.classList.remove('drop-on'));
    cell.classList.add('drop-on');
  });
  v.addEventListener('dragleave', e => { const cell = e.target.closest('[data-drop]'); if (cell && !cell.contains(e.relatedTarget)) cell.classList.remove('drop-on'); });
  v.addEventListener('drop', async e => {
    const cell = e.target.closest('[data-drop]');
    const key = e.dataTransfer.getData('text/kairos-key');
    $$('.drop-on').forEach(x => x.classList.remove('drop-on'));
    if (!cell || !key) return;
    e.preventDefault();
    const [id, occ] = splitKey(key);
    const it = store.get(id);
    const date = cell.dataset.drop;
    if (!it || date === occ) return;
    const span = D.diffDays(it.date, it.endDate || it.date);
    const edited = { ...it, date, endDate: D.addDays(date, span) };
    const before = JSON.parse(JSON.stringify(it));
    if (it.repeat) {
      const scope = await ask({ title: 'Move a repeating event', message: `Move “${it.title}” to ${D.fmtDay(date)}?`, choices: [{ label: 'Only this date', value: 'one' }, { label: 'This and later dates', value: 'following' }, { label: 'All dates', value: 'all', tone: 'primary' }] });
      if (!scope) return;
      const created = applyResult(editOccurrence(it, edited, occ, scope));
      toast(`Moved to ${D.fmtDay(date)}`, { action: 'Undo', onAction: () => { store.restore(before); for (const c of created) store.remove(c); } });
      return;
    }
    store.upsert(edited);
    toast(`Moved to ${D.fmtDay(date)}`, { action: 'Undo', onAction: () => store.restore(before) });
  });
}

// ---------------------------------------------------------------- reminders
function initReminders() {
  let fired;
  try { fired = new Set(JSON.parse(sessionStorage.getItem('kairos:fired') || '[]')); } catch { fired = new Set(); }
  setInterval(async () => {
    const mins = store.prefs.reminders;
    if (!mins) return;
    const today = D.today();
    const nowAbs = D.toDayNum(today) * 1440 + D.nowMinutes();
    const data = Cal.collect(today, D.addDays(today, 1), { ...store.prefs, showTasks: false, showNotes: false });
    for (const o of data.evs) {
      if (o.allDay) continue;
      const startAbs = D.toDayNum(o.date) * 1440 + D.toMin(o.start);
      if (startAbs - nowAbs <= mins && startAbs - nowAbs >= 0 && !fired.has(o.key)) {
        fired.add(o.key);
        try { sessionStorage.setItem('kairos:fired', JSON.stringify([...fired])); } catch { /* fine */ }
        const body = `${D.fmtTime(o.start, store.prefs.h12)}${o.item.location ? ' · ' + o.item.location : ''}`;
        let shown = false;
        try {
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
            if (reg) { await reg.showNotification(o.title, { body, tag: o.key, icon: 'icons/icon-192.png' }); shown = true; }
            else { new Notification(o.title, { body, tag: o.key }); shown = true; }
          }
        } catch { /* fall back to a toast */ }
        if (!shown || !document.hidden) toast(`${o.title} starts ${startAbs - nowAbs <= 0 ? 'now' : `in ${D.fmtDuration(startAbs - nowAbs)}`}`, { timeout: 9000 });
      }
    }
  }, 30000);
}

// ---------------------------------------------------------------- schedule updates
/** Brings a TUM schedule added before the 30 Nov 2026 update up to date (once; also after a sync). */
function runPackUpdate() {
  let res;
  try { res = updatePack(); } catch (e) { console.error(e); return; }
  if (!res) return;
  const list = res.notes.join(', ');
  toast(`Updated your TUM schedule: ${list.charAt(0).toUpperCase()}${list.slice(1)}.`, { action: 'Undo', onAction: () => res.undo(), timeout: 14000 });
}

// ---------------------------------------------------------------- welcome
function welcome() {
  if (store.prefs.onboarded) return;
  store.setPrefs({ onboarded: true }, true);
  if (store.items().length) return;
  const dlg = $('#ask');
  dlg.innerHTML = `<form method="dialog" class="ask-body welcome">
    <span class="logo big" aria-hidden="true"></span>
    <h2>Welcome to Kairos</h2>
    <p>Calendar, tasks and notes in one place. Type naturally: <code>QM2 tutorial fri 12-14 weekly</code> or <code>todo sheet 3 by mon !!</code>.</p>
    <div class="ask-choices">
      <button type="button" class="btn primary" data-act="welcome-tum">${icon('sparkle')}Add my TUM WiSe 2026/27 courses</button>
      <button type="button" class="btn" data-act="welcome-sync">${icon('cloud')}Set up sync across devices</button>
      <button class="btn ghost" value="cancel">Start empty</button>
    </div></form>`;
  dlg.showModal();
}

// ---------------------------------------------------------------- service worker
function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('./sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw && nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) toast('A new version is ready.', { action: 'Reload', onAction: () => location.reload(), timeout: 15000 });
      });
    });
  }).catch(() => { /* not available here (e.g. embedded preview) */ });
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch { /* optional */ }
}

// ---------------------------------------------------------------- boot
function boot() {
  document.body.insertAdjacentHTML('afterbegin', SPRITE);
  applyPrefs();
  initEditor();
  initSearch((it, date) => {
    if (it.type === 'event' && date) { app.page = 'calendar'; store.setPrefs({ page: 'calendar' }, true); app.date = date; app.selected = date; app.mini = date; render(); }
    openEditor({ id: it.id, occurrence: it.type === 'event' ? date : null });
  });
  initTopQa();
  document.addEventListener('click', onClick);
  document.addEventListener('dblclick', e => {
    const cell = e.target.closest('.mcell');
    if (cell && !e.target.closest('.chip, .more, .num, .madd')) openEditor({ type: 'event', draft: { date: cell.dataset.date } });
  });
  document.addEventListener('change', onChange);
  document.addEventListener('submit', onSubmit);
  document.addEventListener('input', onInput);
  document.addEventListener('keydown', onKey);
  bindSettings(view(), go);
  $('#scrim').addEventListener('click', closeDrawer);
  initSwipe();
  initDrag();
  initReminders();
  // "Map" button in the editor: open the map on that item's day and focus it
  window.addEventListener('kairos:show-on-map', e => {
    const { id, date } = e.detail || {};
    const it = store.get(id);
    if (!it) return;
    const undated = it.type === 'task' && !date;
    const d = date || D.today();
    if (undated) store.setPrefs({ mapRange: 'day' }, true);
    MapPage.setFocus(undated ? id : `${id}@${d}`);
    app.date = d; app.selected = d; app.mini = d;
    go('map');
  });

  store.subscribe(reason => {
    if (reason === 'sync-data') setTimeout(runPackUpdate, 0);
    if (reason === 'data') scheduleSync();
    if (reason === 'sync') { renderTopbar(); if (app.page === 'settings') updateSyncBlock(); return; }
    render();
  });
  onStatus(() => { renderTopbar(); if (app.page === 'settings') updateSyncBlock(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyPrefs);

  initSyncStatus();
  runPackUpdate();
  initCalendarFeed();
  render();
  // home-screen shortcuts: ?page=tasks, ?new=1
  const params = new URLSearchParams(location.search);
  const startPage = params.get('page');
  if (startPage && PAGES.some(x => x[0] === startPage)) go(startPage);
  if (params.has('new')) setTimeout(() => openQuickAdd({ baseDate: app.selected }), 300);
  if (params.toString()) history.replaceState(null, '', location.pathname);
  else welcome();
  registerSW();

  // sync triggers: start, coming back to the app, going online, and every 2 minutes while open
  if (store.sync && store.sync.token) setTimeout(runSync, 800);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { scheduleSync(300); render(); } });
  window.addEventListener('online', () => scheduleSync(300));
  setInterval(() => { if (!document.hidden) scheduleSync(0); }, 120000);
  // keep "now" line, up-next and today fresh
  let day = D.today();
  setInterval(() => {
    if (D.today() !== day) { day = D.today(); }
    if (app.page === 'calendar' && !drag && !document.querySelector('dialog[open]')) render();
    else if (app.page === 'map') MapPage.tick();
  }, 60000);
}

boot();
