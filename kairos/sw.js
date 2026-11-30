// Offline support. App files are served from the cache and refreshed in the background.
// Bump VERSION when you change files so every device picks up the new version.
const VERSION = 'kairos-1.3.0';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './css/app.css', './css/map.css',
  './fonts/bricolage-grotesque-latin-wght-normal.woff2',
  './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
  './js/main.js', './js/store.js', './js/merge.js', './js/dates.js', './js/recur.js', './js/series.js', './js/calendar.js',
  './js/lists.js', './js/editor.js', './js/quickadd.js', './js/ics.js', './js/markdown.js', './js/ui.js', './js/icons.js',
  './js/search.js', './js/settings.js', './js/sync.js', './js/starter.js',
  './js/map.js', './js/geo.js', './js/places.js', './js/applecal.js', './plus.js',
  './vendor/leaflet/leaflet.js', './vendor/leaflet/leaflet.css',
];

self.addEventListener('install', event => {
  // cache: 'reload' skips the browser's HTTP cache, so a new version never mixes in old files.
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('kairos-') && k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  // Only this site's own files; GitHub, map tiles and place lookups always go to the network.
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req, { ignoreSearch: true });
    const network = fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' }).then(res => {
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    }).catch(() => null);
    if (cached) { event.waitUntil(network); return cached; }
    const res = await network;
    if (res) return res;
    if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
    return Response.error();
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
