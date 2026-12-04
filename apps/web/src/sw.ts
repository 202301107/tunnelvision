/// <reference lib="webworker" />
import { precacheAndRoute } from 'workbox-precaching';

declare const self: ServiceWorkerGlobalScope;

// Precache the app shell injected at build time by vite-plugin-pwa.
precacheAndRoute(self.__WB_MANIFEST);

// Runtime caching strategies (tiles, API reads) land here per SPEC.md §policy.
