// Map page: every event and task that has a place, numbered in time order and joined by
// routes with travel times, "leave by" times and warnings when a connection is too tight.
import { store } from './store.js';
import * as D from './dates.js';
import * as Cal from './calendar.js';
import * as G from './geo.js';
import * as P from './places.js';
import { esc, icon, toast, calColor } from './ui.js';

const GARCHING = [48.2655, 11.6713];

// CARTO map tiles need a free key (carto.com/basemaps/apikey). The key travels in every tile
// address, so anyone can see it; limit it to your sites in the CARTO dashboard.
// CARTO won't let one restricted key allow both localhost and a public site. If you restrict
// your keys, make a second one for your GitHub Pages address and put it in CARTO_KEY_SITE.
// CARTO_KEY_SITE empty: CARTO_KEY is used everywhere. Both empty: OpenStreetMap tiles.
const CARTO_KEY = 'cb1_4xdw_1_9306d7804c0b2cb55f45f7cf';
const CARTO_KEY_SITE = '';

/** The CARTO key for this address: localhost uses CARTO_KEY, other sites CARTO_KEY_SITE if set. */
export function cartoKey(host = typeof location !== 'undefined' ? location.hostname : '') {
  const local = /^(localhost|127(\.\d+){3}|\[::1\]|.+\.localhost)$/i.test(host);
  return (local ? CARTO_KEY : CARTO_KEY_SITE || CARTO_KEY) || '';
}

const S = {
  el: null, L: null, map: null, tiles: null, tileStyle: '', layer: null, meLayer: null, runner: null, ro: null, failed: false, cartoOff: false,
  date: D.today(), plan: null, openItem: () => {}, setDate: () => {},
  fitCtx: '', fitSig: '', autoFit: true, fitting: false,
  drawSig: '', openUid: null, redrawing: false, markerByUid: new Map(),
  focusKey: null, pin: null, me: null, play: null, big: false, settingsOpen: false, refresh: 0, pruned: false,
  routes: new Map(), inflight: new Set(), routeFail: new Map(),
};

const fmtT = m => D.fmtTime(D.fromMin(m), store.prefs.h12);
const isDark = () => {
  const t = document.documentElement.getAttribute('data-theme');
  return t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
};
const isApple = () => /iPhone|iPad|Macintosh/.test(navigator.userAgent);
const wide = () => matchMedia('(min-width: 700px)').matches;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ---------------------------------------------------------------- Leaflet, loaded on the first visit

let leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletP) return leafletP;
  const css = new Promise(res => {
    if (document.querySelector('link[data-leaflet]')) return res();
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = 'vendor/leaflet/leaflet.css'; l.dataset.leaflet = '1';
    l.onload = l.onerror = () => res();
    const ours = document.querySelector('link[href="css/map.css"]');
    if (ours) document.head.insertBefore(l, ours); else document.head.appendChild(l);
  });
  const js = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/leaflet/leaflet.js';
    s.onload = () => (window.L ? res() : rej(new Error('Leaflet missing')));
    s.onerror = () => { s.remove(); rej(new Error('Leaflet did not load')); };
    document.head.appendChild(s);
  });
  leafletP = Promise.all([css, js]).then(() => window.L).catch(e => { leafletP = null; throw e; });
  return leafletP;
}

// ---------------------------------------------------------------- travel between two places

/** Travel between two places; the real route arrives in the background. keep: false = not saved (your location). */
function getRoute(a, b, mode, keep = true) {
  const d = G.haversine(a, b);
  if (d < 40) return { meters: Math.round(d), minutes: 0, estimate: false, same: true };
  const k = G.legKey(a, b, mode);
  const hit = S.routes.get(k) || G.peekRoute(a, b, mode);
  if (hit) return hit;
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (G.MODES[mode].profile && online && !S.inflight.has(k) && Date.now() - (S.routeFail.get(k) || 0) > 120000) {
    S.inflight.add(k);
    G.route(a, b, mode, fetch, { keep }).then(r => {
      S.inflight.delete(k);
      if (r && !r.estimate) { S.routes.set(k, r); scheduleRefresh(); } else S.routeFail.set(k, Date.now());
    });
  }
  return G.estimate(a, b, mode);
}

// ---------------------------------------------------------------- the plan for a day or a week

function entryFrom(o, d) {
  let start = null, end = null;
  if (o.start) {
    const s = D.toMin(o.start);
    if (o.type === 'task') { start = s; end = s; }
    else {
      const e = D.toMin(o.end);
      if (o.date === o.endDate) { start = s; end = Math.max(s, e); }
      else if (d === o.date) { start = s; end = 1440; }
      else if (d === o.endDate) { if (!e) return null; start = 0; end = e; }
    }
  }
  const loc = String(o.item.location || '').trim();
  return { uid: `${o.key}|${d}`, key: o.key, id: o.id, type: o.type, title: o.title, date: d, start, end, color: o.color, loc, place: P.placeFor(loc), item: o.item };
}

