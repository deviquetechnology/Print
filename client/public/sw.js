/* Devique Print service worker
 * - Web Push notifications even when the tab is closed or the phone is locked.
 * - Fast, never-stale loading:
 *     HTML pages (navigations)  -> network-first (always the newest deploy), cached copy only when offline
 *     /assets/* (hashed files)  -> cache-first (file names change on every deploy, so they never go stale)
 *     /api, /socket.io, other origins, non-GET -> not touched at all
 */
const VERSION = 'v3';
const ASSET_CACHE = `dp-assets-${VERSION}`;
const PAGE_CACHE = `dp-pages-${VERSION}`;
const MAX_ASSETS = 80;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const keep = [ASSET_CACHE, PAGE_CACHE];
  const names = await caches.keys();
  await Promise.all(names.filter((n) => n.startsWith('dp-') && !keep.includes(n)).map((n) => caches.delete(n)));
  if (self.registration.navigationPreload) await self.registration.navigationPreload.enable().catch(() => {});
  await self.clients.claim();
})()));

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_ASSETS) await Promise.all(keys.slice(0, keys.length - MAX_ASSETS).map((k) => cache.delete(k)));
}

async function assetFirst(event) {
  const cache = await caches.open(ASSET_CACHE);
  const hit = await cache.match(event.request);
  if (hit) return hit;
  const res = await fetch(event.request);
  if (res.ok && res.type === 'basic') event.waitUntil(cache.put(event.request, res.clone()).then(() => trim(cache)));
  return res;
}

async function pageNetworkFirst(event) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    const res = (await event.preloadResponse) || (await fetch(event.request));
    if (res.ok && res.type === 'basic') event.waitUntil(cache.put('/', res.clone()));
    return res;
  } catch (e) {
    // The Windows desktop app shows its own offline screen when a page fails to load: let it.
    const cached = /Electron/i.test(self.navigator.userAgent) ? null : await cache.match('/');
    if (cached) return cached;
    throw e;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/socket.io')) return;
  if (req.mode === 'navigate') { event.respondWith(pageNetworkFirst(event)); return; }
  if (url.pathname.startsWith('/assets/')) event.respondWith(assetFirst(event));
});

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: 'Devique Print', body: event.data && event.data.text() }; }
  const title = d.title || 'Devique Print';
  event.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    requireInteraction: !!d.sound, // new job stays on screen until the shopkeeper sees it
    vibrate: [200, 100, 200, 100, 300],
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const same = all.find((c) => c.url.startsWith(url));
    if (same) { await same.focus(); return; }
    await self.clients.openWindow(url);
  })());
});
