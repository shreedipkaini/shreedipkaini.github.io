// Search across events, tasks and notes (Ctrl/⌘ K or /).
import { store } from './store.js';
import * as D from './dates.js';
import { occurrenceDates } from './recur.js';
import { esc, icon, calColor, $ } from './ui.js';
import { plainPreview } from './markdown.js';

const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
let onPick = () => {};
let results = [];
let active = 0;

function nextDate(it, today) {
  if (!it.repeat) return it.date;
  const up = occurrenceDates({ ...it, endDate: it.date }, today, D.addDays(today, 800))[0];
  return up || it.date;
}

function find(q) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const today = D.today();
  const out = [];
  for (const it of store.items()) {
    const hay = fold([it.title, it.location, it.description, it.notes, it.body, (it.checklist || []).map(c => c.text).join(' ')].join(' '));
    if (!words.every(w => hay.includes(w))) continue;
    const date = it.type === 'note' ? it.date : nextDate(it, today);
    const score = (fold(it.title).includes(words[0]) ? 0 : 1) * 1e7 + (date ? Math.abs(D.diffDays(today, date)) : 5e6);
    out.push({ it, date, score });
  }
  return out.sort((a, b) => a.score - b.score).slice(0, 40);
}

function render() {
  const q = $('#search-input').value;
  results = find(q);
  active = Math.min(active, Math.max(0, results.length - 1));
  const list = $('#search-results');
  if (!q.trim()) { list.innerHTML = '<p class="hint s-empty">Search titles, places, notes and checklists.</p>'; return; }
  if (!results.length) { list.innerHTML = `<p class="s-empty">Nothing matches “${esc(q)}”.</p>`; return; }
  const p = store.prefs;
  list.innerHTML = results.map((r, i) => {
    const it = r.it;
    const kind = it.type === 'event' ? 'calendar' : it.type === 'task' ? 'tasks' : 'note';
    const when = r.date ? D.fmtDay(r.date, { year: D.parseYmd(D.today()).y }) + (it.start && !it.allDay ? ` · ${D.fmtTime(it.start, p.h12)}` : '') : it.type === 'task' ? 'No date' : '';
    const sub = [when, it.location, plainPreview(it.description || it.notes || it.body, 70)].filter(Boolean).join(' · ');
    return `<button type="button" class="s-row${i === active ? ' on' : ''}${it.type === 'task' && it.done ? ' done' : ''}" data-i="${i}" role="option" aria-selected="${i === active}" style="--c:${calColor(it.calendarId)}">
      ${icon(kind)}<span><b>${esc(it.title || 'Untitled')}</b><small>${esc(sub)}</small></span></button>`;
  }).join('');
}

function pick(i) {
  const r = results[i];
  if (!r) return;
  $('#search').close();
  onPick(r.it, r.date);
}

export function openSearch() {
  const dlg = $('#search');
  const inp = $('#search-input');
  inp.value = '';
  active = 0;
  render();
  dlg.showModal();
  setTimeout(() => inp.focus(), 20);
}

export function initSearch(handler) {
  onPick = handler;
  const dlg = $('#search');
  dlg.innerHTML = `<div class="search-box">
    <label class="search-field big">${icon('search')}<input id="search-input" type="search" placeholder="Search everything" autocomplete="off" aria-label="Search" role="combobox" aria-controls="search-results" aria-expanded="true"></label>
    <div id="search-results" class="s-list" role="listbox"></div></div>`;
  const inp = $('#search-input');
  inp.addEventListener('input', () => { active = 0; render(); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(results.length - 1, active + 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(active); }
    else if (e.key === 'Escape') { e.preventDefault(); dlg.close(); }
  });
  $('#search-results').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) pick(+b.dataset.i); });
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
}