/** Everything the map shows: stops in time order, legs between them, places still to find, errands. */
export function buildPlan(date, p) {
  const range = p.mapRange === 'week' ? 'week' : 'day';
  const mode = G.MODES[p.mapMode] ? p.mapMode : 'walk';
  const days = range === 'week' ? Cal.rangeFor('week', date, { ...p, showWeekends: true }).days : [date];
  const data = Cal.collect(days[0], days[days.length - 1], { ...p, showTasks: true, showNotes: false, showDone: false });
  const home = P.home();
  const useHome = !!(p.mapHome && home);
  const plan = { range, mode, date, days: [], home, useHome, errands: [], texts: [] };
  const hasLoc = o => !!String(o.item.location || '').trim() && !P.isVirtual(o.item.location);

  for (const d of days) {
    const entries = [];
    for (const o of data.evs) if (d >= o.date && d <= o.endDate && hasLoc(o)) { const e = entryFrom(o, d); if (e) entries.push(e); }
    for (const o of data.tasks) if (o.date === d && hasLoc(o)) entries.push(entryFrom(o, d));
    for (const e of entries) plan.texts.push(e.loc);
    const stops = entries.filter(e => e.place && e.start != null)
      .sort((a, b) => a.start - b.start || a.end - b.end || a.title.localeCompare(b.title));
    stops.forEach((s, i) => { s.n = i + 1; });
    const legs = [];
    if (useHome && stops.length) {
      const r = getRoute(home, stops[0].place, mode);
      legs.push({ kind: 'home-out', a: home, b: stops[0].place, to: stops[0], r, status: 'home', leaveBy: stops[0].start - r.minutes });
    }
    for (let i = 0; i + 1 < stops.length; i++) {
      const a = stops[i], b = stops[i + 1];
      const r = getRoute(a.place, b.place, mode);
      const c = G.connection(a.end, b.start, r.minutes);
      legs.push({ kind: 'leg', a: a.place, b: b.place, from: a, to: b, r, ...c });
      b.arrival = c.status;
    }
    if (useHome && stops.length) {
      const last = stops[stops.length - 1];
      const r = getRoute(last.place, home, mode);
      legs.push({ kind: 'home-in', a: last.place, b: home, from: last, r, status: 'home', arrive: last.end + r.minutes });
    }
    const moving = legs.filter(l => l.r.minutes > 0);
    const count = st => legs.filter(l => l.status === st).length;
    plan.days.push({
      date: d, entries, stops, legs,
      anytime: entries.filter(e => e.place && e.start == null),
      missing: entries.filter(e => !e.place),
      travel: moving.reduce((s, l) => s + l.r.minutes, 0),
      meters: moving.reduce((s, l) => s + l.r.meters, 0),
      estimated: moving.some(l => l.r.estimate),
      late: count('late'), overlap: count('overlap'), tight: count('tight'),
    });
  }

  // Open tasks without a date but with a place: shown with the stop they are closest to.
  if (range === 'day') {
    const hidden = new Set(p.hiddenCalendars || []);
    const stops = plan.days[0].stops;
    for (const t of store.items('task')) {
      const loc = String(t.location || '').trim();
      if (t.date || t.done || !loc || hidden.has(t.calendarId) || P.isVirtual(loc)) continue;
      plan.texts.push(loc);
      const e = { uid: `${t.id}|errand`, key: t.id, id: t.id, type: 'task', errand: true, title: t.title || '(No title)', date, start: null, end: null, color: calColor(t.calendarId), loc, place: P.placeFor(loc), item: t, prio: t.priority || 0 };
      if (e.place && stops.length) {
        let best = null;
        for (const s of stops) { const m = G.haversine(s.place, e.place); if (!best || m < best.m) best = { s, m }; }
        e.near = { stop: best.s, meters: best.m, minutes: G.estimate(best.s.place, e.place, 'walk').minutes };
      }
      plan.errands.push(e);
    }
    const far = e => (e.near ? e.near.meters : e.place ? 1e8 : 1e9);
    plan.errands.sort((a, b) => far(a) - far(b) || b.prio - a.prio || a.title.localeCompare(b.title));
  }
  return plan;
}

// ---------------------------------------------------------------- side panel

function whenText(e) {
  if (e.start == null) return '';
  return e.type === 'event' && e.end !== e.start ? `${fmtT(e.start)}–${fmtT(e.end)}` : fmtT(e.start);
}

function placeLine(pl) {
  return `${esc(pl.label)}${pl.detail ? ` · ${esc(pl.detail)}` : ''}${pl.approx ? ' · building' : ''}`;
}

function stopRow(e, badge, sub) {
  const time = e.start == null ? `<span class="mp-any">${e.errand ? 'no date' : 'any time'}</span>`
    : `<span class="mp-t">${fmtT(e.start)}</span>${e.type === 'event' && e.end !== e.start ? `<span class="mp-t2">${fmtT(e.end)}</span>` : ''}`;
  const warn = e.arrival === 'late' || e.arrival === 'overlap' ? ' late' : e.arrival === 'tight' ? ' tight' : '';
  return `<li class="mp-stop${warn}" data-uid="${esc(e.uid)}" style="--c:${e.color}">
    <button type="button" class="mp-main" data-map="focus" data-uid="${esc(e.uid)}">
      <span class="mp-badge${e.type === 'task' ? ' task' : ''}${e.start == null ? ' any' : ''}">${badge}</span>
      <span class="mp-when">${time}</span>
      <span class="mp-what"><b>${esc(e.title)}</b><small>${sub || placeLine(e.place)}</small></span>
    </button>
    <button type="button" class="ib sm mp-open" data-map="open" data-key="${esc(e.key)}" aria-label="Open ${esc(e.title)}" title="Open">${icon('chevron-right')}</button></li>`;
}

function legRow(l, mode) {
  const m = G.MODES[mode];
  const mins = l.r.minutes;
  const amount = `${l.r.estimate && mins ? '≈' : ''}${mins} min`;
  const dist = mins ? `<small>${G.fmtDist(l.r.meters)}</small>` : '';
  let note;
  if (l.kind === 'home-out') note = `From home · leave by <b>${fmtT(l.leaveBy)}</b>`;
  else if (l.kind === 'home-in') note = `Back home around <b>${fmtT(l.arrive)}</b>`;
  else if (l.status === 'same') note = l.a.key && l.a.key === l.b.key ? 'Same place' : 'Same building';
  else if (l.status === 'overlap') note = `These overlap by ${D.fmtDuration(-l.gap)}`;
  else if (l.status === 'late') note = `${l.gap > 0 ? `Only ${D.fmtDuration(l.gap)} between` : 'Back to back'} · about <b>${D.fmtDuration(-l.slack)} late</b>`;
  else if (l.status === 'tight') note = `Tight · leave right away (${D.fmtDuration(l.slack)} spare)`;
  else note = `Leave by <b>${fmtT(l.leaveBy)}</b> · ${D.fmtDuration(l.slack)} spare`;
  if (l.status === 'same') return `<li class="mp-leg same"><span class="mp-leg-go">${icon('pin')}${note}</span></li>`;
  return `<li class="mp-leg ${l.status}"><span class="mp-leg-go">${icon(m.icon)}<b>${amount}</b>${dist}</span><span class="mp-leg-note">${note}</span></li>`;
}

function missingRow(e) {
  const st = P.describe(e.loc).state;
  const msg = {
    pending: 'Looking it up…',
    missing: 'Not found automatically',
    retry: 'The place search is not reachable. Trying again soon.',
    unknown: typeof navigator !== 'undefined' && navigator.onLine === false ? 'Will be looked up when you are online' : 'Waiting to be looked up',
  }[st] || '';
  return `<li class="mp-miss" style="--c:${e.color}">
    <span class="mp-badge hollow">?</span>
    <span class="mp-what"><b>${esc(e.title)}</b><small>${esc(e.loc)}</small><small class="mp-state ${st}">${msg}</small></span>
    <span class="mp-acts"><button type="button" class="btn sm" data-map="pin" data-text="${esc(e.loc)}">${icon('pin-plus')}Pin</button>${st === 'missing' ? `<button type="button" class="btn sm ghost" data-map="retry" data-text="${esc(e.loc)}">Retry</button>` : ''}</span></li>`;
}

