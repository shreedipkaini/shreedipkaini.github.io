// Editing and deleting one occurrence, the following ones, or a whole repeating series.
// Pure functions: they return the items to save (and ids to delete); the caller stores them.
import { addDays, diffDays } from './dates.js';
import { occurrenceDates, spanDays } from './recur.js';

const same = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

/** How many occurrences (skipped ones included) come before `date`. */
function countBefore(item, date) {
  if (date <= item.date) return 0;
  return occurrenceDates({ ...item, endDate: item.date, exdates: [] }, item.date, addDays(date, -1)).length;
}

/**
 * @param orig   the stored series
 * @param edited the editor result for the occurrence (its date/endDate are the occurrence's, possibly moved)
 * @param occ    the original date of the occurrence that was opened
 * @param scope  'one' | 'following' | 'all'
 * @returns {{ save: object[], remove: string[] }}  items without id are new
 */
export function editOccurrence(orig, edited, occ, scope) {
  const exdates = orig.exdates || [];
  if (scope === 'one') {
    const series = { ...orig, exdates: [...new Set([...exdates, occ])].sort() };
    const single = { ...edited, repeat: null, exdates: [], seriesId: orig.id };
    delete single.id; delete single.uid;
    return { save: [series, single], remove: [] };
  }
  if (scope === 'following' && occ > orig.date) {
    const r = orig.repeat || {};
    const head = { ...orig, repeat: { ...r, until: addDays(occ, -1), count: null } };
    const repeat = edited.repeat ? { ...edited.repeat } : null;
    if (repeat && same(edited.repeat, orig.repeat) && r.count > 0) {
      const left = r.count - countBefore(orig, occ);
      repeat.count = left > 0 ? left : 1;
    }
    const tail = { ...edited, repeat, exdates: exdates.filter(d => d >= edited.date) };
    delete tail.id; delete tail.uid;
    return { save: [head, tail], remove: [] };
  }
  // 'all' (or 'following' from the first occurrence)
  const shift = diffDays(occ, edited.date);
  const span = spanDays(edited);
  const date = addDays(orig.date, shift);
  let repeat = edited.repeat ? { ...edited.repeat } : null;
  if (repeat && same(edited.repeat, orig.repeat) && shift % 7 !== 0 && repeat.freq === 'weekly' && repeat.byDay && repeat.byDay.length) {
    repeat.byDay = repeat.byDay.map(d => (((d + shift) % 7) + 7) % 7);
  }
  return {
    save: [{ ...orig, ...edited, id: orig.id, date, endDate: addDays(date, span), repeat, exdates: shift ? exdates.map(d => addDays(d, shift)) : exdates }],
    remove: [],
  };
}

/** Deleting one occurrence, the following ones, or all of them. */
export function deleteOccurrence(orig, occ, scope) {
  if (scope === 'one') return { save: [{ ...orig, exdates: [...new Set([...(orig.exdates || []), occ])].sort() }], remove: [] };
  if (scope === 'following' && occ > orig.date) return { save: [{ ...orig, repeat: { ...orig.repeat, until: addDays(occ, -1), count: null } }], remove: [] };
  return { save: [], remove: [orig.id] };
}
