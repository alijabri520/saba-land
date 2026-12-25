/* SABA LAND service worker: the game has to open and run with no network.
   Shell files are precached on install; everything else (city data, cars, textures,
   voices, skies) is cached the first time it is used, so the second visit is instant
   and the game keeps working offline. */
const VERSION = '"saba-20261225-225600"';
const SHELL = [
  './', './index.html', './manifest.json',
  './src/ui.css', './src/main.js', './src/osmcity.js', './src/nav.js', './src/carphys.js', './src/drift.js',
  './lib/three.module.js', './lib/loaders/GLTFLoader.js', './lib/loaders/DRACOLoader.js',
  './lib/loaders/KTX2Loader.js', './lib/loaders/RGBELoader.js',
  './lib/utils/BufferGeometryUtils.js', './lib/libs/meshopt_decoder.module.js',
  './assets/ui/pwa-192.png', './assets/ui/pwa-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    // one bad URL must not block the install
    await Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // navigation: serve the cached shell when the network is gone
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const c = await caches.open(VERSION);
        c.put('./index.html', fresh.clone()).catch(() => {});
        return fresh;
      } catch (err) {
        const c = await caches.open(VERSION);
        return (await c.match('./index.html')) || (await c.match('./')) || Response.error();
      }
    })());
    return;
  }

  // everything else: cache first, then network, and keep what comes back
  e.respondWith((async () => {
    const c = await caches.open(VERSION);
    const hit = await c.match(req);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.status === 200 && (res.type === 'basic' || res.type === 'default')) c.put(req, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      const again = await c.match(req);
      if (again) return again;
      throw err;
    }
  })());
});
