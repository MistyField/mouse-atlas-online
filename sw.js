/* Mouse Brain Atlas — Service Worker
 * Caches the app shell and all atlas JPG slices for offline use.
 */
const CACHE_VERSION = 'mouse-atlas-v2';
const SHELL_CACHE = CACHE_VERSION + '-shell';
const IMAGE_CACHE = CACHE_VERSION + '-images';

// App shell: everything needed to boot the UI.
const APP_SHELL = [
  './',
  './index.html',
  './atlas-data.js',
  './atlas-regions-data.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL_CACHE);
      await shell.addAll(APP_SHELL).catch(() => undefined);
      // Actively pre-cache every atlas JPG so repeat visits and offline work.
      try {
        const resp = await fetch('./atlas-index.json', { cache: 'no-store' });
        const list = await resp.json();
        const imgCache = await caches.open(IMAGE_CACHE);
        const paths = (list || []).map((s) => s.image).filter(Boolean);
        await Promise.all(paths.map((p) =>
          imgCache.add(p).catch(() => undefined) // individual failures never block install
        ));
      } catch (e) {
        // If index fetch fails, runtime cache-first still fills the cache on demand.
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== IMAGE_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only handle same-origin requests
  if (url.origin !== self.location.origin) return;

  // JPG slices: cache-first (fast, works offline)
  if (url.pathname.toLowerCase().endsWith('.jpg')) {
    event.respondWith(
      caches.open(IMAGE_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const resp = await fetch(req);
          if (resp && resp.ok) cache.put(req, resp.clone());
          return resp;
        } catch (err) {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // App shell documents/scripts: network-first, fall back to cache (offline)
  if (req.mode === 'navigate' || url.pathname.endsWith('.html') ||
      url.pathname.endsWith('.js') || url.pathname.endsWith('.json') ||
      url.pathname.endsWith('.css')) {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy));
          }
          return resp;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
    );
    return;
  }

  // Everything else (icons, etc.): stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((resp) => {
        if (resp && resp.ok) {
          const copy = resp.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy));
        }
        return resp;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
