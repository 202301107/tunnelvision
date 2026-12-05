import { registerSW } from 'virtual:pwa-register';

const SYNC_TAG = 'tv-outbox';

/** Register the service worker (production builds; the dev server does not run one). */
export function registerPwa(): void {
  if (!('serviceWorker' in navigator)) return;
  registerSW({ immediate: true });
}

interface SyncManager {
  register(tag: string): Promise<void>;
}

/** Ask the browser to wake the app when the connection returns. A no-op where Background Sync is missing. */
export function requestBackgroundSync(): void {
  if (!('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.ready
    .then((reg) => (reg as ServiceWorkerRegistration & { sync?: SyncManager }).sync?.register(SYNC_TAG))
    .catch(() => undefined);
}

/**
 * Call `flush` whenever something suggests the outbox can drain: the service worker's Background
 * Sync message, or (the fallback for browsers without it, and a second chance everywhere) the
 * window's `online` event. Returns a cleanup.
 */
export function onFlushNudge(flush: () => void): () => void {
  const onMessage = (e: MessageEvent): void => {
    if ((e.data as { type?: string } | null)?.type === 'tv-flush') flush();
  };
  navigator.serviceWorker?.addEventListener('message', onMessage);
  window.addEventListener('online', flush);
  return () => {
    navigator.serviceWorker?.removeEventListener('message', onMessage);
    window.removeEventListener('online', flush);
  };
}
