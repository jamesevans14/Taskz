// Keeps the app opening offline, and shows reminders when they arrive.
const CACHE = 'both-v3';
const FILES = ['./', 'index.html', 'style.css', 'theme.js', 'app.js', 'store.js', 'dates.js', 'config.js', 'manifest.webmanifest',
  'vendor/supabase.js', 'vendor/bricolage.woff2', 'icons/192.png', 'icons/180.png', 'icons/badge.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('both-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./'))));
});
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch { /* show the fallback */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Both', {
    body: d.body || '', tag: d.tag || 'both', renotify: true, icon: 'icons/192.png', badge: 'icons/badge.png',
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs.find(x => x.url.startsWith(self.registration.scope));
    return c ? c.focus() : self.clients.openWindow('./');
  }));
});
