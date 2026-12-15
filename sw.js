const CACHE_SHELL = 'groundbible-shell-v4.8.3';
const CACHE_DATA = 'groundbible-data-v4.8.3';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './worker_pool.js',
  './search_worker.js',
  './storage_idb.js',
  './ocr_voice.js',
  './manifest.webmanifest',
  './data/catalog.json',
  './data/books_meta.json',
  './data/red_letters.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_SHELL).then((c) => c.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_SHELL && k !== CACHE_DATA).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Immutable 66-book Bible JSON slices: Cache-First (0ms offline speed)
  if (url.pathname.includes('/data/versions/')) {
    event.respondWith(
      caches.open(CACHE_DATA).then((cache) =>
        cache.match(event.request).then((hit) => {
          if (hit) return hit;
          return fetch(event.request).then((resp) => {
            if (resp && resp.status === 200) cache.put(event.request, resp.clone());
            return resp;
          });
        })
      )
    );
    return;
  }

  // App shell (HTML/CSS/JS/manifest): Network-First so updates apply IMMEDIATELY on first open!
  event.respondWith(
    fetch(event.request)
      .then((resp) => {
        if (resp && resp.status === 200) {
          const clone = resp.clone();
          caches.open(CACHE_SHELL).then((c) => c.put(event.request, clone));
        }
        return resp;
      })
      .catch(() => caches.match(event.request))
  );
});
