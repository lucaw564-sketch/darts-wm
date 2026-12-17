// Offline-Speicher: App-Dateien aus dem Cache, Ergebnisse immer frisch aus dem Netz
const CACHE = 'dwm27-v3';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'data/results.json', 'js/wiki.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Eigene Dateien (Seite, Programmteile, Ergebnisse): zuerst Netz, sonst gespeicherte Version
  if (url.origin === location.origin && !url.pathname.includes('/icons/')) {
    const key = e.request.mode === 'navigate' ? 'index.html' : url.pathname.endsWith('results.json') ? 'data/results.json' : e.request;
    e.respondWith(fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
      return r;
    }).catch(() => caches.match(key, { ignoreSearch: true })));
    return;
  }
  // Wikipedia nie zwischenspeichern
  if (url.hostname.endsWith('wikipedia.org')) return;
  // Alles andere (Icons, Schriften): Cache zuerst
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok && (url.origin === location.origin || url.hostname.endsWith('gstatic.com') || url.hostname.endsWith('googleapis.com'))) {
      const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy));
    }
    return r;
  })));
});
