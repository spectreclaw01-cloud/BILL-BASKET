const CACHE_NAME = 'bill-basket-assets-v50';
const APP_SHELL = [
  './receipt-intelligence.js?v=18',
  './app.js?v=reminder-controls-1',
  './receipt-allocation.mjs?v=1',
  './retailer-products.mjs?v=1',
  './assets/bill-basket-tote.png',
  './theme-init.js',
  './invite-link.js?v=1',
  './assets/fonts/dm-sans-latin.woff2',
  './assets/fonts/fraunces-latin.woff2',
  './manifest.webmanifest',
  './assets/favicon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/receipt-placeholder.svg',
  './assets/product-placeholder.svg',
  './assets/vendor/dompurify-3.5.0.min.js'
];

async function staleWhileRevalidate(request) {
  const cached = await caches.match(request);
  const update = fetch(request).then(async (response) => {
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response.clone());
    }
    return response;
  }).catch(() => undefined);
  return cached || update;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(APP_SHELL.map((url) => cache.add(url).catch(() => undefined)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('bill-basket-') && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' || request.headers.has('RSC')) return;
  if (!APP_SHELL.some((asset) => new URL(asset, self.registration.scope).href === url.href) && !url.pathname.startsWith('/assets/')) return;
  event.respondWith(staleWhileRevalidate(request));
});
