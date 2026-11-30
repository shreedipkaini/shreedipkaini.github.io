// Small DOM helpers shared by the views: icons, toasts, the choice dialog, colours.
import { esc } from './markdown.js';
import { PALETTE, store } from './store.js';

export { esc };
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function icon(name, cls = '') {
  return `<svg class="ic${cls ? ' ' + cls : ''}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
}

export function calColor(calId) {
  const c = store.calendar(calId);
  return PALETTE[c.color] || c.color || PALETTE.slate;
}

export function haptic(ms = 8) { try { navigator.vibrate && navigator.vibrate(ms); } catch { /* not supported */ } }

// ---------------------------------------------------------------- toasts
export function toast(message, { action, onAction, timeout = 4200, tone = '' } = {}) {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${tone}`;
  el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button" class="toast-act">${esc(action)}</button>` : ''}`;
  let timer;
  const close = () => { clearTimeout(timer); el.classList.add('out'); setTimeout(() => el.remove(), 220); };
  if (action) el.querySelector('.toast-act').addEventListener('click', () => { close(); onAction && onAction(); });
  host.appendChild(el);
  while (host.children.length > 3) host.firstElementChild.remove();
  timer = setTimeout(close, timeout);
  return close;
}

// ---------------------------------------------------------------- choice dialog
/**
 * Shows a small modal with buttons and resolves to the chosen value (or null when dismissed).
 * choices: [{ label, value, tone: 'primary'|'danger'|'' , hint }]
 */
export function ask({ title, message = '', choices = [], cancel = 'Cancel' }) {
  return new Promise(resolve => {
    const dlg = $('#ask');
    dlg.innerHTML = `<form method="dialog" class="ask-body">
      <h2>${esc(title)}</h2>${message ? `<p>${esc(message)}</p>` : ''}
      <div class="ask-choices">${choices.map((c, i) => `<button class="btn ${c.tone || ''}" value="${i}">${esc(c.label)}${c.hint ? `<small>${esc(c.hint)}</small>` : ''}</button>`).join('')}</div>
      ${cancel ? `<button class="btn ghost ask-cancel" value="cancel">${esc(cancel)}</button>` : ''}
    </form>`;
    let armed = false; // ignore a close event still queued from a previous use of this dialog
    const done = () => {
      if (!armed) return;
      dlg.removeEventListener('close', done);
      const v = dlg.returnValue;
      resolve(v === '' || v === 'cancel' || v === undefined ? null : choices[+v] ? choices[+v].value : null);
    };
    dlg.returnValue = '';
    dlg.addEventListener('close', done);
    if (!dlg.open) dlg.showModal();
    setTimeout(() => { armed = true; }, 0);
    const first = dlg.querySelector('.btn.primary') || dlg.querySelector('.btn');
    first && first.focus();
  });
}

/** A small modal form. Resolves to an object of the form's fields, or null when cancelled. */
export function openForm({ title, body, submit = 'OK', cancel = 'Cancel' }) {
  return new Promise(resolve => {
    const dlg = $('#ask');
    dlg.innerHTML = `<form method="dialog" class="ask-body"><h2>${esc(title)}</h2>${body}
      <div class="ask-row"><button class="btn ghost" value="cancel" formnovalidate>${esc(cancel)}</button><button class="btn primary" value="ok">${esc(submit)}</button></div></form>`;
    const form = dlg.querySelector('form');
    let armed = false;
    const done = () => {
      if (!armed) return;
      dlg.removeEventListener('close', done);
      if (dlg.returnValue !== 'ok') return resolve(null);
      const out = {};
      for (const el of form.elements) {
        if (!el.name) continue;
        out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
      }
      resolve(out);
    };
    dlg.returnValue = '';
    dlg.addEventListener('close', done);
    if (!dlg.open) dlg.showModal();
    setTimeout(() => { armed = true; }, 0);
  });
}

export async function confirmDanger(title, message, label = 'Delete') {
  return (await ask({ title, message, choices: [{ label, value: true, tone: 'danger' }] })) === true;
}

/** Closes a <dialog> when its backdrop is clicked. */
export function lightDismiss(dlg) {
  dlg.addEventListener('click', e => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside || e.target === dlg) dlg.close('dismiss');
  });
}

/** Downloads text as a file (works on GitHub Pages; some embedded previews block downloads). */
export function downloadText(filename, text, type = 'text/plain') {
  try {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch { return false; }
}

export function readFile(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}

export const isTouch = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
export const isPhone = () => matchMedia('(max-width: 699px)').matches;
