/// <reference lib="webworker" />
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching';

declare const self: ServiceWorkerGlobalScope;

/** Where the SDK's policy engine packs things ahead of a drop (packages/sdk/src/cache/store.ts). */
const PREFETCH_CACHE = 'tv-prefetch';
/** Background Sync tag. The page registers it when the outbox has work; see src/lib/pwa.ts. */
const SYNC_TAG = 'tv-outbox';

// ---------------------------------------------------------------------------- lifecycle

self.addEventListener('install', () => void self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// ---------------------------------------------------------------------------- 1. app shell
// Everything vite built (JS, CSS, fonts, icons, index.html) is precached at install, so the app
// opens with zero network. This is the ONLY thing the worker caches on its own.

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// ---------------------------------------------------------------------------- 2. fetch routing
//
// What the worker deliberately does NOT do: cache the network. There is no runtime caching of
// /api/* (or anything else). The forecaster times /api/probe, so a cached probe would measure the
// cache instead of the link. Responses only ever reach "tv-prefetch" through the SDK's own policy.

self.addEventListener('fetch', (event) => {
  // The precache route above already answered (respondWith also marks the event as handled).
  if (event.defaultPrevented) return;

  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Probes are never touched: no respondWith means the browser goes straight to the network.
  if (url.pathname.startsWith('/api/probe')) return;

  // Deep links (/lab, /record, ...) open the precached shell; the router takes it from there.
  if (req.mode === 'navigate') {
    if (url.pathname.startsWith('/api/')) return;
    event.respondWith(matchPrecache('index.html').then((shell) => shell ?? fetch(req)));
    return;
  }

  // Cache first for whatever the SDK packed ahead of a drop, otherwise the plain network.
  // A miss is NOT stored: the network answer goes back to the page untouched.
  event.respondWith(
    caches
      .open(PREFETCH_CACHE)
      .then((cache) => cache.match(req, { ignoreVary: true }))
      .then((hit) => hit ?? fetch(req))
  );
});

// ---------------------------------------------------------------------------- 3. background sync
// The outbox lives in IndexedDB and is flushed by the SDK inside the page. Background Sync fires
// when the browser thinks the connection is back, even if the tab was idle, and tells the open
// page to flush. Browsers without it use the page's own `online` listener (src/lib/pwa.ts).

interface SyncEvent extends ExtendableEvent {
  readonly tag: string;
}

self.addEventListener('sync', (event) => {
  const sync = event as SyncEvent;
  if (sync.tag !== SYNC_TAG) return;
  sync.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      // No open page to run the flush: fail so the browser retries the sync later.
      if (clients.length === 0) throw new Error('no client to flush the outbox');
      for (const client of clients) client.postMessage({ type: 'tv-flush' });
    })
  );
});
