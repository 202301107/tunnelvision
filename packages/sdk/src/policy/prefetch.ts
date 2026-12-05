import type { CacheStore } from '../cache/index.js';
import type { DeclaredItem } from '../types.js';

export interface PrefetchDeps {
  /** The shaped fetch (emulator in the Lab). Accepts `bytesHint` like tv.fetch does. */
  fetch: (url: string, init: RequestInit & { bytesHint?: number }) => Promise<Response>;
  store: CacheStore;
  resolveUrl: (url: string) => string;
  signal?: AbortSignal;
  onStored?: (item: DeclaredItem, bytes: number, url: string) => void;
}

export interface PrefetchResult {
  fetched: string[];
  skipped: string[];
  /** Set when the network failed part-way; the remaining items were not attempted. */
  failedAt?: string;
}

/**
 * Download `items` one at a time, in the order given (the scheduler's EDF order), into
 * `store`. One at a time on purpose: that is the model the scheduler's finish times assume,
 * and it means the most urgent item has the whole pipe.
 *
 * Only `fetch`-kind items are downloaded. Stops at the first network error or abort rather
 * than burning the remaining time on a dead link.
 */
export async function prefetchItems(
  items: readonly DeclaredItem[],
  deps: PrefetchDeps
): Promise<PrefetchResult> {
  const result: PrefetchResult = { fetched: [], skipped: [] };

  for (const item of items) {
    if (item.kind !== 'fetch') continue;
    if (deps.signal?.aborted) break;

    const url = deps.resolveUrl(item.url);
    if (await deps.store.has(url)) {
      result.skipped.push(item.id);
      continue;
    }

    try {
      const res = await deps.fetch(url, { bytesHint: item.bytes, signal: deps.signal });
      if (!res.ok) {
        result.skipped.push(item.id);
        continue;
      }
      const body = await res.arrayBuffer();
      await deps.store.put(
        url,
        new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
      );
      deps.onStored?.(item, body.byteLength, url);
      result.fetched.push(item.id);
    } catch {
      result.failedAt = item.id;
      break;
    }
  }
  return result;
}