function errandRow(e) {
  if (!e.place) return missingRow(e);
  let sub = placeLine(e.place);
  if (e.near) {
    const n = e.near;
    sub = `${esc(e.place.label)} · ${n.meters < 650 ? `near stop ${n.stop.n}, ${n.minutes ? `${n.minutes} min walk` : 'right there'}` : `${G.fmtDist(n.meters)} from stop ${n.stop.n}`}`;
  }
  return stopRow(e, icon('check'), sub);
}

function nowCard(plan) {
  if (plan.range !== 'day' || plan.date !== D.today()) return '';
  const day = plan.days[0];
  if (!day.stops.length) return '';
  const nowM = D.nowMinutes();
  const cur = day.stops.find(s => s.start <= nowM && s.end > nowM);
  const idx = day.stops.findIndex(s => s.start > nowM);
  if (idx < 0) return `<div class="mp-now quiet">${cur ? `Now: <b>${esc(cur.title)}</b> until ${fmtT(cur.end)}. ` : ''}No more stops today.</div>`;
  const next = day.stops[idx];
  const fresh = S.me && Date.now() - S.me.at < 15 * 60000;
  const before = cur || (idx > 0 ? day.stops[idx - 1] : null);
  const origin = fresh ? { ...S.me, label: 'you', me: true } : before ? { ...before.place, label: before.title } : plan.home ? { ...plan.home, label: 'home' } : null;
  let go = '';
  if (origin) {
    const r = getRoute(origin, next.place, plan.mode, !origin.me);
    const leave = next.start - r.minutes;
    const inMin = leave - nowM;
    if (r.minutes === 0) go = `<span class="mp-now-go">${icon('pin')}${origin.me ? 'You are there already' : `Same building as ${esc(origin.label)}, no travel needed`}</span>`;
    else {
      const status = inMin > 1 ? `leave in <b>${D.fmtDuration(inMin)}</b> (${fmtT(leave)})` : inMin >= -2 ? '<b>leave now</b>' : `<b class="bad">${D.fmtDuration(-inMin)} behind</b>`;
      go = `<span class="mp-now-go">${icon(G.MODES[plan.mode].icon)}${r.estimate ? '≈' : ''}${r.minutes} min from ${esc(origin.label)} · ${status}</span>`;
    }
  }
  return `<div class="mp-now">
    ${cur ? `<span class="mp-now-cur">Now: ${esc(cur.title)} until ${fmtT(cur.end)}</span>` : ''}
    <span class="mp-now-next">Next: <b>${esc(next.title)}</b> at ${fmtT(next.start)}<small>${esc(next.place.label)}</small></span>
    ${go}
    ${fresh ? '' : `<button type="button" class="btn sm" data-map="locate">${icon('locate')}Use my location</button>`}</div>`;
}

function dayBody(plan) {
  const day = plan.days[0];
  const rows = [];
  const out = day.legs.find(l => l.kind === 'home-out');
  if (out) rows.push(legRow(out, plan.mode));
  for (const s of day.stops) {
    rows.push(stopRow(s, String(s.n)));
    const l = day.legs.find(x => x.from === s);
    if (l) rows.push(legRow(l, plan.mode));
  }
  const chips = [];
  if (day.stops.length) chips.push(`<span class="mp-chip">${plural(day.stops.length, 'stop')}</span>`);
  if (day.travel) chips.push(`<span class="mp-chip">${icon(G.MODES[plan.mode].icon)}${day.estimated ? '≈' : ''}${D.fmtDuration(day.travel)} · ${G.fmtDist(day.meters)}</span>`);
  if (day.late) chips.push(`<span class="mp-chip bad">${day.late} late</span>`);
  if (day.overlap) chips.push(`<span class="mp-chip bad">${day.overlap} overlapping</span>`);
  if (day.tight) chips.push(`<span class="mp-chip warn">${day.tight} tight</span>`);
  return `${nowCard(plan)}
    ${chips.length ? `<div class="mp-sum">${chips.join('')}</div>` : ''}
    ${rows.length ? `<ol class="mp-list">${rows.join('')}</ol>` : ''}
    ${day.anytime.length ? `<h4 class="mp-sub">Any time this day</h4><ul class="mp-list">${day.anytime.map(e => stopRow(e, e.type === 'task' ? icon('check') : '•')).join('')}</ul>` : ''}
    ${day.missing.length ? `<h4 class="mp-sub">Not on the map yet</h4><ul class="mp-list">${day.missing.map(missingRow).join('')}</ul>` : ''}
    ${day.entries.length ? '' : '<p class="empty">Nothing with a place on this day.<span class="hint"> Give an event or task a location (or type @place in quick add) and it shows up here in time order, with travel times between stops.</span></p>'}
    ${plan.errands.length ? `<div class="extra"><h4 class="mp-sub">Tasks with a place, no date</h4><ul class="mp-list">${plan.errands.map(errandRow).join('')}</ul></div>` : ''}`;
}

function weekBody(plan) {
  const today = D.today();
  const html = plan.days.map(dd => {
    const all = [...dd.stops, ...dd.anytime];
    if (!all.length && !dd.missing.length) return '';
    const [big, small] = Cal.dayHeading(dd.date, today);
    const bits = [esc(small)];
    if (dd.travel) bits.push(`${dd.estimated ? '≈' : ''}${D.fmtDuration(dd.travel)} travel`);
    if (dd.late + dd.overlap) bits.push(`<span class="bad">${dd.late + dd.overlap} too tight</span>`);
    else if (dd.tight) bits.push(`<span class="warn">${dd.tight} tight</span>`);
    const tag = D.DAY3[D.weekday(dd.date)].slice(0, 2);
    return `<section class="mp-day"><h4 class="mp-sub"><button type="button" data-map="day" data-date="${dd.date}" title="Show this day">${esc(big)}</button><small>${bits.join(' · ')}</small></h4>
      <ol class="mp-list">${all.map(e => stopRow(e, tag)).join('')}${dd.missing.map(missingRow).join('')}</ol></section>`;
  }).join('');
  return html || '<p class="empty">Nothing with a place this week.</p>';
}

