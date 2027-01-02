// Offline-Speicher: App-Dateien aus dem Cache, Ergebnisse immer frisch aus dem Netz
const CACHE = 'dwm27-v9';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'data/results.json', 'js/wiki.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(async ks => {
    await Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
    // Bis v8 konnte sich die Seite nicht selbst neu laden. Nicht abwarten, sonst blockiert es sich gegenseitig.
    if (ks.some(k => /^dwm27-v[1-8]$/.test(k))) self.clients.matchAll({ type: 'window' }).then(cs => cs.forEach(c => c.navigate(c.url).catch(() => {})));
  }));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Eigene Dateien (Seite, Programmteile, Ergebnisse): zuerst Netz, sonst gespeicherte Version
  if (url.origin === location.origin && !url.pathname.includes('/icons/')) {
    const key = e.request.mode === 'navigate' ? 'index.html' : url.pathname.endsWith('results.json') ? 'data/results.json' : e.request;
    // no-cache: immer nachfragen, sonst kommt bis zu 10 Minuten lang die alte Version
    const net = fetch(e.request, { cache: 'no-cache' }).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
      return r;
    });
    const saved = () => caches.match(key, { ignoreSearch: true });
    // Höchstens 6 Sekunden aufs Netz warten (Funkloch), dann die gespeicherte Version zeigen
    e.respondWith(new Promise(done => {
      let over = false;
      const finish = r => { if (!over && r) { over = true; done(r); } };
      const t = setTimeout(() => saved().then(finish), 6000);
      net.then(r => { clearTimeout(t); finish(r); })
         .catch(() => saved().then(c => finish(c || Response.error())));
    }));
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

// Benachrichtigungen vom Tippspiel
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch { /* Standardtext */ }
  e.waitUntil(self.registration.showNotification(d.titel || 'Darts-WM Tippspiel', {
    body: d.text || 'Es gibt etwas Neues im Tippspiel.', tag: d.tag || 'tippspiel', lang: 'de',
    icon: 'icons/icon-192.png', badge: 'icons/icon-192.png'
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const ziel = new URL('./#tippspiel', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async cs => {
    const c = cs.find(x => x.url.startsWith(self.registration.scope));
    if (!c) return self.clients.openWindow(ziel);
    await c.navigate(ziel).catch(() => {});
    return c.focus();
  }));
});
