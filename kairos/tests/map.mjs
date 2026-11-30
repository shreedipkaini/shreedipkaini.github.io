// Unit tests for the map: location engine, places and the day plan. Run: node tests/map.mjs
import * as G from '../js/geo.js';
import { mergeDocs, purgeTombstones } from '../js/merge.js';

let pass = 0, fail = 0;
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${name}\n   got:  ${g}\n   want: ${w}`); }
}
function ok(name, cond) { eq(name, !!cond, true); }
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// No real network in tests: every request fails unless a test passes its own fetch.
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });

// ---------------- geo: distances, estimates, connections
const RMH = { lat: 48.267355, lng: 11.675380 };     // 5101.EG.501
const HS3 = { lat: 48.267236, lng: 11.675865 };     // 5101.EG.503
const MENSA = { lat: 48.267990, lng: 11.672160 };   // 5304
const INTERIMS = { lat: 48.267280, lng: 11.669550 }; // 5416.01.003
ok('haversine physics → mensa ≈ 287 m', near(G.haversine(HS3, MENSA), 287, 4));
ok('haversine symmetric', near(G.haversine(MENSA, HS3), G.haversine(HS3, MENSA), 1e-9));
eq('estimate walk', G.estimate(HS3, MENSA, 'walk'), { meters: 373, minutes: 5, estimate: true });
eq('estimate same building', G.estimate(RMH, HS3, 'walk').minutes, 0);
eq('estimate transit short = walk', G.estimate(HS3, MENSA, 'transit').minutes, 5);
ok('estimate transit long adds waiting', G.estimate({ lat: 48.137, lng: 11.575 }, MENSA, 'transit').minutes > 40);
ok('estimate bike faster than walk', G.estimate(HS3, INTERIMS, 'bike').minutes < G.estimate(HS3, INTERIMS, 'walk').minutes);
eq('connection ok', G.connection(600, 615, 10), { gap: 15, slack: 5, leaveBy: 605, status: 'ok' });
eq('connection tight', G.connection(600, 610, 8).status, 'tight');
eq('connection late', G.connection(600, 605, 10), { gap: 5, slack: -5, leaveBy: 595, status: 'late' });
eq('connection overlap', G.connection(600, 590, 5).status, 'overlap');
eq('connection same place', G.connection(600, 600, 0).status, 'same');
eq('fmtDist', [G.fmtDist(3), G.fmtDist(35), G.fmtDist(949), G.fmtDist(1234), G.fmtDist(12345)], ['10 m', '40 m', '950 m', '1.2 km', '12 km']);

// ---------------- geo: reading location texts
eq('normKey', G.normKey('  Mensa   Garching. '), 'mensa garching');
eq('placeId stable', G.placeId('mensa garching'), G.placeId(G.normKey('Mensa Garching')));
ok('placeId differs', G.placeId('a') !== G.placeId('b'));
eq('tumCode', G.tumCode('PH 3343, Handbibliothek Theorie (5101.01.343)'), { room: '5101.01.343', building: '5101' });
eq('tumCode lower case', G.tumCode('room 5101.eg.502'), { room: '5101.EG.502', building: '5101' });
eq('tumCode none', G.tumCode('Room 12, 3rd floor'), null);
eq('builtin room', G.builtinTum('Physik Hörsaal 2 (5101.EG.502)').label, 'Physik Hörsaal 2');
eq('builtin building only', [G.builtinTum('C.3201, Tutorraum (5140.01.201)').label, G.builtinTum('C.3201, Tutorraum (5140.01.201)').approx], ['Physik I Container', true]);
eq('builtin unknown', G.builtinTum('9999.EG.001'), null);
eq('coords plain', G.parseCoords('48.2672, 11.6759'), { lat: 48.2672, lng: 11.6759 });
eq('coords from maps link', G.parseCoords('https://www.google.com/maps/@48.26722,11.67589,17z'), { lat: 48.26722, lng: 11.67589 });
eq('coords none', G.parseCoords('Room 12.3'), null);
ok('looksTum', G.looksTum('Hörsaal 2, Interims') && G.looksTum('5101.EG.501') && G.looksTum('Mensa Garching') && G.looksTum('Physik Hörsaal 2'));
ok('looksTum: ordinary places go to the address search', !G.looksTum('Marienplatz') && !G.looksTum('Rewe Garching') && !G.looksTum('Stadtzentrum') && !G.looksTum('Autumn fair'));
const links = G.directionsLinks(MENSA, 'bike');
ok('directions google', links.google.includes('destination=48.26799,11.67216') && links.google.includes('travelmode=bicycling'));
ok('directions apple', links.apple.includes('daddr=48.26799,11.67216'));

// ---------------- geo: lookups and routes with a fake network
const calls = [];
const fake = async url => {
  calls.push(url);
  const json = v => ({ ok: true, status: 200, json: async () => v });
  if (url.startsWith('https://nav.tum.de/api/locations/5112.EG.101S')) return json({ name: '5112.EG.101S (Seminarraum S101)', coords: { lat: 48.26871, lon: 11.67572 }, parent_names: ['Standorte', 'Garching', 'Walter-Schottky-Institut'] });
  if (url.startsWith('https://nav.tum.de/api/search')) return json({ sections: [{ entries: [{ id: '5304' }] }] });
  if (url.startsWith('https://nav.tum.de/api/locations/5304')) return json({ name: 'Mensa Garching', coords: { lat: 48.26799, lon: 11.67216, accuracy: 'building' }, parent_names: ['Garching', 'Mensa\u0019'] });
  if (url.startsWith('https://nominatim.openstreetmap.org/')) return json(url.includes('Leopoldstr') ? [{ lat: '48.1601', lon: '11.5862', name: 'Leopoldstraße 13', display_name: 'Leopoldstraße 13, Schwabing, München, Bayern' }] : []);
  if (url.startsWith('https://routing.openstreetmap.de/routed-foot/')) return json({ routes: [{ distance: 400, duration: 999, geometry: { coordinates: [[11.675865, 48.267236], [11.674, 48.2676], [11.672160, 48.267990]] } }] });
  return { ok: false, status: 404, json: async () => ({}) };
};
const room = await G.resolveOnline('WSI S101, Seminarraum (5112.EG.101S)', { f: fake });
eq('navigatum room', [room.label, room.detail, room.src, room.approx], ['Seminarraum S101', 'TUM Walter-Schottky-Institut', 'tum', false]);
const mensa = await G.resolveOnline('Mensa Garching', { f: fake });
eq('navigatum search, control characters removed', [mensa.label, mensa.detail, mensa.approx], ['Mensa Garching', 'TUM Mensa', true]);
const addr = await G.resolveOnline('Leopoldstr. 13, München', { f: fake, bias: MENSA });
eq('nominatim address', [addr.label, addr.detail, addr.src], ['Leopoldstraße 13', 'Schwabing, München', 'osm']);
ok('nominatim gets a viewbox near the bias', calls.some(u => u.includes('nominatim') && u.includes('viewbox=')));
eq('nothing found', await G.resolveOnline('qwertzuiop asdf', { f: fake }), null);
const rt = await G.route(HS3, MENSA, 'walk', fake);
eq('route walk minutes from distance', [rt.meters, rt.minutes, rt.estimate, rt.coords.length], [400, 5, false, 3]);
eq('route coords are lat,lng', rt.coords[0], [48.267236, 11.675865]);
eq('route cached', G.peekRoute(HS3, MENSA, 'walk').minutes, 5);
eq('route transit is an estimate', (await G.route(HS3, MENSA, 'transit', fake)).estimate, true);
eq('route failure falls back', (await G.route(HS3, INTERIMS, 'car', fake)).estimate, true);
G.clearRouteCache();
eq('route cache cleared', G.peekRoute(HS3, MENSA, 'walk'), null);

// ---------------- places sync like everything else
const pl = (id, updatedAt, lat, extra = {}) => ({ id, key: id, lat, lng: 11.6, updatedAt, rev: 'r', ...extra });
const mA = { items: {}, calendars: {}, places: { p1: pl('p1', 10, 48.1), p2: pl('p2', 20, 48.2) } };
const mB = { items: {}, calendars: {}, places: { p1: pl('p1', 30, 48.9), p3: { id: 'p3', deleted: true, updatedAt: 5, rev: 'r' } } };
const merged = mergeDocs(mA, mB);
eq('places merge newest wins', [merged.places.p1.lat, merged.places.p2.lat, merged.places.p3.deleted], [48.9, 48.2, true]);
eq('places tombstones purged', Object.keys(purgeTombstones(merged, 5 + 91 * 864e5).places).sort(), ['p1', 'p2']);

// ---------------- places and the day plan (uses the in-memory store)
const { store } = await import('../js/store.js');
const P = await import('../js/places.js');
const { buildPlan } = await import('../js/map.js');

eq('virtual: zoom link', P.isVirtual('https://tum-conf.zoom.us/j/123'), true);
eq('virtual: online', P.isVirtual('Online (Zoom)'), true);
eq('virtual: real room', P.isVirtual('Mensa Garching'), false);
eq('describe empty / virtual / builtin / unknown', [P.describe('').state, P.describe('MS Teams').state, P.describe('5101.EG.501').state, P.describe('Nowhere Street 99').state], ['empty', 'virtual', 'found', 'unknown']);

P.savePin('Mensa Garching', MENSA.lat, MENSA.lng);
eq('pin found by any spelling', P.placeFor('  mensa   GARCHING ').src, 'pin');
P.savePin('5101.EG.501', 48.1, 11.1);
eq('pin beats the built-in list', P.placeFor('5101.EG.501').lat, 48.1);
store.removePlaces([G.placeId(G.normKey('5101.EG.501'))]);
eq('built-in again after removing the pin', P.placeFor('5101.EG.501').lat, RMH.lat);
P.setHome(48.2620, 11.6670, 'Home street 1');
eq('home', [P.home().label, P.home().id], ['Home street 1', 'pl-home']);
eq('home is not suggested', P.knownLocations().includes('Home street 1'), false);

const D0 = '2026-10-30';
const cal = 'cal-study';
const ev = (title, start, end, location, extra = {}) => store.upsert({ type: 'event', title, date: D0, endDate: D0, start, end, allDay: false, location, description: '', repeat: null, exdates: [], calendarId: cal, ...extra });
ev('QH lecture', '08:00', '10:00', 'Rudolf-Mößbauer-Hörsaal (5101.EG.501)');
ev('QMBP lecture', '10:00', '12:00', 'Physik Hörsaal 3 (5101.EG.503)');
ev('Lunch', '12:00', '12:45', 'Mensa Garching');
ev('Tutorial', '12:50', '14:00', 'Hörsaal 2 "Interims II" (5416.01.003)');
ev('Zoom call', '16:00', '17:00', 'https://tum-conf.zoom.us/j/123');
ev('Mystery', '18:00', '19:00', 'Nowhere Street 99');
ev('Open day', null, null, 'Mensa Garching', { allDay: true });
ev('Other day', '09:00', '10:00', 'Mensa Garching', { date: '2026-10-31', endDate: '2026-10-31' });
const task = (title, extra) => store.upsert({ type: 'task', title, date: D0, start: null, done: false, priority: 0, location: 'Mensa Garching', notes: '', checklist: [], repeat: null, doneDates: [], calendarId: cal, ...extra });
task('Return books', { start: '15:00' });
task('Already done', { start: '15:30', done: true });
task('Buy paper', { date: null, priority: 1 });
task('No place', { date: null, location: '' });

const prefs = { ...store.prefs, mapRange: 'day', mapMode: 'walk', mapHome: false, hiddenCalendars: [] };
const plan = buildPlan(D0, prefs);
const day = plan.days[0];
eq('stops in time order', day.stops.map(s => `${s.n} ${s.title}`), ['1 QH lecture', '2 QMBP lecture', '3 Lunch', '4 Tutorial', '5 Return books']);
eq('legs: same building, late, tight, ok', day.legs.map(l => l.status), ['same', 'late', 'tight', 'ok']);
eq('late leg numbers', [day.legs[1].r.minutes, day.legs[1].gap, day.legs[1].slack], [5, 0, -5]);
eq('leave by', day.legs[3].leaveBy, 15 * 60 - day.legs[3].r.minutes);
eq('arrival flags', day.stops.map(s => s.arrival || ''), ['', 'same', 'late', 'tight', 'ok']);
eq('counts', [day.late, day.tight, day.overlap], [1, 1, 0]);
eq('travel adds up', day.travel, day.legs.reduce((s, l) => s + l.r.minutes, 0));
eq('any time', day.anytime.map(e => e.title), ['Open day']);
eq('missing', day.missing.map(e => e.title), ['Mystery']);
ok('online meetings are left out', !day.entries.some(e => e.title === 'Zoom call'));
ok('done tasks are left out', !day.entries.some(e => e.title === 'Already done'));
ok('other days are left out', !day.entries.some(e => e.title === 'Other day'));
eq('errands', plan.errands.map(e => [e.title, e.near && e.near.stop.n, e.near && e.near.minutes]), [['Buy paper', 3, 0]]);
ok('texts to look up include the unknown place', plan.texts.includes('Nowhere Street 99'));
ok('building-only places get refined', plan.texts.some(t => t.includes('5416.01.003')));

const planHome = buildPlan(D0, { ...prefs, mapHome: true });
const hl = planHome.days[0].legs;
eq('home legs', [hl[0].kind, hl[hl.length - 1].kind, hl.length], ['home-out', 'home-in', 6]);
eq('home leave-by', hl[0].leaveBy, 8 * 60 - hl[0].r.minutes);

const planBike = buildPlan(D0, { ...prefs, mapMode: 'bike' });
ok('bike is quicker for the long leg', planBike.days[0].legs[1].r.minutes <= day.legs[1].r.minutes);

const planHidden = buildPlan(D0, { ...prefs, hiddenCalendars: [cal] });
eq('hidden calendars stay hidden', [planHidden.days[0].entries.length, planHidden.errands.length], [0, 0]);

const week = buildPlan(D0, { ...prefs, mapRange: 'week' });
eq('week has 7 days from Monday', [week.days.length, week.days[0].date, week.days[6].date], [7, '2026-10-26', '2026-11-01']);
eq('week stops per day', week.days.map(d => d.stops.length), [0, 0, 0, 0, 5, 1, 0]);
eq('week leaves out errands', week.errands.length, 0);

// overnight event: shows on both days
ev('Night shift', '22:00', '02:00', 'Mensa Garching', { date: '2026-11-02', endDate: '2026-11-03' });
const n1 = buildPlan('2026-11-02', prefs).days[0].stops.find(s => s.title === 'Night shift');
const n2 = buildPlan('2026-11-03', prefs).days[0].stops.find(s => s.title === 'Night shift');
eq('overnight first day', [n1.start, n1.end], [22 * 60, 1440]);
eq('overnight second day', [n2.start, n2.end], [0, 120]);

// prune: places nobody uses any more go away, pins and home stay
store.upsertPlace({ key: 'old cafe', q: 'Old cafe', label: 'Old cafe', lat: 48.15, lng: 11.58, src: 'osm', updatedAt: 1 });
const old = store.placeByKey('old cafe');
store.doc.places[old.id].updatedAt = Date.now() - 30 * 864e5;
eq('prune removes unused lookups', P.prune(), 1);
eq('prune keeps pins and home', [!!store.placeByKey('mensa garching'), !!P.home()], [true, true]);
eq('prune is idempotent', P.prune(), 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
