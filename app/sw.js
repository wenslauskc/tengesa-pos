// Offline support: the whole app is cached on the device. API calls always go to the network.
const VERSION = 'tengesa-v1.9.0';
const SHELL = [
  '/', '/index.html', '/css/app.css', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png',
  '/js/main.js', '/js/db.js', '/js/util.js', '/js/state.js', '/js/license.js', '/js/pubkey.js', '/js/templates.js',
  '/js/receipt.js', '/js/sell.js', '/js/customers.js', '/js/inventory.js', '/js/views.js', '/js/reports.js', '/js/settings.js', '/js/sync.js', '/js/approve.js', '/js/codes.js', '/js/home.js', '/js/icons.js', '/js/update.js', '/js/quotes.js', '/js/fiscal.js', '/js/vat.js', '/js/printer.js', '/fonts/inter.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin')) return;
  // Stale-while-revalidate: open instantly from the device, fetch updates in the background
  // (they apply on next open). Fast even on slow 2G/3G and works fully offline.
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then((res) => { if (res.ok) cache.put(e.request, res.clone()); return res; }).catch(() => null);
    if (cached) { e.waitUntil(net); return cached; }
    return (await net) || (await cache.match('/index.html')) || new Response('Offline', { status: 503 });
  }));
});
