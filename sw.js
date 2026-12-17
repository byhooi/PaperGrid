'use strict';

// 离线预缓存列表：发布静态文件或更新版本号时同步递增 CACHE_NAME。
const CACHE_NAME = 'papergrid-offline-v1';
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './style.css',
  './config.js',
  './layout.js',
  './render.js',
  './exports.js',
  './app.js',
  './favicon.svg',
  './manifest.webmanifest',
  './assets/PaperGridSans.ttf',
  './assets/papergrid-font.js',
  './assets/jspdf-4.2.1.umd.min.js',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 缓存优先并后台静默刷新，兼顾离线秒开与线上迭代更新。
  event.respondWith(
    caches.open(CACHE_NAME).then(cache =>
      cache.match(request).then(cached => {
        const network = fetch(request).then(response => {
          if (response && response.ok && response.type === 'basic') {
            cache.put(request, response.clone());
          }
          return response;
        }).catch(() => cached || (request.mode === 'navigate' ? cache.match('./index.html') : Response.error()));
        if (cached) {
          event.waitUntil(network);
          return cached;
        }
        return network;
      })
    )
  );
});