function settingsBlock(plan, p) {
  const home = plan.home;
  return `<details class="mp-set"${S.settingsOpen ? ' open' : ''}><summary>${icon('sliders')}Map settings</summary>
    <div class="mp-set-in">
      <div class="mp-home"><span class="lbl">${icon('home')}Home</span>
        ${home ? `<p class="mp-home-now"><span>${esc(home.label)}</span><button type="button" class="btn sm ghost" data-map="home-clear">Remove</button></p>` : '<p class="faint">Not set. With a home address the map also plans your way in and back.</p>'}
        <div class="mp-home-row"><input id="mp-home-input" placeholder="${home ? 'New address or place' : 'Address or place'}" autocomplete="street-address" enterkeyhint="search" aria-label="Home address"><button type="button" class="btn sm" data-map="home-find">Find</button><button type="button" class="btn sm ghost" data-map="home-pin">${icon('pin-plus')}Pin</button></div>
        <label class="check-line"><input type="checkbox" data-map-check="mapHome"${p.mapHome && home ? ' checked' : ''}${home ? '' : ' disabled'}> Start and end each day at home</label>
      </div>
      <div class="set-row"><span class="set-lbl">Map style</span><div class="seg"><button type="button" class="${p.mapTiles !== 'osm' ? 'on' : ''}" data-map="tiles" data-v="auto">Clean</button><button type="button" class="${p.mapTiles === 'osm' ? 'on' : ''}" data-map="tiles" data-v="osm">Detailed</button></div></div>
      ${S.cartoOff ? '<p class="hint warn">The clean style didn’t load on this site, so OpenStreetMap tiles are shown. Check that your CARTO key allows this address (see the top of js/map.js).</p>' : ''}
      <p class="hint">Wrong spot? Drag its pin on the map. The new spot is used wherever that place appears and syncs to your other devices.</p>
      <button type="button" class="btn sm ghost" data-map="forget">${icon('refresh')}Look up all places again</button>
    </div></details>`;
}

function renderPanel(plan) {
  const p = store.prefs;
  const panel = S.el.querySelector('.map-panel');
  const inp = panel.querySelector('#mp-home-input');
  const keep = inp ? { v: inp.value, f: document.activeElement === inp, s: inp.selectionStart, e: inp.selectionEnd } : null;
  const top = panel.scrollTop;
  const week = plan.range === 'week';
  const [big, small] = week ? [Cal.viewTitle('week', plan.date, { ...p, showWeekends: true }), 'Week'] : Cal.dayHeading(plan.date, D.today());
  const modes = Object.entries(G.MODES).map(([k, m]) => `<button type="button" class="${plan.mode === k ? 'on' : ''}" data-map="mode" data-v="${k}" aria-pressed="${plan.mode === k}" title="${m.label}">${icon(m.icon)}<span>${m.label}</span></button>`).join('');
  panel.innerHTML = `
    <div class="mp-head">
      <div class="mp-date">
        <button type="button" class="ib" data-act="prev" aria-label="Previous ${week ? 'week' : 'day'}">${icon('chevron-left')}</button>
        <div class="mp-dtxt"><b>${esc(big)}</b><small>${esc(small)}</small></div>
        <button type="button" class="ib" data-act="next" aria-label="Next ${week ? 'week' : 'day'}">${icon('chevron-right')}</button>
        <button type="button" class="btn sm" data-act="today">Today</button>
      </div>
      <div class="mp-ctrls">
        <div class="seg" role="group" aria-label="Range"><button type="button" class="${week ? '' : 'on'}" data-map="range" data-v="day" aria-pressed="${!week}">Day</button><button type="button" class="${week ? 'on' : ''}" data-map="range" data-v="week" aria-pressed="${week}">Week</button></div>
        <div class="seg mp-modes" role="group" aria-label="Travel mode">${modes}</div>
      </div>
    </div>
    <div class="mp-body">${week ? weekBody(plan) : dayBody(plan)}</div>
    ${settingsBlock(plan, p)}
    <p class="mp-credits hint">Places from NavigaTUM and OpenStreetMap. Routes from the OpenStreetMap routing service. ≈ marks estimates; transit times are always estimates, so check the Directions link for exact connections.</p>`;
  if (keep) {
    const n = panel.querySelector('#mp-home-input');
    n.value = keep.v;
    if (keep.f) { n.focus({ preventScroll: true }); try { n.setSelectionRange(keep.s, keep.e); } catch { /* not a text field */ } }
  }
  panel.scrollTop = top;
  const om = S.openUid && S.markerByUid.get(S.openUid);
  if (om && om.kGroup) highlight(om.kGroup.entries.map(e => e.uid), false);
}

// ---------------------------------------------------------------- map drawing

function setTiles() {
  const key = cartoKey();
  const style = store.prefs.mapTiles === 'osm' || !key || S.cartoOff ? 'osm' : isDark() ? 'dark' : 'light';
  if (style === S.tileStyle && S.tiles) return;
  if (S.tiles) S.map.removeLayer(S.tiles);
  const osm = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
  if (style === 'osm') S.tiles = S.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: osm });
  else {
    S.tiles = S.L.tileLayer(`https://basemaps.cartocdn.com/rastertiles/${style === 'dark' ? 'dark_all' : 'voyager'}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(key)}`, {
      maxZoom: 20, attribution: `${osm} © <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>`,
    });
    watchCarto(S.tiles);
  }
  S.tiles.addTo(S.map);
  S.tileStyle = style;
  S.el.classList.toggle('dark-tiles', style === 'dark');
}

/** CARTO refuses every tile (403) when the key doesn't allow this site: use OpenStreetMap tiles for this session. */
function watchCarto(layer) {
  let loaded = 0, failed = 0;
  layer.on('tileload', () => { loaded++; });
  layer.on('tileerror', () => {
    if (loaded || ++failed < 4 || S.cartoOff || navigator.onLine === false) return;
    S.cartoOff = true;
    setTimeout(() => {
      if (!S.map || S.tiles !== layer) return;
      setTiles();
      if (S.plan) renderPanel(S.plan);
      toast('The CARTO map tiles didn’t load here, so the map switched to OpenStreetMap tiles.', { timeout: 7000 });
    }, 0);
  });
}

/** Metres per screen pixel at the current zoom. */
function mpp() {
  if (!S.map) return 1;
  const c = S.map.getCenter();
  return (40075016.686 * Math.cos((c.lat * Math.PI) / 180)) / 2 ** (S.map.getZoom() + 8);
}

