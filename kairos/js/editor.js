// The item editor (events, tasks, notes) and the quick-add sheet.
import { store, uid } from './store.js';
import * as D from './dates.js';
import { describeRule, FREQS, nextOccurrence } from './recur.js';
import { downloadOne } from './applecal.js';
import { editOccurrence, deleteOccurrence } from './series.js';
import { esc, icon, ask, toast, confirmDanger, $, calColor, haptic } from './ui.js';
import { renderMarkdown, toggleChecklistLine } from './markdown.js';
import { parseQuick } from './quickadd.js';
import { PALETTE } from './store.js';
import * as P from './places.js';

let S = null;
const clone = o => JSON.parse(JSON.stringify(o));
const dlg = () => $('#sheet');

function nextSlot(date) {
  if (date !== D.today()) return '09:00';
  const m = Math.min(23 * 60, (Math.floor(D.nowMinutes() / 60) + 1) * 60);
  return D.fromMin(m);
}

function blank(type, base = {}) {
  const p = store.prefs;
  const calendarId = base.calendarId || store.calendar(p.defaultCalendar).id;
  if (type === 'event') {
    const date = base.date || D.today();
    const allDay = !!base.allDay;
    const start = allDay ? null : base.start || nextSlot(date);
    let end = base.end;
    let endDate = base.endDate || date;
    if (!allDay && !end) {
      const e = D.toMin(start) + (p.defaultDuration || 60);
      if (e > 1440) { endDate = D.addDays(date, 1); end = D.fromMin(e - 1440); } else end = D.fromMin(e);
    }
    return { type, title: base.title || '', date, endDate, start, end: allDay ? null : end, allDay, location: base.location || '', description: base.description || '', repeat: base.repeat || null, exdates: [], calendarId };
  }
  if (type === 'task') return { type, title: base.title || '', date: base.date ?? null, start: base.start || null, done: false, priority: base.priority || 0, location: base.location || '', notes: base.notes || base.description || '', checklist: [], repeat: base.repeat || null, doneDates: [], calendarId };
  return { type: 'note', title: base.title || '', body: base.body || base.description || '', date: base.date ?? null, pinned: false, calendarId };
}

function convert(d, type) {
  const common = { title: d.title, calendarId: d.calendarId, location: d.type === 'note' ? '' : d.location || '' };
  if (type === 'event') return blank('event', { ...common, date: d.date || D.today(), start: d.start, description: d.notes || d.body || d.description, repeat: d.repeat });
  if (type === 'task') return blank('task', { ...common, date: d.date, start: d.allDay ? null : d.start, notes: d.description || d.body, repeat: d.repeat });
  return blank('note', { ...common, date: d.date, body: d.description || d.notes });
}

// ---------------------------------------------------------------- open / render

/**
 * openEditor({ id, occurrence }) edits an item (occurrence = clicked date of a repeating item).
 * openEditor({ type, draft }) creates one.
 */
export function openEditor({ id = null, occurrence = null, type = 'event', draft = {} } = {}) {
  const original = id ? store.get(id) : null;
  if (id && !original) { toast('That item no longer exists.'); return; }
  let d;
  if (original) {
    d = clone(original);
    if (original.type === 'event' && occurrence && occurrence !== original.date) {
      const span = D.diffDays(original.date, original.endDate || original.date);
      d.date = occurrence; d.endDate = D.addDays(occurrence, span);
    }
  } else d = blank(draft.type || type, draft);
  S = { draft: d, original, occurrence: original && original.repeat && original.type === 'event' ? (occurrence || original.date) : null, at: occurrence || null, shown: new Set(), preview: !!(original && original.type === 'note' && original.body), dirty: false };
  render();
  const el = dlg();
  if (!el.open) el.showModal();
  el.scrollTop = 0;
  if (!original) setTimeout(() => { const t = el.querySelector('[name="title"]'); t && t.focus(); }, 30);
}

function calPicker(d) {
  return `<div class="cal-pick" role="radiogroup" aria-label="Calendar">${store.calendars().map(c =>
    `<button type="button" role="radio" aria-checked="${c.id === d.calendarId}" class="cal-opt${c.id === d.calendarId ? ' on' : ''}" style="--c:${PALETTE[c.color] || c.color}" data-ed="cal" data-id="${c.id}"><i></i>${esc(c.name)}</button>`).join('')}</div>`;
}

