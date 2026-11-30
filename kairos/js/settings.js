// Settings page: display toggles, appearance, calendars, sync, reminders, Apple Calendar, import/export.
import { store, PALETTE, ACCENTS, storageAvailable } from './store.js';
import * as D from './dates.js';
import { esc, icon, toast, ask, openForm, confirmDanger, downloadText, readFile, $ } from './ui.js';
import { parseIcs, buildIcs } from './ics.js';
import { canonical, mergeDocs, normalizeDoc } from './merge.js';
import { status as syncStatus, runSync, checkRepo, makeSetupCode, readSetupCode, describeError } from './sync.js';
import { installPack, packInstalled, QM2_GROUPS, QH_GROUPS } from './starter.js';
import { downloadAll, enableFeed, disableFeed, feedError, webcalUrl, feedUrl, scheduleFeed, inFeed, feedItems } from './applecal.js';

export const VERSION = '1.3.0';

const isApple = typeof navigator !== 'undefined' && /iPhone|iPad|Macintosh/.test(navigator.userAgent || '');

function appleCard() {
  const p = store.prefs;
  const f = p.appleFeed;
  const connected = !!(store.sync && store.sync.token);
  const { events, tasks } = feedItems();
  const alertOpts = [[0, 'No alert'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before']];
  const when = f && f.at ? new Date(f.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  let live;
  if (!connected) live = `<p class="hint">First connect <b>Sync across devices</b> above. The link is a private file in your GitHub account that Kairos keeps up to date.</p>`;
  else if (!f) live = `<div class="btn-row"><button type="button" class="btn primary" data-set="feed-on">${icon('link')}Get my calendar link</button></div>
      <p class="hint">Your GitHub token needs one more permission for this: on GitHub, Settings → Developer settings → Fine-grained tokens → your Kairos token → Account permissions → <b>Gists: Read and write</b>.</p>`;
  else live = `<div class="btn-row"><a class="btn primary" href="${esc(webcalUrl(f))}" data-feed-sub>${icon('calendar')}Subscribe in Calendar</a>
      <button type="button" class="btn" data-set="feed-copy">${icon('copy')}Copy link</button>
      <button type="button" class="btn ghost danger" data-set="feed-off">Turn off</button></div>
      ${f.error ? `<p class="sync-msg">${esc(f.error)}</p>` : `<p class="faint">Kept up to date from this device${when ? ` · last checked ${esc(when)}` : ''}.</p>`}
      <p class="hint">Tap <b>Subscribe in Calendar</b> on your iPhone, iPad or Mac (on a Mac you can pick iCloud as the location, so it shows on all your Apple devices). Calendar checks the link for changes by itself, about every hour. Anyone who has the link can read it, so keep it to yourself. Google Calendar: Other calendars → From URL, with the copied link.</p>`;
  return `<section class="card" id="set-apple"><h2>${icon('calendar')}Apple Calendar</h2>
    <p class="hint">Put your schedule into the Calendar app on your iPhone, iPad and Mac. The Calendar app then gives the alerts, even when Kairos is closed.</p>
    <div class="set-row ac-row"><span class="set-lbl">Calendars</span><div class="ac-cals">${store.calendars().map(c => `<label class="ac-cal" style="--c:${PALETTE[c.color] || c.color}"><input type="checkbox" data-apple-cal="${c.id}"${inFeed(c) ? ' checked' : ''}><i></i>${esc(c.name)}</label>`).join('')}</div></div>
    <div class="set-row"><span class="set-lbl">Alert</span><select data-apple-alert aria-label="Alert before events">${alertOpts.map(([v, l]) => `<option value="${v}"${(Number.isFinite(p.appleAlert) ? p.appleAlert : 10) === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    ${toggle('appleTasks', 'Timed tasks too', 'Tasks with a time, like exam study sessions, show as events')}
    <p class="faint ac-count">${events.length} event${events.length === 1 ? '' : 's'}${tasks.length ? ` and ${tasks.length} timed task${tasks.length === 1 ? '' : 's'}` : ''} go out.</p>
    <h3 class="ac-h">${icon('refresh')}Live link <small class="faint">stays in sync</small></h3>
    ${live}
    <h3 class="ac-h">${icon('download')}One-time file</h3>
    <div class="btn-row"><button type="button" class="btn" data-set="apple-dl">${icon('download')}Download .ics</button></div>
    <p class="hint">${isApple ? '' : ''}Mac: open the file and pick a calendar. iPhone: do it in Safari (not the Home Screen app), tap the downloads button, the file, then <b>Add All</b>. Adding a file again does not update events that are already there, so add it to a calendar of its own (say “Kairos”) and delete that calendar before adding a newer file.</p>
  </section>`;
}

const toggle = (pref, title, sub) => {
  const on = !!store.prefs[pref];
  return `<label class="toggle"><span class="tg-text"><b>${title}</b>${sub ? `<small class="hint">${sub}</small>` : ''}</span><input type="checkbox" data-pref="${pref}"${on ? ' checked' : ''}><i class="sw" aria-hidden="true"></i></label>`;
};

const seg = (pref, opts, label) => `<div class="set-row"><span class="set-lbl">${label}</span><div class="seg" role="radiogroup" aria-label="${label}">${opts.map(([v, l]) =>
  `<button type="button" role="radio" aria-checked="${String(store.prefs[pref]) === String(v)}" class="${String(store.prefs[pref]) === String(v) ? 'on' : ''}" data-pref-set="${pref}" data-v="${v}">${l}</button>`).join('')}</div></div>`;

function hourOptions(sel) {
  let o = '';
  for (let h = 0; h <= 24; h++) o += `<option value="${h}"${h === sel ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`;
  return o;
}

function syncInner() {
  const cfg = store.sync;
  const st = syncStatus;
  if (cfg && cfg.token) {
    const when = cfg.lastSync ? new Date(cfg.lastSync).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'not yet';
    const label = { ok: 'Synced', idle: 'Connected', pending: 'Changes waiting', syncing: 'Syncing…', offline: 'Offline', error: 'Problem', auth: 'Token problem', off: 'Off' }[st.state] || st.state;
    return `<div class="sync-state ${st.state}"><span class="sync-dot"></span><b>${label}</b><span class="faint">Last sync ${esc(when)}</span></div>
      ${st.message && st.state !== 'ok' ? `<p class="sync-msg">${esc(st.message)}</p>` : ''}
      <p class="mono-line">${icon('cloud')}${esc(cfg.owner)}/${esc(cfg.repo)} · ${esc(cfg.path)}${cfg.branch ? ` · ${esc(cfg.branch)}` : ''}</p>
      <div class="btn-row"><button type="button" class="btn primary" data-set="sync-now">${icon('refresh')}Sync now</button>
      <button type="button" class="btn" data-set="copy-code">${icon('copy')}Copy setup code</button>
      <button type="button" class="btn ghost danger" data-set="disconnect">Disconnect</button></div>
      <p class="note-line">The setup code holds your token. Paste it on your other devices (Settings → Sync) to connect them in one step, and keep it private.</p>`;
  }
  return `<ol class="steps">
      <li>On GitHub, create a <b>private</b> repository, for example <code>kairos-data</code>.</li>
      <li>Create a fine-grained token (Settings → Developer settings → Personal access tokens) for that one repository with <b>Contents: Read and write</b>.</li>
      <li>Enter the details below. Your data is saved as one JSON file and every sync is a commit, so the history doubles as a backup.</li></ol>
    <form class="sync-form" data-form="sync">
      <label>GitHub user or organisation<input name="owner" required autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="your-name"></label>
      <label>Private repository<input name="repo" required autocapitalize="off" spellcheck="false" placeholder="kairos-data"></label>
      <label>File in the repository<input name="path" value="kairos-data.json" autocapitalize="off" spellcheck="false"></label>
      <label>Branch <span class="faint">(optional)</span><input name="branch" autocapitalize="off" spellcheck="false" placeholder="default branch"></label>
      <label class="wide">Token<input name="token" type="password" required autocomplete="off" spellcheck="false" placeholder="github_pat_…"></label>
      <div class="btn-row wide"><button type="submit" class="btn primary">${icon('cloud')}Connect and sync</button></div>
    </form>
    <details class="setup-code"><summary>Have a setup code from another device?</summary>
      <form class="code-form" data-form="code"><input name="code" autocomplete="off" spellcheck="false" placeholder="KAIROS1.…" aria-label="Setup code"><button type="submit" class="btn">Use code</button></form>
    </details>`;
}

export function updateSyncBlock() {
  const el = $('#sync-inner');
  if (el && !el.querySelector('form[data-form="sync"]:focus-within')) el.innerHTML = syncInner();
}

export function renderSettings() {
  const p = store.prefs;
  const cals = store.calendars();
  return `<div class="page settings-page">
  <section class="card" id="set-display"><h2>${icon('eye')}Show or hide</h2>
    <p class="hint">Turn off what you don't need. The eye button in the top bar switches details on and off quickly.</p>
    ${toggle('showDetails', 'Details', 'Locations, descriptions and notes inside the calendar and lists')}
    ${toggle('showTasks', 'Tasks on the calendar')}
    ${toggle('showNotes', 'Dated notes on the calendar')}
    ${toggle('showDone', 'Completed tasks on the calendar')}
    ${toggle('showWeekends', 'Weekends in week view')}
    ${toggle('weekNumbers', 'Week numbers')}
    ${toggle('minimal', 'Minimal interface', 'Hides tips, examples and the extra sidebar cards')}
  </section>

  <section class="card" id="set-look"><h2>${icon('sun')}Appearance</h2>
    ${seg('theme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], 'Theme')}
    <div class="set-row"><span class="set-lbl">Accent</span><div class="swatches" role="radiogroup" aria-label="Accent colour">${Object.entries(ACCENTS).map(([k, v]) =>
      `<button type="button" role="radio" aria-checked="${p.accent === k}" aria-label="${k}" class="swatch${p.accent === k ? ' on' : ''}" style="--c:${v}" data-pref-set="accent" data-v="${k}"></button>`).join('')}</div></div>
    ${seg('density', [['comfortable', 'Comfortable'], ['compact', 'Compact']], 'Density')}
    ${seg('weekStart', [[1, 'Monday'], [0, 'Sunday']], 'Week starts')}
    ${seg('h12', [[false, '24-hour'], [true, '12-hour']], 'Clock')}
    <div class="set-row"><span class="set-lbl">Working hours</span><span class="inline-sel"><select data-pref-num="dayStart" aria-label="Day starts">${hourOptions(p.dayStart)}</select> to <select data-pref-num="dayEnd" aria-label="Day ends">${hourOptions(p.dayEnd)}</select></span></div>
    <div class="set-row"><span class="set-lbl">New events last</span><select data-pref-num="defaultDuration" aria-label="Default length">${[15, 30, 45, 60, 90, 120].map(m => `<option value="${m}"${p.defaultDuration === m ? ' selected' : ''}>${D.fmtDuration(m)}</option>`).join('')}</select></div>
  </section>

  <section class="card" id="set-cals"><h2>${icon('calendar')}Calendars and lists</h2>
    <p class="hint">Events, tasks and notes each belong to one of these. Hidden ones disappear from the calendar on this device only.</p>
    <ul class="cal-list">${cals.map(c => `<li style="--c:${PALETTE[c.color] || c.color}">
      <button type="button" class="cal-color" data-set="cal-color" data-id="${c.id}" aria-label="Change colour of ${esc(c.name)}"><i></i></button>
      <input value="${esc(c.name)}" data-cal-name="${c.id}" aria-label="Name" maxlength="40">
      <label class="mini-toggle" title="Show on calendar"><input type="checkbox" data-cal-vis="${c.id}"${p.hiddenCalendars.includes(c.id) ? '' : ' checked'}>${icon('eye')}</label>
      <button type="button" class="ib sm" data-set="cal-del" data-id="${c.id}" aria-label="Delete ${esc(c.name)}"${cals.length < 2 ? ' disabled' : ''}>${icon('trash')}</button></li>`).join('')}</ul>
    <div class="btn-row"><button type="button" class="btn" data-set="cal-add">${icon('plus')}New calendar</button>
      <label class="inline-sel">Default <select data-pref-str="defaultCalendar" aria-label="Default calendar">${cals.map(c => `<option value="${c.id}"${p.defaultCalendar === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label></div>
  </section>

  <section class="card" id="set-sync"><h2>${icon('cloud')}Sync across devices</h2><div id="sync-inner">${syncInner()}</div></section>

  <section class="card" id="set-rem"><h2>${icon('bell')}Reminders</h2>
    <p class="hint">Alerts work while Kairos is open (or installed and running). Web pages cannot wake a closed app, so for alerts on a locked phone use <b>Apple Calendar</b> below.</p>
    <div class="set-row"><span class="set-lbl">Alert before events</span><select data-pref-num="reminders" aria-label="Alert before events">${[[0, 'Off'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [60, '1 hour']].map(([v, l]) => `<option value="${v}"${p.reminders === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    ${typeof Notification !== 'undefined' && Notification.permission !== 'granted' ? `<button type="button" class="btn" data-set="notify">${icon('bell')}Allow system notifications</button>` : ''}
  </section>

  ${appleCard()}

  <section class="card" id="set-data"><h2>${icon('download')}Import, export and backup</h2>
    <div class="btn-row">
      <label class="btn file">${icon('upload')}Import .ics<input type="file" accept=".ics,text/calendar" data-file="ics" hidden></label>
      <button type="button" class="btn" data-set="export-ics">${icon('download')}Export .ics</button>
      <button type="button" class="btn" data-set="backup">${icon('download')}Backup (.json)</button>
      <label class="btn file">${icon('upload')}Restore backup<input type="file" accept=".json,application/json" data-file="backup" hidden></label>
    </div>
    <p class="hint">Import calendar files from TUMonline, Google or Apple Calendar. Export works the other way. Restoring merges a backup with what is here (newer versions win).</p>
  </section>

  <section class="card" id="set-tum"><h2>${icon('sparkle')}TUM WiSe 2026/27 starter</h2>
    <p>Adds the lectures of Quantum Hardware, Quantum Many-Body Physics and Quantum Mechanics 2 with rooms, the Christmas break, the Many-Body Physics tutorials and the tutorial groups you pick.</p>
    <div class="btn-row"><button type="button" class="btn primary" data-set="tum">${icon('plus')}${packInstalled() ? 'Add again' : 'Add my courses'}</button>${packInstalled() ? '<span class="faint">Already added. Adding again resets those events to these times.</span>' : ''}</div>
  </section>

  <section class="card" id="set-about"><h2>${icon('info')}About</h2>
    <p>Kairos ${VERSION}. Your data lives in this browser${store.sync && store.sync.token ? ' and in your GitHub repository' : ''}. ${storageAvailable ? '' : '<b>Storage is blocked in this browser, so changes will be lost when you close it.</b>'}</p>
    <details><summary>${icon('keyboard')}Keyboard shortcuts</summary>
      <table class="keys"><tbody>
      ${[['N', 'Add anything'], ['/ or ⌘K', 'Search'], ['T', 'Today'], ['← →', 'Previous / next'], ['M W X D A', 'Month, week, 3 days, day, list'], ['.', 'Show or hide details'], ['1 2 3 4 5', 'Calendar, tasks, notes, map, settings'], ['⌘ Enter', 'Save in the editor']].map(([k, v]) => `<tr><td><kbd>${k}</kbd></td><td>${v}</td></tr>`).join('')}
      </tbody></table></details>
    <details><summary>${icon('download')}Install on your phone, iPad or laptop</summary>
      <p><b>iPhone / iPad (Safari):</b> Share → Add to Home Screen. <b>Android (Chrome):</b> menu → Install app. <b>Laptop (Chrome / Edge):</b> the install icon in the address bar. Installed, it opens full screen and works offline.</p></details>
    <div class="btn-row"><button type="button" class="btn ghost danger" data-set="wipe">${icon('trash')}Delete all events, tasks and notes</button></div>
  </section>
  </div>`;
}

// ---------------------------------------------------------------- behaviour

async function connect(form) {
  const f = Object.fromEntries(new FormData(form));
  const cfg = { owner: f.owner.trim(), repo: f.repo.trim(), path: (f.path || 'kairos-data.json').trim() || 'kairos-data.json', branch: (f.branch || '').trim(), token: f.token.trim() };
  if (!cfg.owner || !cfg.repo || !cfg.token) { toast('Fill in user, repository and token.'); return; }
  await connectWith(cfg);
}

async function connectWith(cfg) {
  const btn = $('#sync-inner button[type="submit"]');
  if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
  try {
    const info = await checkRepo(cfg);
    if (info.canPush === false) throw Object.assign(new Error('This token can read but not write the repository.'), { status: 403 });
    if (!info.private) {
      const go = await ask({ title: 'This repository is public', message: 'Anyone could read your calendar there. Make the repository private on GitHub first, or continue anyway.', choices: [{ label: 'Continue anyway', value: true, tone: 'danger' }] });
      if (!go) throw Object.assign(new Error('Stopped: the repository is public.'), { quiet: true });
    }
    store.setSync({ ...cfg, lastSync: null });
    const ok = await runSync();
    toast(ok ? 'Connected. This device now syncs with GitHub.' : (syncStatus.message || 'Connected, but the first sync failed.'));
  } catch (e) {
    if (!e.quiet) toast(describeError(e)[1], { timeout: 7000 });
  } finally {
    updateSyncBlock();
  }
}

async function importIcs(file) {
  let parsed;
  try { parsed = parseIcs(await readFile(file)); } catch { toast('Could not read that file.'); return; }
  const n = parsed.events.length + parsed.tasks.length;
  if (!n) { toast('No events or tasks found in that file.'); return; }
  const cals = store.calendars();
  const name = parsed.calendarName || file.name.replace(/\.ics$/i, '');
  const form = await openForm({
    title: `Import ${parsed.events.length} events${parsed.tasks.length ? ` and ${parsed.tasks.length} tasks` : ''}`,
    body: `<label class="field">Into<select name="cal"><option value="__new">New calendar “${esc(name)}”</option>${cals.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
      <label class="check-line"><input type="checkbox" name="dedupe" checked> Update items imported before instead of duplicating them</label>`,
    submit: 'Import',
  });
  if (!form) return;
  let calId = form.cal;
  if (calId === '__new') calId = store.upsertCalendar({ name: name.slice(0, 40) || 'Imported', color: Object.keys(PALETTE)[cals.length % 10], order: cals.length }).id;
  const byUid = new Map(form.dedupe ? store.items().filter(i => i.uid).map(i => [i.uid, i]) : []);
  const items = [...parsed.events, ...parsed.tasks].map(it => {
    const prev = it.uid && byUid.get(it.uid);
    return prev ? { ...prev, ...it, id: prev.id, calendarId: prev.calendarId } : { ...it, calendarId: calId, doneDates: it.type === 'task' ? [] : undefined };
  });
  store.upsertMany(items);
  toast(`Imported ${items.length} item${items.length === 1 ? '' : 's'}${parsed.skipped ? `, skipped ${parsed.skipped}` : ''}.`);
}

async function restore(file) {
  try {
    const doc = normalizeDoc(JSON.parse(await readFile(file)));
    const n = Object.keys(doc.items).length;
    if (!n && !Object.keys(doc.calendars).length) { toast('That file is not a Kairos backup.'); return; }
    store.replaceDoc(mergeDocs(store.doc, doc), 'data');
    toast(`Restored ${n} item${n === 1 ? '' : 's'} from the backup.`);
  } catch { toast('Could not read that backup file.'); }
}

async function tumPack() {
  const form = await openForm({
    title: 'Add TUM WiSe 2026/27 courses',
    body: `<p class="faint">Times and rooms from TUMonline (29 Oct 2026), updated 30 Nov 2026: classes start on the hour, the Many-Body Physics tutorials (open tutorial Fri 12–14, online Wed 10–12 and 16–18 with the Zoom link) and the QM2 tutorial every 2 weeks.</p>
      <label class="field">Quantum Mechanics 2 tutorial<select name="qm2">${QM2_GROUPS.map(g => `<option value="${g.id}">${esc(g.label)}</option>`).join('')}<option value="">None</option></select></label>
      <label class="field">Quantum Hardware tutorial<select name="qh">${QH_GROUPS.map(g => `<option value="${g.id}">${esc(g.label)}</option>`).join('')}<option value="">None</option></select></label>`,
    submit: 'Add courses',
  });
  if (!form) return;
  const n = installPack({ qm2: form.qm2, qh: form.qh });
  toast(`Added ${n} items to three new calendars.`);
}

export function bindSettings(root, go) {
  root.addEventListener('change', async e => {
    const t = e.target;
    if (!t.closest('.settings-page')) return;
    if (t.dataset.pref) {
      store.setPrefs({ [t.dataset.pref]: t.checked, ...(t.dataset.pref === 'appleTasks' ? { appleSetAt: Date.now() } : {}) });
      if (t.dataset.pref === 'appleTasks') scheduleFeed(800);
    } else if (t.dataset.appleCal) {
      const c = store.calendar(t.dataset.appleCal);
      store.upsertCalendar({ ...c, apple: t.checked });
    } else if (t.dataset.appleAlert !== undefined) {
      store.setPrefs({ appleAlert: parseInt(t.value, 10) || 0, appleSetAt: Date.now() });
      scheduleFeed(800);
    }
    else if (t.dataset.prefNum) {
      const v = parseInt(t.value, 10);
      const patch = { [t.dataset.prefNum]: v };
      if (t.dataset.prefNum === 'dayStart' && v >= store.prefs.dayEnd) patch.dayEnd = Math.min(24, v + 1);
      if (t.dataset.prefNum === 'dayEnd' && v <= store.prefs.dayStart) patch.dayStart = Math.max(0, v - 1);
      store.setPrefs(patch);
    } else if (t.dataset.prefStr) store.setPrefs({ [t.dataset.prefStr]: t.value });
    else if (t.dataset.calName) {
      const c = store.calendar(t.dataset.calName);
      const name = t.value.trim();
      if (name && name !== c.name) store.upsertCalendar({ ...c, name });
      else t.value = c.name;
    } else if (t.dataset.calVis) {
      const id = t.dataset.calVis;
      const hidden = new Set(store.prefs.hiddenCalendars);
      if (t.checked) hidden.delete(id); else hidden.add(id);
      store.setPrefs({ hiddenCalendars: [...hidden] });
    } else if (t.dataset.file === 'ics' && t.files[0]) { await importIcs(t.files[0]); t.value = ''; }
    else if (t.dataset.file === 'backup' && t.files[0]) { await restore(t.files[0]); t.value = ''; }
  });

  root.addEventListener('submit', async e => {
    const f = e.target;
    if (f.dataset.form === 'sync') { e.preventDefault(); await connect(f); }
    if (f.dataset.form === 'code') {
      e.preventDefault();
      const cfg = readSetupCode(new FormData(f).get('code'));
      if (!cfg) { toast('That setup code is not valid.'); return; }
      await connectWith(cfg);
    }
  });

  root.addEventListener('click', async e => {
    const b = e.target.closest('[data-pref-set], [data-set]');
    if (!b || !b.closest('.settings-page')) return;
    if (b.dataset.prefSet) {
      const k = b.dataset.prefSet;
      let v = b.dataset.v;
      if (k === 'weekStart') v = +v;
      if (k === 'h12') v = v === 'true';
      store.setPrefs({ [k]: v });
      return;
    }
    const a = b.dataset.set;
    if (a === 'sync-now') { await runSync(); toast(syncStatus.state === 'ok' ? 'Synced.' : syncStatus.message); updateSyncBlock(); }
    if (a === 'disconnect') {
      if (await confirmDanger('Disconnect sync on this device?', 'Your data stays here and on GitHub. Other devices keep syncing.', 'Disconnect')) { store.setSync(null); updateSyncBlock(); }
    }
    if (a === 'copy-code') {
      const code = makeSetupCode(store.sync);
      try { await navigator.clipboard.writeText(code); toast('Setup code copied. Keep it private: it contains your token.'); }
      catch { await openForm({ title: 'Setup code', body: `<p class="faint">Copy this and paste it on your other device. It contains your token.</p><textarea class="code-box" readonly rows="4">${esc(code)}</textarea>`, submit: 'Done', cancel: 'Close' }); }
    }
    if (a === 'cal-add') {
      const cals = store.calendars();
      const used = new Set(cals.map(c => c.color));
      const color = Object.keys(PALETTE).find(k => !used.has(k)) || 'slate';
      store.upsertCalendar({ name: `Calendar ${cals.length + 1}`, color, order: cals.length });
      setTimeout(() => { const inputs = root.querySelectorAll('[data-cal-name]'); const last = inputs[inputs.length - 1]; last && (last.focus(), last.select()); }, 50);
    }
    if (a === 'cal-color') {
      const c = store.calendar(b.dataset.id);
      const keys = Object.keys(PALETTE);
      const choice = await ask({ title: `Colour for ${c.name}`, choices: keys.map(k => ({ label: k[0].toUpperCase() + k.slice(1), value: k, tone: k === c.color ? 'primary' : '' })) });
      if (choice) store.upsertCalendar({ ...c, color: choice });
    }
    if (a === 'cal-del') {
      const c = store.calendar(b.dataset.id);
      const others = store.calendars().filter(x => x.id !== c.id);
      const n = store.items().filter(i => i.calendarId === c.id).length;
      if (!(await confirmDanger(`Delete “${c.name}”?`, n ? `Its ${n} item${n === 1 ? '' : 's'} move to “${others[0].name}”.` : 'It has no items.'))) return;
      store.removeCalendar(c.id, others[0].id);
      if (store.prefs.defaultCalendar === c.id) store.setPrefs({ defaultCalendar: others[0].id });
    }
    if (a === 'notify') {
      try { const r = await Notification.requestPermission(); toast(r === 'granted' ? 'Notifications allowed.' : 'Notifications were not allowed.'); go('settings'); } catch { toast('This browser does not support notifications here.'); }
    }
    if (a === 'export-ics') {
      const ics = buildIcs({ events: store.items('event'), tasks: store.items('task'), calName: id => store.calendar(id).name });
      if (!downloadText('kairos.ics', ics, 'text/calendar')) toast('Downloads are blocked here.');
    }
    if (a === 'backup') {
      if (!downloadText(`kairos-backup-${D.today()}.json`, canonical(store.doc, true), 'application/json')) toast('Downloads are blocked here.');
    }
    if (a === 'tum') await tumPack();
    if (a === 'apple-dl') downloadAll();
    if (a === 'feed-on') {
      b.disabled = true;
      try { await enableFeed(); toast('Your calendar link is ready. Tap Subscribe in Calendar.'); }
      catch (err) { await ask({ title: 'Could not create the link', message: feedError(err), choices: [{ label: 'OK', value: 'ok', tone: 'primary' }], cancel: '' }); }
      finally { b.disabled = false; go('settings'); }
    }
    if (a === 'feed-off') {
      if (await confirmDanger('Turn off the calendar link here?', 'This device stops updating it. The link keeps working with what it has, and other devices where it is on keep it fresh. To remove it for good, delete the “Kairos calendar feed” gist on GitHub.', 'Turn off')) { disableFeed(); go('settings'); }
    }
    if (a === 'feed-copy') {
      const url = feedUrl(store.prefs.appleFeed);
      try { await navigator.clipboard.writeText(url); toast('Link copied. Keep it private.'); }
      catch { await openForm({ title: 'Calendar link', body: `<p class="faint">Copy this into Apple Calendar (File → New Calendar Subscription) or Google Calendar (Other calendars → From URL).</p><textarea class="code-box" readonly rows="3">${esc(url)}</textarea>`, submit: 'Done', cancel: 'Close' }); }
    }
    if (a === 'wipe') {
      if (await confirmDanger('Delete everything?', 'All events, tasks and notes go, on every synced device. Calendars stay. Download a backup first if unsure.', 'Delete all')) {
        store.wipeItems(); toast('All items deleted.');
      }
    }
  });
}

export { tumPack };