function makeGroups(plan, within = 18) {
  const ents = plan.range === 'week'
    ? plan.days.flatMap(d => [...d.stops, ...d.anytime])
    : [...plan.days[0].stops, ...plan.days[0].anytime, ...plan.errands.filter(e => e.place)];
  const list = [];
  for (const e of ents) {
    let g = list.find(x => G.haversine(x, e.place) < within);
    if (!g) { g = { id: `${e.place.lat.toFixed(5)},${e.place.lng.toFixed(5)}`, lat: e.place.lat, lng: e.place.lng, place: e.place, entries: [], texts: new Set() }; list.push(g); }
    g.entries.push(e);
    g.texts.add(G.normKey(e.loc));
  }
  return list;
}

function markerHtml(g, week) {
  const ev = g.entries.filter(e => !e.errand);
  let label = '';
  if (week) {
    const days = [...new Set(ev.map(e => D.DAY3[D.weekday(e.date)].slice(0, 2)))];
    label = days.length > 2 ? `${ev.length}×` : days.join(' ');
  } else {
    const nums = ev.filter(e => e.n).map(e => e.n);
    label = nums.length > 4 ? `${nums.slice(0, 3).join('·')}…` : nums.join('·');
  }
  const errandOnly = !ev.length;
  const late = ev.some(e => e.arrival === 'late' || e.arrival === 'overlap');
  const tight = ev.some(e => e.arrival === 'tight');
  const cls = ['mk', errandOnly ? 'errand' : '', !errandOnly && ev.every(e => e.type === 'task') ? 'task' : '', !errandOnly && !label ? 'any' : '',
    label.length > 2 ? 'wide' : '', late ? 'late' : tight ? 'tight' : ''].filter(Boolean).join(' ');
  return `<div class="${cls}" style="--c:${(ev[0] || g.entries[0]).color}"><span>${errandOnly ? icon('check') : esc(label)}</span></div>`;
}

function popupHtml(g) {
  const plan = S.plan;
  const pl = g.place;
  const links = G.directionsLinks(pl, plan.mode);
  const many = new Set(g.entries.map(e => e.place.label)).size > 1;
  const rows = g.entries.map(e => {
    const when = [plan.range === 'week' ? D.DAY3[D.weekday(e.date)] : '', e.errand ? 'task, no date' : e.start == null ? 'any time' : whenText(e), many ? `· ${e.place.label}` : ''].filter(Boolean).join(' ');
    return `<button type="button" class="pp-row" data-map="open" data-key="${esc(e.key)}" style="--c:${e.color}"><i></i><span><b>${esc(e.title)}</b><small>${esc(when)}</small></span>${icon('chevron-right')}</button>`;
  }).join('');
  const head = many ? `<b>${new Set(g.entries.map(e => e.place.label)).size} places close together</b><small>Zoom in to see them apart</small>`
    : `<b>${esc(pl.label)}</b>${pl.detail || pl.approx ? `<small>${esc(pl.detail || '')}${pl.approx ? ' · building' : ''}</small>` : ''}`;
  return `<div class="pp"><div class="pp-place">${head}</div>
    <div class="pp-rows">${rows}</div>
    <div class="pp-links"><a href="${esc(links.google)}" target="_blank" rel="noopener">${icon('external')}Directions</a>${isApple() ? `<a href="${esc(links.apple)}" target="_blank" rel="noopener">Apple Maps</a>` : ''}<a href="${esc(links.osm)}" target="_blank" rel="noopener">OSM</a></div>
    ${g.texts.size === 1 ? '<p class="pp-hint">Wrong spot? Drag the pin.</p>' : ''}</div>`;
}

/** The point a fraction f of the way along a route. */
function pointAt(coords, f = 0.5) {
  if (coords.length < 2) return coords[0];
  const seg = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = G.haversine({ lat: coords[i - 1][0], lng: coords[i - 1][1] }, { lat: coords[i][0], lng: coords[i][1] });
    seg.push(d); total += d;
  }
  let acc = 0;
  for (let i = 0; i < seg.length; i++) {
    if (acc + seg[i] >= total * f) {
      const t = seg[i] ? (total * f - acc) / seg[i] : 0;
      return [coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t, coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t];
    }
    acc += seg[i];
  }
  return coords[coords.length - 1];
}

const legCoords = l => l.r.coords || [[l.a.lat, l.a.lng], [l.b.lat, l.b.lng]];

/** Where each leg's time label goes: on the route, away from pins and other labels; legs without room get none. */
function placeTags(plan, groups, px) {
  const tags = new Map();
  if (plan.range === 'week') return tags;
  const pins = groups.map(g => S.map.latLngToLayerPoint([g.lat, g.lng]));
  const used = [];
  for (const day of plan.days) {
    for (const l of day.legs) {
      if (!l.r.minutes || G.haversine(l.a, l.b) / px < 90) continue;
      for (const f of [0.5, 0.35, 0.65]) {
        const at = pointAt(legCoords(l), f);
        const pt = S.map.latLngToLayerPoint(at);
        if (pins.some(q => Math.abs(q.x - pt.x) < 46 && Math.abs(q.y - pt.y) < 27)) continue;
        if (used.some(q => Math.abs(q.x - pt.x) < 66 && Math.abs(q.y - pt.y) < 24)) continue;
        used.push(pt);
        tags.set(l, at);
        break;
      }
    }
  }
  return tags;
}

