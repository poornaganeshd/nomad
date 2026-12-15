const CACHE_NAME = 'nomad-app-v14';
const APP_SHELL = ['/', '/boot.js', '/manifest.json', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  // NO skipWaiting() here: taking over immediately fires controllerchange,
  // which main.jsx answers with a reload — yanking the app out from under the
  // user mid-scroll every time a deploy lands. The new SW now WAITS until the
  // user taps the "App updated — reload" banner, which posts SKIP_WAITING.
});

self.addEventListener('message', (event) => {
  // waitUntil keeps the just-woken waiting worker alive until skipWaiting
  // completes — without it the promotion can be silently dropped when the
  // worker is stopped right after the message handler returns.
  if (event.data === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

const cacheResponse = async (request, response) => {
  // Only cache responses we can actually inspect. Opaque responses (cross-origin
  // no-cors) may be huge or be cached errors — they evict the app shell silently.
  if (!response || !response.ok || response.type === 'opaque') return response;
  const cache = await caches.open(CACHE_NAME);
  cache.put(request, response.clone());
  return response;
};

// ── Push: retired ──────────────────────────────────────────────────────────
// NOMAD keeps every alert inside the app's notification centre; nothing goes to
// the phone's notification tray. If a push still reaches a device that
// subscribed before that change, drop the subscription instead of showing it.
self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.pushManager.getSubscription()
      .then((sub) => (sub ? sub.unsubscribe() : null))
      .catch(() => null)
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const { request } = event;
  const isNavigation = request.mode === 'navigate';
  const isSameOrigin = new URL(request.url).origin === self.location.origin;
  const isAsset = ['style', 'script', 'worker', 'font', 'image'].includes(request.destination);

  // App shell: serve the cached document INSTANTLY. The OS splash screen lasts
  // until first paint, and the old network-first document made every cold open
  // wait a full network round-trip before showing anything. The network fetch
  // still runs to refresh the cached shell in the background; new deploys keep
  // arriving through the SW update banner, not through this response. Scripts/
  // styles are content-hashed, so they fall through to the cache-first branch
  // below without any staleness risk.
  if (isNavigation) {
    const refresh = fetch(request)
      .then(async (response) => {
        if (response && response.ok && response.type !== 'opaque') {
          const cache = await caches.open(CACHE_NAME);
          await cache.put('/', response.clone());
        }
        return response;
      });
    event.waitUntil(refresh.catch(() => {}));
    event.respondWith(
      caches.match('/').then((cached) => cached || refresh.catch(() => undefined))
    );
    return;
  }

  if (isSameOrigin || isAsset) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => cacheResponse(request, response))
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});

