// Service worker for the studio app. Pages and code are fetched fresh when online
// and fall back to the saved copy when offline. Order data always comes from the API.
const CACHE = 'studio-v3';
const SHELL = ['./', '../css/app.css', '../js/config.js', '../js/common.js', '../img/logo.jpg',
  '../fonts/bodoni-moda-500.woff2', '../fonts/figtree-400.woff2', '../fonts/figtree-600.woff2', '../fonts/dancing-script-700.woff2',
  '../img/icons/studio-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // API calls go straight to the network
  const isFont = url.pathname.includes('/fonts/') || url.pathname.includes('/img/');
  if (isFont) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })));
    return;
  }
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
