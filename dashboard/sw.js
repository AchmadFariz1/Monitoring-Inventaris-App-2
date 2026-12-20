'use strict';

const CACHE_NAME = 'eitss-v5';
const STATIC_ASSETS = [
  '/',
  '/css/main.css',
  '/css/devices.css',
  '/css/events.css',
  '/css/account.css',
  '/js/app.js',
  '/js/devices.js',
  '/js/events.js',
  '/js/account.js',
  '/js/charts.js',
  '/js/device-detail.js',
];

// Install: pre-cache all static assets
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

// Activate: clean up old caches
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Fetch strategy:
//  - API requests (/api/*): Network-first, fail silently (let app handle offline)
//  - Static assets: Cache-first with network fallback
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Skip non-GET and cross-origin requests
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  // SSE stream: never cache
  if (url.pathname === '/api/stream') return;

  // API calls: network only (let app.js handle errors + localStorage fallback)
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(event.request).catch(() =>
        new Response(JSON.stringify({ success: false, error: 'offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    return;
  }

  // Static assets: network-first with cache fallback
  event.respondWith(
    fetch(event.request)
      .then(res => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request).then(c => c || caches.match('/')))
  );
});

