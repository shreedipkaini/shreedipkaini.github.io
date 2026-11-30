// Sync through a file in a GitHub repository (use a private repo) via the GitHub REST API.
// Each device keeps a full copy; a sync reads the file, merges it with this device's copy
// (newest change of each item wins, deletions included) and writes it back when it changed.
// Every write is a commit, so the repo history doubles as a backup.
import { store } from './store.js';
import { mergeDocs, purgeTombstones, canonical, normalizeDoc, sameDoc } from './merge.js';

const API = 'https://api.github.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function b64decode(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const seg = s => encodeURIComponent(String(s).trim());
const contentsPath = cfg => `/repos/${seg(cfg.owner)}/${seg(cfg.repo)}/contents/${String(cfg.path || 'kairos-data.json').split('/').filter(Boolean).map(seg).join('/')}`;

async function gh(cfg, path, opts = {}, f = fetch) {
  const res = await f(`${API}${path}`, {
    ...opts, cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${cfg.token}`, ...(opts.headers || {}) },
  });
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).message || ''; } catch { /* no body */ }
    throw Object.assign(new Error(msg || `GitHub answered ${res.status}`), { status: res.status });
  }
  return res;
}

export async function checkRepo(cfg, f = fetch) {
  const j = await (await gh(cfg, `/repos/${seg(cfg.owner)}/${seg(cfg.repo)}`, {}, f)).json();
  return { private: !!j.private, canPush: j.permissions ? !!j.permissions.push : null, defaultBranch: j.default_branch, fullName: j.full_name };
}

export async function readRemote(cfg, f = fetch) {
  const q = cfg.branch ? `?ref=${encodeURIComponent(cfg.branch)}` : '';
  let j;
  try { j = await (await gh(cfg, contentsPath(cfg) + q, {}, f)).json(); }
  catch (e) { if (e.status === 404) return { doc: null, sha: null }; throw e; }
  if (Array.isArray(j)) throw Object.assign(new Error('The file path points to a folder.'), { status: 400 });
  let text;
  if (j.content && j.encoding === 'base64') text = b64decode(j.content);
  else text = await (await gh(cfg, contentsPath(cfg) + q, { headers: { Accept: 'application/vnd.github.raw+json' } }, f)).text();
  let doc;
  try { doc = JSON.parse(text); } catch { throw Object.assign(new Error('The data file on GitHub is not valid JSON.'), { status: 422, fatal: true }); }
  return { doc: normalizeDoc(doc), sha: j.sha };
}

export async function writeRemote(cfg, doc, sha, f = fetch) {
  const body = { message: `Kairos sync · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, content: b64encode(canonical(doc, true) + '\n') };
  if (sha) body.sha = sha;
  if (cfg.branch) body.branch = cfg.branch;
  const j = await (await gh(cfg, contentsPath(cfg), { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }, f)).json();
  return j.content && j.content.sha;
}

/** One full sync round. Pure apart from the callbacks, so it can be tested with a fake fetch. */
export async function syncOnce({ getDoc, setDoc, cfg, f = fetch, now = Date.now }) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const remote = await readRemote(cfg, f);
    const local = getDoc();
    const merged = purgeTombstones(mergeDocs(local, remote.doc || {}), now());
    const pulled = !sameDoc(merged, local);
    if (pulled) setDoc(merged);
    if (remote.doc && sameDoc(merged, remote.doc)) return { pushed: false, pulled, sha: remote.sha };
    try {
      const sha = await writeRemote(cfg, merged, remote.sha, f);
      return { pushed: true, pulled, sha };
    } catch (e) {
      if ((e.status === 409 || e.status === 422) && !e.fatal && attempt < 3) { await sleep(500 * (attempt + 1)); continue; }
      throw e;
    }
  }
  throw Object.assign(new Error('Another device kept changing the file. Try again.'), { status: 409 });
}

// ---------------------------------------------------------------- engine for the app

export const status = { state: 'off', message: '', last: null };
const listeners = new Set();
export function onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function setStatus(state, message = '') {
  status.state = state; status.message = message;
  if (state === 'ok') status.last = Date.now();
  for (const fn of listeners) fn(status);
}

let timer = null, running = false, again = false;

export function scheduleSync(delay = 2500) {
  if (!store.sync || !store.sync.token) return;
  clearTimeout(timer);
  timer = setTimeout(() => runSync(), delay);
}

export function describeError(e) {
  if (e.status === 401) return ['auth', 'GitHub did not accept the token. It may have expired: paste a new one in Settings.'];
  if (e.status === 403) return ['error', 'The token cannot write to that repository, or GitHub is rate-limiting. Check the token’s “Contents: read and write” permission.'];
  if (e.status === 404) return ['error', 'Repository not found, or the token has no access to it. Check owner, repository and token.'];
  if (e instanceof TypeError) return ['offline', 'Could not reach GitHub. Changes stay on this device and sync later.'];
  return ['error', e.message || 'Sync failed.'];
}

export async function runSync() {
  const cfg = store.sync;
  if (!cfg || !cfg.token) { setStatus('off'); return false; }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { setStatus('offline', 'Offline. Changes stay on this device and sync later.'); return false; }
  if (running) { again = true; return false; }
  running = true;
  setStatus('syncing');
  const seq = store.changeSeq;
  try {
    const res = await syncOnce({ getDoc: () => store.doc, setDoc: d => store.replaceDoc(d, 'sync-data'), cfg });
    if (store.changeSeq === seq) store.clearDirty();
    store.setSync({ ...store.sync, lastSync: Date.now(), lastSha: res.sha || null }, true);
    setStatus('ok', res.pushed ? 'Saved to GitHub.' : 'Up to date.');
    return true;
  } catch (e) {
    const [st, msg] = describeError(e);
    setStatus(st, msg);
    return false;
  } finally {
    running = false;
    if (again) { again = false; scheduleSync(600); }
  }
}

export function initSyncStatus() {
  if (!store.sync || !store.sync.token) setStatus('off');
  else setStatus(store.dirty ? 'pending' : 'idle', store.dirty ? 'Changes waiting to sync.' : '');
}

// ---------------------------------------------------------------- setup codes (move settings between devices)

export function makeSetupCode(cfg) {
  return 'KAIROS1.' + b64encode(JSON.stringify({ o: cfg.owner, r: cfg.repo, p: cfg.path, b: cfg.branch || '', t: cfg.token }));
}

export function readSetupCode(code) {
  const m = String(code || '').trim().match(/^KAIROS1\.([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  try {
    const o = JSON.parse(b64decode(m[1]));
    if (!o.o || !o.r || !o.t) return null;
    return { owner: o.o, repo: o.r, path: o.p || 'kairos-data.json', branch: o.b || '', token: o.t };
  } catch { return null; }
}