function repeatBlock(d, label = 'Repeat') {
  const r = d.repeat;
  const show = r || S.shown.has('repeat');
  if (!show) return '';
  const freq = r ? r.freq : '';
  const opts = [['', 'Does not repeat'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']]
    .map(([v, l]) => `<option value="${v}"${v === freq ? ' selected' : ''}>${l}</option>`).join('');
  let more = '';
  if (r) {
    const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[r.freq];
    const ends = r.until ? 'until' : r.count ? 'count' : 'never';
    const wd = D.weekday(d.date || D.today());
    const by = r.byDay && r.byDay.length ? r.byDay : [wd];
    const order = [1, 2, 3, 4, 5, 6, 0];
    more = `<div class="ed-rep">
      <label class="inline">Every <input type="number" name="interval" min="1" max="99" value="${r.interval || 1}" inputmode="numeric"> ${unit}${(r.interval || 1) > 1 ? 's' : ''}</label>
      ${r.freq === 'weekly' ? `<div class="wd-pick" role="group" aria-label="Days">${order.map(k => `<button type="button" class="wd${by.includes(k) ? ' on' : ''}" data-ed="byday" data-d="${k}" aria-pressed="${by.includes(k)}">${D.DAY3[k].slice(0, 2)}</button>`).join('')}</div>` : ''}
      ${d.type === 'event' && r.freq === 'weekly' && (r.interval || 1) > 1 ? `<label class="switch ed-ghost"><input type="checkbox" name="ghostWeeks"${d.ghostWeeks === false ? '' : ' checked'}><span></span>Show the weeks in between faintly</label>` : ''}
      <div class="ed-ends"><select name="ends" aria-label="Ends">
        <option value="never"${ends === 'never' ? ' selected' : ''}>Never ends</option>
        <option value="until"${ends === 'until' ? ' selected' : ''}>Ends on</option>
        <option value="count"${ends === 'count' ? ' selected' : ''}>Ends after</option></select>
        ${ends === 'until' ? `<input type="date" name="until" value="${r.until}">` : ''}
        ${ends === 'count' ? `<label class="inline"><input type="number" name="count" min="1" max="999" value="${r.count}" inputmode="numeric"> times</label>` : ''}
      </div>
      <p class="ed-sum">${icon('repeat')}<span>${esc(describeRule(r, d.date || D.today()))}${esc(nextHint(d))}</span></p>
    </div>`;
  }
  return `<div class="ed-field"><label for="ed-freq">${label}</label><select id="ed-freq" name="freq">${opts}</select>${more}</div>`;
}

/** ' · next: Tue 8 Dec' for a repeating event (counted from the stored series, so every-2-weeks stays right). */
function nextHint(d) {
  if (d.type !== 'event' || !d.repeat || !d.date) return '';
  const src = S.original && S.original.repeat ? { ...S.original, repeat: d.repeat } : d;
  const today = D.today();
  const n = nextOccurrence(src, today);
  if (!n) return ' · no more dates';
  return ` · next: ${n === today ? 'today' : n === D.addDays(today, 1) ? 'tomorrow' : D.fmtDay(n, { year: D.parseYmd(today).y })}`;
}

function reveal(fields) {
  const btns = fields.filter(([f, , has]) => !has && !S.shown.has(f));
  if (!btns.length) return '';
  return `<div class="ed-reveal">${btns.map(([f, label, , ic]) => `<button type="button" class="btn sm ghost" data-ed="show" data-f="${f}">${icon(ic)}${label}</button>`).join('')}</div>`;
}

/** Where an item's location text lands on the map (shown under the field). */
function geoLine(text) {
  const st = P.describe(text);
  if (st.state === 'empty') return '';
  if (st.state === 'virtual') return `${icon('external')}<span>Online, so not shown on the map.</span>`;
  if (st.state === 'found') { const pl = st.place; return `${icon('pin')}<span>On the map: <b>${esc(pl.label)}</b>${pl.detail ? ` · ${esc(pl.detail)}` : ''}${pl.approx ? ' (building)' : ''}</span>`; }
  if (st.state === 'pending') return `${icon('refresh', 'spin')}<span>Finding it on the map…</span>`;
  if (st.state === 'missing') return `${icon('pin')}<span class="warn">Not found automatically. Use Pin on the Map page.</span>`;
  return `${icon('pin')}<span>Placed on the map automatically.</span>`;
}

function locField(d) {
  return `<div class="ed-field"><label for="ed-loc">${d.type === 'task' ? 'Place' : 'Location'}</label>
    <div class="ed-loc-row"><input id="ed-loc" name="location" value="${esc(d.location || '')}" placeholder="${d.type === 'task' ? 'Where it gets done' : 'Room, address or link'}" autocomplete="off" list="kairos-places">${S.original && (S.original.location || '').trim() ? `<button type="button" class="btn sm ghost" data-ed="map" title="Show on the map">${icon('map')}Map</button>` : ''}</div>
    <p class="ed-geo extra" id="ed-geo" aria-live="polite">${geoLine(d.location)}</p>
    <datalist id="kairos-places">${P.knownLocations().map(l => `<option value="${esc(l)}"></option>`).join('')}</datalist></div>`;
}

let geoTimer = 0;
function refreshGeo() {
  clearTimeout(geoTimer);
  geoTimer = setTimeout(() => {
    const el = dlg().querySelector('#ed-geo');
    if (el && S) el.innerHTML = geoLine(S.draft.location);
  }, 200);
}

/** A button for the first web link in the notes or location (Zoom, Moodle, …). */
function joinLink(d) {
  const m = `${d.location || ''} ${d.description || ''}`.match(/https?:\/\/[^\s<>"')]+/);
  if (!m) return '';
  const url = m[0].replace(/[.,;:]+$/, '');
  const label = /zoom\.|zoom-x\./i.test(url) ? 'Join Zoom' : /teams\.microsoft|meet\.google|webex/i.test(url) ? 'Join meeting' : 'Open link';
  return `<a class="btn sm ed-join" href="${esc(url)}" target="_blank" rel="noopener">${icon('external')}${label}</a>`;
}

function eventBody(d) {
  const showLoc = d.location || S.shown.has('location');
  const showDesc = d.description || S.shown.has('description');
  return `
    <div class="ed-when">
      <label class="switch"><input type="checkbox" name="allDay"${d.allDay ? ' checked' : ''}><span></span>All day</label>
      <div class="ed-dt"><span class="lbl">Starts</span><input type="date" name="date" value="${d.date}" required>${d.allDay ? '' : `<input type="time" name="start" value="${d.start || ''}" step="300">`}</div>
      <div class="ed-dt"><span class="lbl">Ends</span><input type="date" name="endDate" value="${d.endDate || d.date}">${d.allDay ? '' : `<input type="time" name="end" value="${d.end || ''}" step="300">`}</div>
    </div>
    <div class="ed-field"><span class="lbl">Calendar</span>${calPicker(d)}</div>
    ${showLoc ? locField(d) : ''}
    ${repeatBlock(d)}
    ${showDesc ? `<div class="ed-field"><label for="ed-desc">Notes</label><textarea id="ed-desc" name="description" rows="4" placeholder="Details, links, agenda…">${esc(d.description)}</textarea>${joinLink(d)}</div>` : ''}
    ${reveal([['location', 'Location', !!showLoc, 'pin'], ['repeat', 'Repeat', !!d.repeat, 'repeat'], ['description', 'Notes', !!showDesc, 'note']])}
    ${S.original && S.original.repeat ? `<p class="hint ed-hint">This is one date of a repeating event. You choose what to change when you save.</p>` : ''}`;
}

function taskBody(d) {
  const showNotes = d.notes || S.shown.has('notes');
  const showLoc = d.location || S.shown.has('location');
  const cl = d.checklist || [];
  const prio = [[0, 'None'], [1, '!'], [2, '!!'], [3, '!!!']];
  return `
    <div class="ed-when">
      <label class="switch"><input type="checkbox" name="done"${d.done ? ' checked' : ''}><span></span>Done</label>
      <div class="ed-dt"><span class="lbl">Due</span><input type="date" name="date" value="${d.date || ''}"><input type="time" name="start" value="${d.start || ''}" step="300" aria-label="Due time">${d.date ? `<button type="button" class="ib sm" data-ed="clear-due" aria-label="Remove due date">${icon('x')}</button>` : ''}</div>
    </div>
    <div class="ed-field"><span class="lbl">Priority</span><div class="seg prio-pick">${prio.map(([v, l]) => `<button type="button" class="${(d.priority || 0) === v ? 'on' : ''}" data-ed="prio" data-v="${v}" aria-pressed="${(d.priority || 0) === v}">${l}</button>`).join('')}</div></div>
    <div class="ed-field"><span class="lbl">List</span>${calPicker(d)}</div>
    ${showLoc ? locField(d) : ''}
    <div class="ed-field"><span class="lbl">Checklist</span>
      <ul class="cl">${cl.map((c, i) => `<li class="${c.done ? 'done' : ''}"><button type="button" class="box" data-ed="cl-toggle" data-i="${i}" role="checkbox" aria-checked="${!!c.done}" aria-label="Tick">${icon('check')}</button><input name="cl-text" data-i="${i}" value="${esc(c.text)}" aria-label="Checklist item"><button type="button" class="ib sm" data-ed="cl-del" data-i="${i}" aria-label="Remove">${icon('x')}</button></li>`).join('')}
      <li class="cl-new"><span class="box ghost">${icon('plus')}</span><input name="cl-new" placeholder="Add a step" enterkeyhint="done" aria-label="New checklist item"></li></ul></div>
    ${d.date ? repeatBlock(d) : ''}
    ${showNotes ? `<div class="ed-field"><label for="ed-notes">Notes</label><textarea id="ed-notes" name="notes" rows="4">${esc(d.notes)}</textarea></div>` : ''}
    ${reveal([['location', 'Place', !!showLoc, 'pin'], ['notes', 'Notes', !!showNotes, 'note'], ...(d.date ? [['repeat', 'Repeat', !!d.repeat, 'repeat']] : [])])}`;
}

function noteBody(d) {
  return `
    <div class="ed-note-tabs seg"><button type="button" class="${S.preview ? '' : 'on'}" data-ed="write">Write</button><button type="button" class="${S.preview ? 'on' : ''}" data-ed="preview">Preview</button></div>
    ${S.preview ? `<div class="md note-preview">${renderMarkdown(d.body) || '<p class="empty">Nothing written yet.</p>'}</div>`
      : `<textarea name="body" class="note-text" rows="12" placeholder="Write anything. **bold**, *italic*, - lists, - [ ] checklists, # headings and links work.">${esc(d.body)}</textarea>`}
    <div class="ed-when">
      <label class="switch"><input type="checkbox" name="pinned"${d.pinned ? ' checked' : ''}><span></span>Pinned</label>
      <div class="ed-dt"><span class="lbl">On calendar</span><input type="date" name="date" value="${d.date || ''}">${d.date ? `<button type="button" class="ib sm" data-ed="clear-date" aria-label="Remove date">${icon('x')}</button>` : ''}</div>
    </div>
    <div class="ed-field"><span class="lbl">Colour</span>${calPicker(d)}</div>`;
}

function render() {
  const d = S.draft;
  const isNew = !S.original;
  const types = [['event', 'Event', 'calendar'], ['task', 'Task', 'tasks'], ['note', 'Note', 'note']];
  const body = d.type === 'event' ? eventBody(d) : d.type === 'task' ? taskBody(d) : noteBody(d);
  dlg().innerHTML = `<form class="ed" novalidate>
    <header class="ed-top">
      <button type="button" class="ib" data-ed="close" aria-label="Close">${icon('x')}</button>
      ${isNew ? `<div class="seg ed-types" role="tablist">${types.map(([t, l, ic]) => `<button type="button" role="tab" aria-selected="${d.type === t}" class="${d.type === t ? 'on' : ''}" data-ed="type" data-t="${t}">${icon(ic)}<span>${l}</span></button>`).join('')}</div>`
        : `<span class="ed-kind" style="--c:${calColor(d.calendarId)}">${icon(d.type === 'event' ? 'calendar' : d.type === 'task' ? 'tasks' : 'note')}${d.type === 'event' ? 'Event' : d.type === 'task' ? 'Task' : 'Note'}</span>`}
      <button type="submit" class="btn primary" data-ed="save">${isNew ? 'Add' : 'Save'}</button>
    </header>
    <div class="ed-body">
      <input class="ed-title" name="title" value="${esc(d.title)}" placeholder="${d.type === 'note' ? 'Title (optional)' : d.type === 'task' ? 'What needs doing?' : 'Event title'}" autocomplete="off" enterkeyhint="done" aria-label="Title">
      ${body}
    </div>
    ${isNew ? '' : `<footer class="ed-foot"><button type="button" class="btn ghost danger" data-ed="delete">${icon('trash')}Delete</button><button type="button" class="btn ghost" data-ed="duplicate">${icon('copy')}Duplicate</button>${d.type === 'event' || (d.type === 'task' && d.date && d.start) ? `<button type="button" class="btn ghost" data-ed="to-cal" title="Download this ${d.type} as an .ics file for Apple or Google Calendar">${icon('download')}Calendar app</button>` : ''}
      <span class="ed-stamp">${S.original.updatedAt ? 'Edited ' + new Date(S.original.updatedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</span></footer>`}
  </form>`;
}

// ---------------------------------------------------------------- events inside the editor

function set(patch, rerender = false) { Object.assign(S.draft, patch); S.dirty = true; if (rerender) render(); }

function onInput(e) {
  if (!S) return;
  const t = e.target, d = S.draft, n = t.name;
  if (!n) return;
  if (n === 'title' || n === 'location' || n === 'description' || n === 'notes' || n === 'body') { set({ [n]: t.value }); if (n === 'location') refreshGeo(); return; }
  if (n === 'cl-text') { const cl = d.checklist.slice(); cl[+t.dataset.i] = { ...cl[+t.dataset.i], text: t.value }; set({ checklist: cl }); return; }
}

function onChange(e) {
  if (!S) return;
  const t = e.target, d = S.draft, n = t.name;
  if (!n) return;
  if (n === 'allDay') {
    if (t.checked) set({ allDay: true, start: null, end: null }, true);
    else { const start = nextSlot(d.date); set({ allDay: false, start, end: D.fromMin(Math.min(1440, D.toMin(start) + (store.prefs.defaultDuration || 60))) }, true); }
    return;
  }
  if (n === 'date') {
    if (!t.value) { if (d.type !== 'event') set({ date: null, repeat: null }, true); return; }
    if (d.type === 'event') {
      const span = D.isValidYmd(d.endDate || '') && D.isValidYmd(d.date || '') ? D.diffDays(d.date, d.endDate) : 0;
      set({ date: t.value, endDate: D.addDays(t.value, Math.max(0, span)) }, true);
    } else set({ date: t.value }, true);
    return;
  }
  if (n === 'endDate') { if (t.value) set({ endDate: t.value < d.date ? d.date : t.value }, true); return; }
  if (n === 'start') {
    if (!t.value) { set({ start: null }); return; }
    if (d.type === 'event' && d.start && d.end && d.date === d.endDate) {
      const dur = Math.max(15, D.toMin(d.end) - D.toMin(d.start));
      const e2 = D.toMin(t.value) + dur;
      if (e2 > 1440) set({ start: t.value, endDate: D.addDays(d.date, 1), end: D.fromMin(e2 - 1440) }, true);
      else set({ start: t.value, end: D.fromMin(e2) }, true);
    } else set({ start: t.value }, d.type === 'task');
    return;
  }
  if (n === 'end') { if (t.value) set({ end: t.value }); return; }
  if (n === 'location') { P.lookupMissing([t.value], refreshGeo); refreshGeo(); return; }
  if (n === 'done' || n === 'pinned') { set({ [n]: t.checked }); return; }
  if (n === 'ghostWeeks') { set({ ghostWeeks: t.checked }); return; }
  if (n === 'freq') {
    if (!t.value) set({ repeat: null }, true);
    else {
      const r = { freq: t.value, interval: 1, byDay: t.value === 'weekly' ? [D.weekday(d.date || D.today())] : [], until: d.repeat && d.repeat.until || null, count: d.repeat && d.repeat.count || null };
      set({ repeat: r }, true);
    }
    return;
  }
  if (n === 'interval') { set({ repeat: { ...d.repeat, interval: Math.max(1, Math.min(99, parseInt(t.value, 10) || 1)) } }, true); return; }
  if (n === 'ends') {
    const r = { ...d.repeat, until: null, count: null };
    if (t.value === 'until') r.until = D.addMonths(d.date || D.today(), 3);
    if (t.value === 'count') r.count = 10;
    set({ repeat: r }, true); return;
  }
  if (n === 'until') { if (t.value) set({ repeat: { ...d.repeat, until: t.value } }, true); return; }
  if (n === 'count') { set({ repeat: { ...d.repeat, count: Math.max(1, parseInt(t.value, 10) || 1) } }, true); return; }
  if (t.type === 'checkbox' && t.dataset.line !== undefined) { set({ body: toggleChecklistLine(d.body, +t.dataset.line) }, true); }
}

async function onClick(e) {
  if (!S) return;
  const b = e.target.closest('[data-ed]');
  if (!b) return;
  const a = b.dataset.ed, d = S.draft;
  if (a === 'close') { e.preventDefault(); return void close(); }
  if (a === 'save') { e.preventDefault(); return void save(); }
  if (a === 'type') { if (d.type !== b.dataset.t) { S.draft = convert(d, b.dataset.t); S.preview = false; render(); } return; }
  if (a === 'cal') return void set({ calendarId: b.dataset.id }, true);
  if (a === 'show') { S.shown.add(b.dataset.f); render(); const f = dlg().querySelector(`[name="${b.dataset.f === 'repeat' ? 'freq' : b.dataset.f}"]`); f && f.focus(); return; }
  if (a === 'byday') {
    const k = +b.dataset.d;
    const cur = d.repeat.byDay && d.repeat.byDay.length ? d.repeat.byDay : [D.weekday(d.date)];
    const next = cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k];
    if (!next.length) return;
    return void set({ repeat: { ...d.repeat, byDay: next } }, true);
  }
  if (a === 'prio') return void set({ priority: +b.dataset.v }, true);
  if (a === 'clear-due') return void set({ date: null, start: null, repeat: null }, true);
  if (a === 'clear-date') return void set({ date: null }, true);
  if (a === 'cl-toggle') { const cl = d.checklist.slice(); const i = +b.dataset.i; cl[i] = { ...cl[i], done: !cl[i].done }; haptic(); return void set({ checklist: cl }, true); }
  if (a === 'cl-del') { const cl = d.checklist.slice(); cl.splice(+b.dataset.i, 1); return void set({ checklist: cl }, true); }
  if (a === 'preview') { S.preview = true; render(); return; }
  if (a === 'write') { S.preview = false; render(); const ta = dlg().querySelector('textarea[name="body"]'); ta && ta.focus(); return; }
  if (a === 'delete') return void remove();
  if (a === 'to-cal') return void downloadOne({ ...S.original, ...d, id: S.original.id, date: d.type === 'event' && S.original.repeat ? S.original.date : d.date, endDate: d.type === 'event' && S.original.repeat ? S.original.endDate : d.endDate });
  if (a === 'map') {
    const target = { id: S.original.id, date: d.type === 'event' ? (S.occurrence || d.date) : !d.date ? null : d.repeat && S.at ? S.at : d.date };
    if (S.dirty) { await save(); if (S) return; } else forceClose();
    window.dispatchEvent(new CustomEvent('kairos:show-on-map', { detail: target }));
    return;
  }
  if (a === 'duplicate') {
    const copy = clone(S.draft); delete copy.id; delete copy.uid; copy.title = `${copy.title || ''} (copy)`.trim();
    if (copy.type === 'event' && S.original && S.original.repeat) { copy.date = S.draft.date; copy.repeat = null; copy.exdates = []; }
    const saved = store.upsert(copy);
    toast('Duplicated', { action: 'Open', onAction: () => openEditor({ id: saved.id }) });
    forceClose();
  }
}

function onKey(e) {
  if (!S) return;
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); return; }
  if (e.key === 'Enter' && e.target.name === 'cl-new') {
    e.preventDefault();
    const v = e.target.value.trim();
    if (!v) return;
    set({ checklist: [...(S.draft.checklist || []), { id: uid('c'), text: v, done: false }] }, true);
    const inp = dlg().querySelector('[name="cl-new"]'); inp && inp.focus();
    return;
  }
  if (e.key === 'Enter' && e.target.name === 'title') { e.preventDefault(); save(); }
}

// ---------------------------------------------------------------- save / delete / close

function finalize(d) {
  const out = { ...d, title: (d.title || '').trim() };
  if (out.type === 'event') {
    if (!D.isValidYmd(out.date)) out.date = D.today();
    if (!D.isValidYmd(out.endDate || '') || out.endDate < out.date) out.endDate = out.date;
    if (out.allDay) { out.start = null; out.end = null; }
    else {
      if (!out.start) out.start = '09:00';
      if (!out.end) out.end = D.fromMin(Math.min(1440, D.toMin(out.start) + 60));
      if (out.endDate === out.date && D.toMin(out.end) <= D.toMin(out.start)) {
        const e = D.toMin(out.start) + (store.prefs.defaultDuration || 60);
        if (e > 1440) { out.endDate = D.addDays(out.date, 1); out.end = D.fromMin(e - 1440); } else out.end = D.fromMin(e);
      }
    }
    if (out.repeat && out.repeat.freq === 'weekly' && (!out.repeat.byDay || !out.repeat.byDay.length)) out.repeat = { ...out.repeat, byDay: [D.weekday(out.date)] };
    if (out.repeat && !FREQS.includes(out.repeat.freq)) out.repeat = null;
    if (!out.title) out.title = 'New event';
  } else if (out.type === 'task') {
    out.checklist = (out.checklist || []).filter(c => (c.text || '').trim());
    if (!out.date) { out.start = null; out.repeat = null; }
    if (out.repeat && out.repeat.freq === 'weekly' && (!out.repeat.byDay || !out.repeat.byDay.length)) out.repeat = { ...out.repeat, byDay: [D.weekday(out.date)] };
    if (out.done && !out.doneAt) out.doneAt = Date.now();
    if (!out.done) out.doneAt = null;
    if (!out.title) out.title = 'New task';
  } else if (!out.title && !(out.body || '').trim()) out.title = 'Untitled note';
  return out;
}

const changed = (a, b) => JSON.stringify({ ...a, updatedAt: 0, rev: 0, createdAt: 0 }) !== JSON.stringify({ ...b, updatedAt: 0, rev: 0, createdAt: 0 });

async function save() {
  const d = finalize(S.draft);
  const orig = S.original;
  if (!orig) {
    const saved = store.upsert(d);
    haptic();
    toast(`Added ${saved.type}`, { action: 'Undo', onAction: () => store.remove(saved.id) });
    return forceClose();
  }
  if (orig.type === 'event' && orig.repeat && S.occurrence) {
    const base = { ...orig, date: S.occurrence, endDate: D.addDays(S.occurrence, D.diffDays(orig.date, orig.endDate || orig.date)) };
    if (!changed(base, d)) return forceClose();
    const scope = await ask({
      title: 'Save changes to a repeating event', message: `“${d.title}” repeats. Which dates should change?`,
      choices: [{ label: 'Only this date', value: 'one' }, { label: 'This and later dates', value: 'following' }, { label: 'All dates', value: 'all', tone: 'primary' }],
    });
    if (!scope) return;
    applyResult(editOccurrence(orig, d, S.occurrence, scope));
    toast('Saved');
    return forceClose();
  }
  if (changed(orig, d)) { store.upsert({ ...orig, ...d }); toast('Saved'); }
  forceClose();
}

/** Saves the items of a series edit; returns the ids of newly created items (for undo). */
export function applyResult({ save: items, remove: ids }) {
  const created = [];
  for (const it of items) { const had = !!it.id; const saved = store.upsert(it); if (!had) created.push(saved.id); }
  for (const id of ids) store.remove(id);
  return created;
}

async function remove() {
  const orig = S.original;
  if (!orig) return;
  if (orig.type === 'event' && orig.repeat && S.occurrence) {
    const scope = await ask({
      title: 'Delete a repeating event', message: `“${orig.title}” repeats. Which dates should go?`,
      choices: [{ label: 'Only this date', value: 'one' }, { label: 'This and later dates', value: 'following' }, { label: 'All dates', value: 'all', tone: 'danger' }],
    });
    if (!scope) return;
    const before = clone(orig);
    applyResult(deleteOccurrence(orig, S.occurrence, scope));
    toast('Deleted', { action: 'Undo', onAction: () => store.restore(before) });
    return forceClose();
  }
  const prev = store.remove(orig.id);
  toast(`Deleted “${orig.title || 'item'}”`, { action: 'Undo', onAction: () => prev && store.restore(prev) });
  forceClose();
}

async function close() {
  if (S && S.dirty && (S.draft.title || '').trim()) {
    const v = await ask({ title: 'Discard changes?', choices: [{ label: 'Discard', value: true, tone: 'danger' }], cancel: 'Keep editing' });
    if (!v) return;
  }
  forceClose();
}

function forceClose() { S = null; const el = dlg(); if (el.open) el.close(); }

export function initEditor() {
  const el = dlg();
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('click', onClick);
  el.addEventListener('keydown', onKey);
  el.addEventListener('submit', e => { e.preventDefault(); save(); });
  el.addEventListener('cancel', e => { e.preventDefault(); close(); });
  initQuickAdd();
}

// ---------------------------------------------------------------- quick add

export function itemFromParse(r) {
  const p = store.prefs;
  const cals = store.calendars();
  const match = r.tag ? cals.find(c => c.name.toLowerCase().startsWith(r.tag.toLowerCase())) : null;
  const cal = match || store.calendar(p.defaultCalendar);
  const title = [r.title, r.tag && !match ? `#${r.tag}` : ''].filter(Boolean).join(' ');
  if (r.type === 'event') return { type: 'event', title, date: r.date, endDate: r.endDate || r.date, start: r.start, end: r.end, allDay: r.allDay, location: r.location, description: r.description, repeat: r.repeat, exdates: [], calendarId: cal.id };
  if (r.type === 'task') return { type: 'task', title, date: r.date, start: r.start, done: false, priority: r.priority, location: r.location || '', notes: r.description, checklist: [], repeat: r.date ? r.repeat : null, doneDates: [], calendarId: cal.id };
  return { type: 'note', title, body: r.description, date: r.date, pinned: false, calendarId: cal.id };
}

export function parseFor(text, { baseDate, forceType } = {}) {
  const p = store.prefs;
  return parseQuick(text, { today: D.today(), baseDate: baseDate || D.today(), defaultType: forceType || 'auto', defaultDuration: p.defaultDuration, weekStart: p.weekStart });
}

/** Chips describing what a quick-add line will create. */
export function previewHtml(item) {
  const p = store.prefs;
  const today = D.today();
  const chips = [];
  const types = [['event', 'Event'], ['task', 'Task'], ['note', 'Note']];
  chips.push(`<span class="seg qa-types">${types.map(([t, l]) => `<button type="button" data-qa-type="${t}" class="${item.type === t ? 'on' : ''}" aria-pressed="${item.type === t}">${l}</button>`).join('')}</span>`);
  if (item.date) chips.push(`<span class="pv">${icon('calendar')}${esc(D.relDay(item.date, today))}${item.endDate && item.endDate !== item.date ? ` → ${esc(D.fmtDay(item.endDate))}` : ''}</span>`);
  else if (item.type === 'task') chips.push(`<span class="pv faint">No due date</span>`);
  if (item.type === 'event') chips.push(`<span class="pv">${icon('clock')}${item.allDay ? 'All day' : esc(D.fmtRange(item.start, item.end, p.h12))}</span>`);
  if (item.type === 'task' && item.start) chips.push(`<span class="pv">${icon('clock')}${esc(D.fmtTime(item.start, p.h12))}</span>`);
  if (item.repeat) chips.push(`<span class="pv">${icon('repeat')}${esc(describeRule(item.repeat, item.date || today))}</span>`);
  if (item.location) chips.push(`<span class="pv">${icon('pin')}${esc(item.location)}</span>`);
  if (item.priority) chips.push(`<span class="pv prio p${item.priority}">${'!'.repeat(item.priority)}</span>`);
  const c = store.calendar(item.calendarId);
  chips.push(`<span class="pv cal" style="--c:${PALETTE[c.color] || c.color}"><i></i>${esc(c.name)}</span>`);
  if ((item.description || item.notes || item.body)) chips.push(`<span class="pv">${icon('note')}Note</span>`);
  return chips.join('');
}

let QA = { forced: null, base: null, defaultType: 'auto' };

function qaDialog() { return $('#qa'); }

export function openQuickAdd({ baseDate = null, defaultType = 'auto', text = '' } = {}) {
  QA = { forced: defaultType === 'auto' ? null : defaultType, base: baseDate, defaultType };
  const el = qaDialog();
  const inp = el.querySelector('#qa-input');
  inp.value = text;
  updateQa();
  el.showModal();
  setTimeout(() => inp.focus(), 30);
}

function updateQa() {
  const el = qaDialog();
  const text = el.querySelector('#qa-input').value;
  const pv = el.querySelector('#qa-preview');
  const add = el.querySelector('#qa-add');
  if (!text.trim()) {
    pv.innerHTML = `<p class="hint qa-examples">Try <code>Lunch tomorrow 12:30 @Mensa</code>, <code>todo submit sheet fri !!</code>, <code>Gym every mon wed 7:30-9</code> or <code>note: idea</code>.</p>`;
    add.disabled = true;
    return;
  }
  const item = itemFromParse(parseFor(text, { baseDate: QA.base, forceType: QA.forced }));
  pv.innerHTML = `<div class="qa-title">${esc(item.title || 'Untitled')}</div><div class="pv-row">${previewHtml(item)}</div>`;
  add.disabled = false;
}

function qaItem() {
  const text = qaDialog().querySelector('#qa-input').value;
  return itemFromParse(parseFor(text, { baseDate: QA.base, forceType: QA.forced }));
}

function initQuickAdd() {
  const el = qaDialog();
  el.innerHTML = `<form class="qa" id="qa-form" novalidate>
    <div class="qa-row">${icon('sparkle', 'qa-ic')}<input id="qa-input" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" placeholder="Add anything…" aria-label="Quick add"></div>
    <div id="qa-preview" class="qa-preview" aria-live="polite"></div>
    <div class="qa-actions"><button type="button" class="btn ghost" id="qa-more">More options</button><span class="grow"></span><button type="button" class="btn ghost" id="qa-cancel">Cancel</button><button type="submit" class="btn primary" id="qa-add">Add</button></div>
  </form>`;
  const inp = el.querySelector('#qa-input');
  inp.addEventListener('input', updateQa);
  el.addEventListener('click', e => {
    const t = e.target.closest('[data-qa-type]');
    if (t) { QA.forced = t.dataset.qaType; updateQa(); inp.focus(); }
    if (e.target === el) el.close();
  });
  el.querySelector('#qa-cancel').addEventListener('click', () => el.close());
  el.querySelector('#qa-more').addEventListener('click', () => {
    const text = inp.value.trim();
    const draft = text ? qaItem() : { type: QA.forced || 'event', date: QA.base || D.today() };
    el.close();
    openEditor({ type: draft.type, draft });
  });
  el.querySelector('#qa-form').addEventListener('submit', e => {
    e.preventDefault();
    if (!inp.value.trim()) return;
    const saved = store.upsert(qaItem());
    haptic();
    el.close();
    toast(`Added “${saved.title}”`, { action: 'Edit', onAction: () => openEditor({ id: saved.id }) });
  });
}

/** Adds directly from an inline quick-add field (desktop top bar, tasks page). */
export function quickSave(text, opts) {
  const item = itemFromParse(parseFor(text, opts));
  const saved = store.upsert(item);
  toast(`Added “${saved.title}”`, { action: 'Edit', onAction: () => openEditor({ id: saved.id }) });
  return saved;
}
