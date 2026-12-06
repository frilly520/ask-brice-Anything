const CACHE_NAME = 'ask-brice-v10';
const ASSETS = [
  '/',
  '/index.html',
  '/style.css',
  '/script.js',
  '/live.js',
  '/video-launcher.js',
  '/video-url.json',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/icon-384.png',
  '/assets/brain-logo.png',
  '/assets/live-human.jpg',
  '/assets/live-human-talk1.jpg',
  '/assets/live-human-talk2.jpg',
  '/icons/icon-192.png',
  '/public/assets/aistudio/Screenshot_20261120_192458_Chrome_2e29c651.jpg'
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.url.includes('/api/')) return;
  e.respondWith(
    fetch(e.request).catch(() => caches.match(e.request))
  );
});
