// Kairos in Apple Calendar (or Google Calendar): a one-time download, a single event, or a live link.
// The live link is a secret gist in your GitHub account. Kairos rewrites it whenever something changes,
// and Apple Calendar subscribes to it (webcal://) and checks it for changes by itself. The Calendar app
// then shows the alerts, also when Kairos is closed.
// Which calendars go out is stored on the calendars (synced). The alert and the timed-tasks choice travel
// inside the feed file, so every device that keeps the link up to date uses the same ones.
import { store } from './store.js';
import * as D from './dates.js';
import { buildCalendarFeed } from './ics.js';
import { downloadText, toast } from './ui.js';

const API = 'https://api.github.com';
const FILE = 'kairos.ics';
const DESC = 'Kairos calendar feed (private link, kept up to date by the Kairos app)';

export const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };

/** The calendar app settings in use on this device. */
export function feedOpts() {
  const p = store.prefs;
  return { alarm: Number.isFinite(p.appleAlert) ? p.appleAlert : 10, tasks: p.appleTasks !== false, tz: (p.appleFeed && p.appleFeed.tz) || deviceZone(), setAt: p.appleSetAt || 0 };
}

export const inFeed = cal => !!cal && cal.apple !== false;

function lastDate(it) {
  const r = it.repeat;
  if (r && r.freq) return r.until || '9999-12-31';
  return it.endDate || it.date;
}

/** Events and timed tasks of the chosen calendars, from a month ago on. */
export function feedItems(o = feedOpts()) {
  const keep = it => inFeed(store.calendar(it.calendarId));
  const from = D.addDays(D.today(), -30);
  const events = store.items('event').filter(e => e.date && keep(e) && lastDate(e) >= from);
  const tasks = o.tasks ? store.items('task').filter(t => t.date && t.start && !t.done && keep(t) && lastDate(t) >= D.today()) : [];
  return { events, tasks };
}

export function feedText(o = feedOpts()) {
  const { events, tasks } = feedItems(o);
  const ics = buildCalendarFeed({ events, tasks, calName: id => store.calendar(id).name, name: 'Kairos', tz: o.tz, alarm: o.alarm });
  // settings ride along in the file (calendar apps ignore X- lines)
  return ics.replace('METHOD:PUBLISH\r\n', `METHOD:PUBLISH\r\nX-KAIROS-SETTINGS:alarm=${o.alarm};tasks=${o.tasks ? 1 : 0};tz=${o.tz};at=${o.setAt || 0}\r\n`);
}

function readSettings(text) {
  const m = String(text || '').match(/X-KAIROS-SETTINGS:([^\r\n]*)/);
  if (!m) return null;
  const o = Object.fromEntries(m[1].split(';').map(kv => kv.split('=')));
  return { alarm: Math.max(0, parseInt(o.alarm, 10) || 0), tasks: o.tasks !== '0', tz: o.tz || '', setAt: +o.at || 0 };
}

const slug = s => String(s || 'event').toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'event';

/** All chosen calendars as one .ics file. */
export function downloadAll() {
  const { events, tasks } = feedItems();
  if (!events.length && !tasks.length) { toast('Nothing to export: tick at least one calendar with events.'); return; }
  if (!downloadText('kairos-calendar.ics', feedText(), 'text/calendar')) toast('Downloads are blocked here.');
}

/** One event (with all its repeats) or one timed task as an .ics file. */
export function downloadOne(item) {
  const o = feedOpts();
  const text = buildCalendarFeed({
    events: item.type === 'event' ? [item] : [], tasks: item.type === 'task' ? [item] : [],
    calName: id => store.calendar(id).name, name: item.title || 'Kairos', tz: o.tz, alarm: o.alarm,
  });
  if (!downloadText(`${slug(item.title)}.ics`, text, 'text/calendar')) toast('Downloads are blocked here.');
}

// ---------------------------------------------------------------- live link (secret gist)

async function gh(path, init = {}, f = fetch) {
  const cfg = store.sync;
  if (!cfg || !cfg.token) throw Object.assign(new Error('Connect sync first (Settings → Sync across devices).'), { status: 0 });
  const res = await f(API + path, {
    ...init, cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${cfg.token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).message || ''; } catch { /* no body */ }
    throw Object.assign(new Error(msg || `GitHub answered ${res.status}`), { status: res.status });
  }
  return res.status === 204 ? null : res.json();
}

