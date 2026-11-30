// Service worker: lets GrocerSheep be installed and open quickly, even with a weak signal in
// the shop. When online, every app file is re-checked with the server (so an update is never
// mixed with old files); the cached copy is only used when offline.
// Calls to Apify (prices, sync) go to another site and are never cached here.
// VERSION is raised by "npm run release" on every publish.
const VERSION = 12;
const CACHE = `grocersheep-v${VERSION}`;
const SHELL = [
  './', 'styles.css?v=12', 'app.js?v=12', 'manifest.webmanifest',
  'js/stores.js?v=12', 'js/units.js?v=12', 'js/demo.js?v=12', 'js/apify.js?v=12', 'js/scanner.js?v=12', 'js/importer.js?v=12',
  'img/logo-icon.png', 'img/logo-full.jpg', 'img/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  e.respondWith(
    // "no-cache" = always ask the server whether the file changed (cheap when it hasn't).
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: e.request.mode === 'navigate' })
        .then((hit) => hit || caches.match('./'))),
  );
});