function drawMap(plan) {
  const L = S.L;
  setTiles();
  const week = plan.range === 'week';
  const px = mpp();
  const groups = makeGroups(plan, Math.max(18, px * 26));
  const htmls = groups.map(g => markerHtml(g, week));
  const tags = placeTags(plan, groups, px);
  const sig = JSON.stringify([
    week, plan.mode, plan.useHome || !groups.length ? plan.home && [plan.home.lat, plan.home.lng, plan.home.label] : 0,
    groups.map((g, i) => [g.id, htmls[i], g.texts.size, g.entries.map(e => [e.uid, e.start, e.end, e.title, e.place.label])]),
    plan.days.map(d => d.legs.map(l => [l.status, l.r.minutes, l.r.meters, !!l.r.estimate, !!l.r.coords, l.a.lat, l.a.lng, l.b.lat, l.b.lng, tags.has(l)])),
  ]);
  if (sig === S.drawSig) return;
  S.drawSig = sig;
  S.redrawing = true;
  S.layer.clearLayers();
  S.markerByUid = new Map();
  for (const day of plan.days) {
    for (const l of day.legs) {
      if (!l.r.minutes) continue;
      const coords = legCoords(l);
      const st = l.kind === 'leg' ? l.status : 'home';
      S.layer.addLayer(L.polyline(coords, { className: `rt-case${week ? ' wk' : ''}`, weight: week ? 6 : 9, interactive: false }));
      S.layer.addLayer(L.polyline(coords, { className: `rt rt-${st}${l.r.estimate ? ' rt-est' : ''}${week ? ' wk' : ''}`, weight: week ? 3 : 5, interactive: false }));
      if (tags.has(l)) {
        S.layer.addLayer(L.marker(tags.get(l), {
          icon: L.divIcon({ className: 'leg-wrap', html: `<span class="leg-tag ${st}">${icon(G.MODES[plan.mode].icon)}${l.r.estimate ? '≈' : ''}${l.r.minutes} min</span>`, iconSize: [0, 0] }),
          interactive: false, keyboard: false,
        }));
      }
    }
  }
  if (plan.home && (plan.useHome || !groups.length)) {
    const hm = L.marker([plan.home.lat, plan.home.lng], {
      icon: L.divIcon({ className: 'mk-wrap', html: `<div class="mk home">${icon('home')}</div>`, iconSize: [0, 0], popupAnchor: [0, -16] }),
      title: 'Home', zIndexOffset: -100,
    });
    hm.bindPopup(`<div class="pp"><div class="pp-place"><b>Home</b><small>${esc(plan.home.label)}</small></div></div>`, { className: 'kp' });
    S.layer.addLayer(hm);
  }
  groups.forEach((g, i) => {
    const draggable = g.texts.size === 1;
    const m = L.marker([g.lat, g.lng], {
      icon: L.divIcon({ className: 'mk-wrap', html: htmls[i], iconSize: [0, 0], popupAnchor: [0, -15] }),
      draggable, autoPan: true, title: g.entries.map(e => e.title).join(', '), riseOnHover: true,
      zIndexOffset: g.entries.some(e => !e.errand) ? 200 : 0,
    });
    m.kGroup = g;
    m.bindPopup(() => popupHtml(g), { className: 'kp', maxWidth: 300, minWidth: 220, autoPanPadding: [24, 24] });
    const mine = () => g.entries.some(e => e.uid === S.openUid);
    m.on('popupopen', () => { if (!mine()) S.openUid = g.entries[0].uid; highlight(g.entries.map(e => e.uid)); });
    m.on('popupclose', () => { if (!S.redrawing && mine()) { S.openUid = null; highlight([], false); } });
    if (draggable) {
      m.on('dragend', ev => {
        const ll = ev.target.getLatLng();
        S.openUid = null;
        P.savePin(g.entries[0].loc, ll.lat, ll.lng);
        toast('Pin moved. Everything at this place uses the new spot.');
      });
    }
    S.layer.addLayer(m);
    for (const e of g.entries) S.markerByUid.set(e.uid, m);
  });
  S.redrawing = false;
  if (S.openUid) { const m = S.markerByUid.get(S.openUid); if (m) m.openPopup(); else S.openUid = null; }
}