/** Turns a GitHub error into what to do about it. */
export function feedError(e) {
  if (!e) return 'Something went wrong.';
  if (e.status === 0) return e.message || 'Connect sync first.';
  if (!e.status) return 'Could not reach GitHub. Kairos tries again after your next change.';
  if (e.status === 401) return 'GitHub did not accept the token. Check it under Sync.';
  if (e.status === 403 || e.status === 404) return 'Your token may not create gists. On GitHub open Settings → Developer settings → Fine-grained tokens → your Kairos token → Account permissions → Gists: Read and write, save, and try again.';
  if (e.status === 422) return 'GitHub did not accept the calendar file.';
  return e.message || 'Could not reach GitHub.';
}

export const feedUrl = f => `https://gist.githubusercontent.com/${f.owner}/${f.id}/raw/${FILE}`;
export const webcalUrl = f => feedUrl(f).replace(/^https:/, 'webcal:');

/** Creates the secret gist, or finds the one another device made, and turns the link on for this device. */
export async function enableFeed(f = fetch) {
  const list = await gh('/gists?per_page=100', {}, f);
  const found = (Array.isArray(list) ? list : []).find(x => x.files && x.files[FILE] && String(x.description || '').startsWith('Kairos calendar feed'));
  let g, o = feedOpts();
  if (found) {
    const full = await gh(`/gists/${found.id}`, {}, f);
    const remote = readSettings(full.files && full.files[FILE] && full.files[FILE].content);
    if (remote) o = remote.setAt >= o.setAt ? { ...remote, tz: remote.tz || o.tz } : { ...o, tz: remote.tz || o.tz };
    store.setPrefs({ appleAlert: o.alarm, appleTasks: o.tasks, appleSetAt: o.setAt }, true);
    const content = feedText(o);
    g = full.files[FILE].content === content ? full : await gh(`/gists/${found.id}`, { method: 'PATCH', body: JSON.stringify({ files: { [FILE]: { content } } }) }, f);
  } else {
    g = await gh('/gists', { method: 'POST', body: JSON.stringify({ description: DESC, public: false, files: { [FILE]: { content: feedText(o) } } }) }, f);
  }
  const feed = { id: g.id, owner: (g.owner && g.owner.login) || (store.sync && store.sync.owner) || '', tz: o.tz, at: Date.now(), error: '' };
  store.setPrefs({ appleFeed: feed });
  return feed;
}

export function disableFeed() { store.setPrefs({ appleFeed: null }); clearTimeout(timer); }

let timer = null, running = null;

/** Rewrites the gist soon (after a quiet moment), when the link is on for this device. */
export function scheduleFeed(ms = 15000) {
  if (!store.prefs.appleFeed) return;
  clearTimeout(timer);
  timer = setTimeout(() => { pushFeed().catch(() => { /* status kept in prefs */ }); }, ms);
}

/** Writes the current calendar to the gist if it changed. Settings changed last (here or elsewhere) win. */
export async function pushFeed(f = fetch) {
  const feed = store.prefs.appleFeed;
  if (!feed || !(store.sync && store.sync.token)) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (running) return running;
  running = (async () => {
    try {
      const g = await gh(`/gists/${feed.id}`, {}, f);
      const cur = (g.files && g.files[FILE] && g.files[FILE].content) || '';
      let o = feedOpts();
      const remote = readSettings(cur);
      if (remote && remote.setAt > o.setAt) {
        o = { ...remote, tz: remote.tz || o.tz };
        store.setPrefs({ appleAlert: o.alarm, appleTasks: o.tasks, appleSetAt: o.setAt }, true);
      } else if (remote && remote.tz) o = { ...o, tz: remote.tz };
      const content = feedText(o);
      let changed = false;
      if (content !== cur) { await gh(`/gists/${feed.id}`, { method: 'PATCH', body: JSON.stringify({ files: { [FILE]: { content } } }) }, f); changed = true; }
      store.setPrefs({ appleFeed: { ...store.prefs.appleFeed, at: Date.now(), error: '' } }, true);
      return changed;
    } catch (e) {
      const gone = e.status === 404 && store.prefs.appleFeed;
      store.setPrefs({ appleFeed: { ...store.prefs.appleFeed, error: gone ? 'The link is gone from GitHub (the gist was deleted). Turn it off and on again.' : feedError(e) } }, true);
      throw e;
    } finally { running = null; }
  })();
  return running;
}

/** Keeps the link fresh: after changes, after a sync and when the app opens. */
export function initCalendarFeed() {
  store.subscribe(reason => { if (reason === 'data' || reason === 'sync-data') scheduleFeed(reason === 'data' ? 15000 : 3000); });
  if (store.prefs.appleFeed) scheduleFeed(4000);
}
