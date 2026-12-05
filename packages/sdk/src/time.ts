import type { TimeSource } from './types.js';

/** Real-time TimeSource (seconds since creation). Used when no emulator clock is supplied. */
export function createWallClock(): TimeSource {
  const origin = Date.now();
  return {
    now: () => (Date.now() - origin) / 1000,
    sleep(ms, signal) {
      return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        const onAbort = (): void => {
          clearTimeout(id);
          reject(signal?.reason);
        };
        const id = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    },
  };
}
