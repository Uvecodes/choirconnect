'use strict';

const CACHE_VERSION = 'v1.0.1.0.1.3';
const CACHE_NAME    = `choirconnect-${CACHE_VERSION}`;

const STATIC_URLS = [
  './',
  './index.html',
  './404.html',
  './browse.html',
  './manifest.json',
  './offline.html',
  // Pages 
  './pages/browse.html',
  './pages/dashboard.html',
  './pages/login.html',
  './pages/register.html',
  './pages/forgot-password.html',
  './pages/reset-password.html',
  './pages/verify-email.html',
  './pages/upload.html',
  './pages/script-detail.html',
  './pages/support.html',
  // CSS
  './css/style.css',
  './css/main.css',
  './css/dashboard.css',
  './css/browse.css',
  './css/auth.css',
  './css/upload.css',
  './css/support.css',
  './css/script-detail.css',
  './css/404.css',
  './css/pwa-install.css',
  // JS
  './js/config.js',
  './js/api.js',
  './js/auth.js',
  './js/browse.js',
  './js/dashboard.js',
  './js/upload.js',
  './js/utils.js',
  './js/script-detail.js',
  './js/pwa-install.js',
  // Icons
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-180.png',
];

// ── Install: pre-cache the app shell ─────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(STATIC_URLS.map(url => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
      .catch(err => console.warn('[SW] Pre-cache failed (some URLs may not exist yet):', err))
  );
});

// ── Activate: remove stale caches ────────────────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// ── Fetch ─────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // Only handle GET requests
  if (request.method !== 'GET') return;

  // Skip chrome-extension and non-http(s) schemes
  if (!url.protocol.startsWith('http')) return;

  // API requests — network only (never cache auth/data calls)
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(request));
    return;
  }

  // Google Fonts — cache-first (they're immutable once fetched)
  if (url.host === 'fonts.googleapis.com' || url.host === 'fonts.gstatic.com') {
    event.respondWith(cacheFirst(request));
    return;
  }

  // HTML navigation — network-first so users always get fresh pages when online
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstHTML(request));
    return;
  }

  // Static assets — cache-first
  event.respondWith(cacheFirst(request));
});

// ── Strategies ────────────────────────────────────────────────────────────────
async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('Offline', { status: 503 });
  }
}

async function networkFirstHTML(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    // Fall back to the offline page
    return caches.match('./offline.html') || new Response(
      '<!doctype html><html><head><meta charset="utf-8"><title>Offline — ChoirConnect</title></head><body style="font-family:sans-serif;text-align:center;padding:4rem;background:#0d0c1a;color:#fff"><h1>♫</h1><h2>You\'re offline</h2><p>Please check your connection and try again.</p></body></html>',
      { headers: { 'Content-Type': 'text/html' } }
    );
  }
}
