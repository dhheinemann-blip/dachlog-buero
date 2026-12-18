/* DachLog Büro Service Worker – v1.0.0
 * 100 % lokal & offlinefähig für GitHub Pages (streng getrennt von DachLog).
 * Cache-Name: dachlog-buero-v1.0.0 (löscht beim Aktivieren nur alte dachlog-buero-* Caches).
 */
'use strict';

const SW_VERSION = '1.0.0';
const CACHE_NAME = 'dachlog-buero-v1.0.0';
const CACHE_PREFIX = 'dachlog-buero-';
const NET_TIMEOUT_MS = 3000;
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
];

function isHtmlRequest(req, url) {
  if (req.mode === 'navigate') return true;
  if (url.pathname.endsWith('/') || url.pathname.endsWith('.html')) return true;
  const accept = req.headers.get('accept') || '';
  return accept.includes('text/html');
}

function fetchWithTimeout(url, options, timeoutMs) {
  const ms = Number(timeoutMs) || NET_TIMEOUT_MS;
  const opts = Object.assign({}, options || {});
  if (typeof AbortController === 'function') {
    const controller = new AbortController();
    opts.signal = controller.signal;
    const timer = setTimeout(() => {
      try { controller.abort(); } catch (err) { /* ignore */ }
    }, ms);
    return fetch(url, opts).finally(() => clearTimeout(timer));
  }
  return fetch(url, opts);
}

async function fetchFreshHtml(cacheMode, timeoutMs) {
  const mode = cacheMode || 'no-store';
  const netResp = timeoutMs
    ? await fetchWithTimeout('./index.html', { cache: mode }, timeoutMs)
    : await fetch('./index.html', { cache: mode });
  if (!netResp || !netResp.ok) {
    throw new Error('HTTP ' + (netResp ? netResp.status : 'offline'));
  }
  const cache = await caches.open(CACHE_NAME);
  await Promise.all([
    cache.put('./index.html', netResp.clone()),
    cache.put('./', netResp.clone())
  ]);
  return netResp;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(
      CORE_ASSETS.map(async (assetUrl) => {
        try {
          const resp = await fetchWithTimeout(assetUrl, { cache: 'no-cache' }, 5000);
          if (resp && resp.ok) await cache.put(assetUrl, resp);
        } catch (err) {
          // Offline-Installation oder einzelnes Asset nicht erreichbar -> ignorieren
        }
      })
    );
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  const data = event && event.data;
  if (data && data.type === 'APPLY_UPDATE') {
    event.waitUntil(fetchFreshHtml('no-store', 8000).catch(() => {}));
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Fremde Domains (z. B. Google Apps Script / PHP-Briefkasten) niemals cachen
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;

  // 1. Stiller Update-Check: direkt vom Server (no-store), Cache bleibt unberührt
  if (url.searchParams.has('dachlog_buero_check')) {
    event.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }

  // 2. Gezieltes Update anwenden (?dachlog_buero_apply=1)
  if (url.searchParams.has('dachlog_buero_apply')) {
    event.respondWith((async () => {
      try {
        return await fetchFreshHtml('no-store', 8000);
      } catch (err) {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  // 3. HTML / Navigation: Network-First mit 3s-Timeout, Fallback auf Cache
  if (isHtmlRequest(req, url)) {
    event.respondWith((async () => {
      try {
        return await fetchFreshHtml('no-cache', NET_TIMEOUT_MS);
      } catch (err) {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  // 4. Statische Assets (Manifest, Icons): Cache-First mit Fallback aufs Netz
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req);
    if (cached) return cached;
    try {
      const resp = await fetch(req);
      if (resp && resp.ok) await cache.put(req, resp.clone());
      return resp;
    } catch (err) {
      return Response.error();
    }
  })());
});