function drawMe() {
  if (!S.meLayer) return;
  S.meLayer.clearLayers();
  if (!S.me) return;
  S.meLayer.addLayer(S.L.circle([S.me.lat, S.me.lng], { radius: Math.min(S.me.acc || 30, 400), className: 'me-acc', interactive: false }));
  S.meLayer.addLayer(S.L.marker([S.me.lat, S.me.lng], { icon: S.L.divIcon({ className: 'mk-wrap', html: '<div class="me-dot"></div>', iconSize: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: 500 }));
}

function fitPoints(plan) {
  const pts = [];
  for (const d of plan.days) for (const e of [...d.stops, ...d.anytime]) pts.push([e.place.lat, e.place.lng]);
  if (plan.useHome && pts.length) pts.push([plan.home.lat, plan.home.lng]);
  if (!pts.length) for (const e of plan.errands) if (e.place) pts.push([e.place.lat, e.place.lng]);
  return pts;
}

function fit(plan) {
  const pts = fitPoints(plan);
  S.fitting = true;
  try {
    if (pts.length > 1) S.map.fitBounds(pts, { padding: [44, 44], maxZoom: 17, animate: false });
    else if (pts.length === 1) S.map.setView(pts[0], 17, { animate: false });
    else if (plan.home) S.map.setView([plan.home.lat, plan.home.lng], 15, { animate: false });
    else {
      const known = store.places();
      if (known.length) S.map.fitBounds(known.map(k => [k.lat, k.lng]), { padding: [44, 44], maxZoom: 15, animate: false });
      else S.map.setView(GARCHING, 15, { animate: false });
    }
  } finally { S.fitting = false; }
}

function highlight(uids, scroll = true) {
  if (!S.el) return;
  S.el.querySelectorAll('.mp-stop.on').forEach(x => x.classList.remove('on'));
  let first = null;
  for (const u of uids) {
    const li = S.el.querySelector(`.mp-stop[data-uid="${CSS.escape(u)}"]`);
    if (li) { li.classList.add('on'); first = first || li; }
  }
  if (first && scroll && wide()) first.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function focusUid(uid) {
  const m = S.markerByUid.get(uid);
  if (!m || !S.map) return false;
  const e = m.kGroup.entries.find(x => x.uid === uid);
  S.autoFit = false;
  S.openUid = uid;
  S.map.setView(e ? [e.place.lat, e.place.lng] : m.getLatLng(), Math.max(S.map.getZoom(), 17));
  m.openPopup();
  return true;
}

function applyFocus(plan) {
  const key = S.focusKey;
  S.focusKey = null;
  const id = String(key).split('@')[0];
  const all = [...plan.days.flatMap(d => d.entries), ...plan.errands];
  const e = all.find(x => x.key === key) || all.find(x => x.id === id);
  if (!e) { toast('That item has no place on this day.'); return; }
  if (!e.place) { toast(`“${P.shortLabel(e.loc)}” is not on the map yet. Tap Pin to place it yourself.`); return; }
  setTimeout(() => focusUid(e.uid), 60);
}

// ---------------------------------------------------------------- play the day

const frame = () => new Promise(r => requestAnimationFrame(r));
const wait = ms => new Promise(r => setTimeout(r, ms));

async function along(coords, ms, token) {
  const pts = coords.map(c => ({ lat: c[0], lng: c[1] }));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + G.haversine(pts[i - 1], pts[i]));
  const total = cum[cum.length - 1] || 1;
  const t0 = performance.now();
  for (;;) {
    if (S.play !== token || !S.runner) return false;
    const t = Math.min(1, (performance.now() - t0) / ms);
    const d = t * total;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const f = Math.max(0, Math.min(1, (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)));
    S.runner.setLatLng([pts[i - 1].lat + (pts[i].lat - pts[i - 1].lat) * f, pts[i - 1].lng + (pts[i].lng - pts[i - 1].lng) * f]);
    if (t >= 1) return true;
    await frame();
  }
}

async function play() {
  if (S.play) { stopPlay(); return; }
  const plan = S.plan;
  const day = plan && plan.days[0];
  if (!S.map || !day || plan.range !== 'day' || !day.stops.length) { toast('Pick a day with places to play it.'); return; }
  const token = {};
  S.play = token;
  S.map.closePopup();
  updatePlayButton();
  S.autoFit = true; S.fitSig = '';
  fit(plan);
  const out = day.legs.find(l => l.kind === 'home-out');
  const start = out ? out.a : day.stops[0].place;
  S.runner = S.L.marker([start.lat, start.lng], { icon: S.L.divIcon({ className: 'mk-wrap', html: '<div class="runner"></div>', iconSize: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(S.map);
  const steps = out ? [out] : [];
  for (const s of day.stops) { steps.push({ stop: s }); const l = day.legs.find(x => x.from === s); if (l) steps.push(l); }
  for (const step of steps) {
    if (S.play !== token) break;
    if (step.stop) { highlight([step.stop.uid]); S.runner.setLatLng([step.stop.place.lat, step.stop.place.lng]); await wait(700); continue; }
    if (!step.r.minutes) continue;
    const coords = legCoords(step);
    if (!(await along(coords, Math.max(700, Math.min(2800, step.r.minutes * 140)), token))) break;
  }
  if (S.play === token) { await wait(400); stopPlay(); }
}

function stopPlay() {
  S.play = null;
  if (S.runner && S.map) S.map.removeLayer(S.runner);
  S.runner = null;
  updatePlayButton();
}

function updatePlayButton() {
  const b = S.el && S.el.querySelector('[data-map="play"]');
  if (!b) return;
  b.innerHTML = icon(S.play ? 'pause' : 'play');
  b.setAttribute('aria-label', S.play ? 'Stop' : 'Play the day');
  b.title = S.play ? 'Stop' : 'Play the day';
  b.classList.toggle('on', !!S.play);
}

// ---------------------------------------------------------------- pinning, location, home

function startPin(target) {
  if (!S.map) { toast('The map is not loaded yet.'); return; }
  S.pin = target;
  S.el.classList.add('pinning');
  const banner = S.el.querySelector('.map-banner');
  banner.innerHTML = `<span>${icon('pin-plus')}Tap the map where ${target.home ? 'home is' : `“${esc(P.shortLabel(target.text))}” is`}</span><button type="button" class="btn sm" data-map="cancel-pin">Cancel</button>`;
  banner.hidden = false;
}

function endPin() {
  S.pin = null;
  if (!S.el) return;
  S.el.classList.remove('pinning');
  const banner = S.el.querySelector('.map-banner');
  if (banner) banner.hidden = true;
}

function locate() {
  if (!navigator.geolocation) { toast('This browser cannot share your location.'); return; }
  toast('Finding you…', { timeout: 2500 });
  navigator.geolocation.getCurrentPosition(pos => {
    S.me = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, at: Date.now() };
    if (S.map) {
      drawMe();
      S.autoFit = false;
      const pts = S.plan ? fitPoints(S.plan) : [];
      const near = pts.filter(q => G.haversine(S.me, { lat: q[0], lng: q[1] }) < 30000);
      if (near.length) S.map.fitBounds([[S.me.lat, S.me.lng], ...near], { padding: [44, 44], maxZoom: 17 });
      else S.map.setView([S.me.lat, S.me.lng], Math.max(S.map.getZoom(), 16));
    }
    scheduleRefresh();
  }, err => toast(err.code === 1 ? 'Location access is blocked. Allow it for this site in the browser settings.' : 'Could not get your location right now.'),
  { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}

async function findHome() {
  const inp = S.el && S.el.querySelector('#mp-home-input');
  const q = inp ? inp.value.trim() : '';
  if (!q) { toast('Type an address, or use Pin to tap it on the map.'); return; }
  const c = G.parseCoords(q);
  if (c) { inp.value = ''; P.setHome(c.lat, c.lng, q, 'coords'); toast('Home saved.'); return; }
  toast('Searching…', { timeout: 2000 });
  try {
    const hit = await G.resolveOnline(q, { bias: P.bias() });
    if (!hit) { toast('Nothing found. Try a fuller address, or pin it on the map.'); return; }
    const n = S.el && S.el.querySelector('#mp-home-input');
    if (n) n.value = '';
    P.setHome(hit.lat, hit.lng, [hit.label, hit.detail].filter(Boolean).join(', '), hit.src);
    toast(`Home set: ${hit.label}`);
  } catch { toast('The address search is not reachable. Check your connection.'); }
}

// ---------------------------------------------------------------- page lifecycle

function onClick(e) {
  const b = e.target.closest('[data-map]');
  if (!b || !S.el || !S.el.contains(b)) return;
  const v = b.dataset.v;
  switch (b.dataset.map) {
    case 'range': store.setPrefs({ mapRange: v }); break;
    case 'mode': store.setPrefs({ mapMode: v }); break;
    case 'tiles': store.setPrefs({ mapTiles: v }); break;
    case 'day': store.setPrefs({ mapRange: 'day' }, true); S.setDate(b.dataset.date); break;
    case 'focus': if (!focusUid(b.dataset.uid)) toast('Not on the map yet.'); break;
    case 'open': S.openItem(b.dataset.key); break;
    case 'pin': startPin({ text: b.dataset.text }); break;
    case 'retry': P.retry(b.dataset.text); update(); break;
    case 'cancel-pin': endPin(); break;
    case 'locate': locate(); break;
    case 'fit': if (S.plan && S.map) { fit(S.plan); S.autoFit = true; S.fitSig = JSON.stringify(fitPoints(S.plan)); } break;
    case 'play': play(); break;
    case 'grow': S.big = !S.big; S.el.classList.toggle('big', S.big); break;
    case 'home-pin': startPin({ home: true }); break;
    case 'home-find': findHome(); break;
    case 'home-clear': store.removePlaces([P.HOME_ID]); store.setPrefs({ mapHome: false }); break;
    case 'forget': P.forgetLookups(); S.routes.clear(); S.routeFail.clear(); toast('Places will be looked up again.'); break;
    case 'reload': retryLoad(); break;
    default: break;
  }
}

function bind(el) {
  el.addEventListener('click', onClick);
  el.addEventListener('change', e => { const k = e.target.dataset && e.target.dataset.mapCheck; if (k) store.setPrefs({ [k]: e.target.checked }); });
  el.addEventListener('toggle', e => { if (e.target.classList && e.target.classList.contains('mp-set')) S.settingsOpen = e.target.open; }, true);
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.id === 'mp-home-input') { e.preventDefault(); findHome(); }
  });
}

let globalsBound = false;
function bindGlobals() {
  if (globalsBound) return;
  globalsBound = true;
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.pin) endPin(); });
  try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.map) setTiles(); }); } catch { /* old browser */ }
}

