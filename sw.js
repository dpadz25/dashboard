/* ═══════════════════════════════════════════════════════════════
   SERVICE WORKER: web push + a small, safe file cache.

   Push: lets the installed (home-screen) app receive notifications.

   Cache: only files loaded with a ?v= version (the scripts and
   stylesheets in index.html) are served from the cache, because a
   changed file always gets a new ?v= and so a new URL. That means a
   cached copy can never be stale, and the app stops re-downloading
   about 1 MB of unchanged files on every open. Everything else
   (index.html, data, icons) still comes from the network first, with
   the last copy used only when offline. Other sites (Firebase,
   fonts, weather) are not touched.
   ═══════════════════════════════════════════════════════════════ */
'use strict';

const CACHE = 'dash-files-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('dash-files-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim())
));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.searchParams.has('v')) event.respondWith(versioned(req, url));
  else if (req.mode === 'navigate' || req.destination === 'document') event.respondWith(networkFirst(req));
});

// Versioned file: cache first. On a miss, fetch it, store it and drop
// older versions of the same file so the cache doesn't grow.
async function versioned(req, url) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    const copy = res.clone();
    cache.keys().then((keys) => keys.forEach((k) => {
      const ku = new URL(k.url);
      if (ku.pathname === url.pathname && ku.search !== url.search) cache.delete(k);
    }));
    cache.put(req, copy);
  }
  return res;
}

// The page itself: always try the network so updates show right away;
// fall back to the last copy only when offline.
async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) {}
  const title = data.title || 'Dashboard';
  const options = {
    body: data.body || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: data.tag || 'dashboard-tasks',   // replaces an earlier unread one
    data: { url: data.url || './' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if ('focus' in w) return w.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
