// Uygulama kabuğunu önbelleğe alır: ilk yüklemeden sonra internet olmasa da arayüz açılır.
// Hava, rota ve yer adı istekleri önbelleğe alınmaz; uygulama bunları kendi yönetir.
const VERSION = 'hilmitest-v1';
const SHELL = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'icons.js',
  'sample.js',
  'manifest.webmanifest',
  'lib/config.js',
  'lib/errors.js',
  'lib/geo.js',
  'lib/parse.js',
  'lib/risk.js',
  'lib/weather.js',
  'lib/plan.js',
  'lib/net.js',
  'vendor/leaflet.js',
  'vendor/leaflet.css',
  'fonts/barlow-latin-400-normal.woff2',
  'fonts/barlow-latin-ext-400-normal.woff2',
  'fonts/barlow-latin-500-normal.woff2',
  'fonts/barlow-latin-ext-500-normal.woff2',
  'fonts/barlow-latin-600-normal.woff2',
  'fonts/barlow-latin-ext-600-normal.woff2',
  'fonts/barlow-condensed-latin-600-normal.woff2',
  'fonts/barlow-condensed-latin-ext-600-normal.woff2',
  'fonts/barlow-condensed-latin-700-normal.woff2',
  'fonts/barlow-condensed-latin-ext-700-normal.woff2',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];
const TILE_CACHE = 'hilmitest-tiles-v1';
const TILE_LIMIT = 400;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== TILE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trim(cacheName, limit) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - limit; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Harita karoları: önce önbellek, yoksa ağdan al ve sınırlı sayıda sakla
  if (url.hostname.endsWith('basemaps.cartocdn.com')) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') {
          cache.put(req, res.clone());
          trim(TILE_CACHE, TILE_LIMIT);
        }
        return res;
      })
    );
    return;
  }

  // Uygulama dosyaları: önbellekten ver, arkada güncelle (sonraki açılışta yeni sürüm gelir)
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(VERSION).then(async (cache) => {
        const hit = await cache.match(req, { ignoreSearch: true });
        const network = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => hit);
        return hit || network;
      })
    );
  }
});