function initMap() {
  const L = S.L;
  bindGlobals();
  S.map = L.map(S.el.querySelector('.map-canvas'), { zoomControl: false, worldCopyJump: true, center: GARCHING, zoom: 15 });
  S.map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  L.control.zoom({ position: 'bottomright' }).addTo(S.map);
  S.layer = L.layerGroup().addTo(S.map);
  S.meLayer = L.layerGroup().addTo(S.map);
  S.map.on('movestart zoomstart', () => { if (!S.fitting) S.autoFit = false; });
  S.map.on('zoomend', () => { if (S.plan && !S.redrawing) drawMap(S.plan); });
  S.map.on('click', ev => {
    if (!S.pin) return;
    const { lat, lng } = ev.latlng;
    if (S.pin.home) { P.setHome(lat, lng, 'Home (pinned)', 'pin'); toast('Home pinned.'); }
    else { P.savePin(S.pin.text, lat, lng); toast('Pinned. Everything at this place now shows here.'); }
    endPin();
  });
  if ('ResizeObserver' in window) {
    S.ro = new ResizeObserver(() => { if (!S.map) return; S.fitting = true; S.map.invalidateSize(); S.fitting = false; });
    S.ro.observe(S.el.querySelector('.map-area'));
  }
  drawMe();
}

function scheduleRefresh() {
  clearTimeout(S.refresh);
  S.refresh = setTimeout(() => { if (S.el && S.el.isConnected) update(); }, 250);
}

function update() {
  if (!S.el) return;
  const plan = buildPlan(S.date, store.prefs);
  S.plan = plan;
  renderPanel(plan);
  if (S.map) {
    const ctx = `${plan.range}|${plan.date}`;
    const sig = JSON.stringify(fitPoints(plan));
    if (S.fitCtx !== ctx) { S.fitCtx = ctx; S.autoFit = true; S.fitSig = ''; S.openUid = null; }
    if (S.autoFit && S.fitSig !== sig) { fit(plan); S.fitSig = sig; }
    drawMap(plan);
    if (S.focusKey) applyFocus(plan);
  }
  P.lookupMissing(plan.texts, scheduleRefresh);
}

async function retryLoad() {
  const el = S.el;
  if (!el) return;
  el.querySelector('.map-area').classList.remove('failed');
  let L;
  try { L = await loadLeaflet(); } catch {
    if (S.el === el) el.querySelector('.map-area').classList.add('failed');
    return;
  }
  if (S.el !== el || !el.isConnected || S.map) return;
  S.failed = false;
  S.L = L;
  initMap();
  update();
}

/** Shows (or refreshes) the map page inside `view`. */
export async function show(view, { date, openItem, setDate }) {
  S.date = date;
  if (openItem) S.openItem = openItem;
  if (setDate) S.setDate = setDate;
  if (S.el && view.contains(S.el)) { update(); return; }
  leave();
  view.innerHTML = `<div class="mapwrap${S.big ? ' big' : ''}">
    <aside class="map-panel" aria-label="Places and travel"></aside>
    <div class="map-area">
      <div class="map-canvas" role="region" aria-label="Map"></div>
      <div class="map-fail"><p>The map needs an internet connection the first time.</p><button type="button" class="btn sm" data-map="reload">${icon('refresh')}Try again</button></div>
      <div class="map-banner" hidden></div>
      <div class="map-tools">
        <button type="button" class="ib" data-map="locate" aria-label="Show my location" title="Show my location">${icon('locate')}</button>
        <button type="button" class="ib" data-map="fit" aria-label="Show all places" title="Show all places">${icon('fit')}</button>
        <button type="button" class="ib" data-map="play" aria-label="Play the day" title="Play the day">${icon('play')}</button>
        <button type="button" class="ib mt-grow" data-map="grow" aria-label="Bigger map" title="Bigger map">${icon('chevron-down')}</button>
      </div>
    </div></div>`;
  const el = view.querySelector('.mapwrap');
  S.el = el;
  bind(el);
  if (!S.pruned) { S.pruned = true; try { P.prune(); } catch { /* not important */ } }
  update();
  let L;
  try { L = await loadLeaflet(); } catch {
    if (S.el === el) { S.failed = true; el.querySelector('.map-area').classList.add('failed'); }
    return;
  }
  if (S.el !== el || !el.isConnected) return;
  S.L = L;
  initMap();
  update();
}

/** Called before another page replaces the map. */
export function leave() {
  stopPlay();
  S.pin = null;
  clearTimeout(S.refresh);
  if (S.ro) { S.ro.disconnect(); S.ro = null; }
  if (S.map) { S.map.remove(); S.map = null; }
  S.el = null; S.tiles = null; S.tileStyle = ''; S.layer = null; S.meLayer = null; S.failed = false;
  S.drawSig = ''; S.fitCtx = ''; S.fitSig = ''; S.openUid = null;
  S.markerByUid = new Map();
}

/** Opens the map focused on one item (key = id@date, or the id of a task without a date). */
export function setFocus(key) { S.focusKey = key; }

/** Once a minute: refresh the "next stop" card without redrawing the map. */
export function tick() {
  if (!S.el || !S.plan || S.play) return;
  const card = S.el.querySelector('.mp-now');
  if (!card) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = nowCard(buildPlan(S.date, store.prefs));
  if (tmp.firstElementChild) card.replaceWith(tmp.firstElementChild);
}
