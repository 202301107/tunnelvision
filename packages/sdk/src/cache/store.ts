/** Name of the Cache Storage cache the policy prefetches into (SPEC: "tv-prefetch"). */
export const PREFETCH_CACHE = 'tv-prefetch';
/** Name of the cache of responses that were loaded on demand. */
export const LOADED_CACHE = 'tv-loaded';

export interface CacheStore {
  get(url: string): Promise<Response | undefined>;
  put(url: string, res: Response): Promise<void>;
  has(url: string): Promise<boolean>;
  clear(): Promise<void>;
}

/** The slice of CacheStorage we use, so tests can pass a fake (or `null` to force memory). */
export type CachesLike = Pick<CacheStorage, 'open' | 'delete'>;

interface Stored {
  body: ArrayBuffer;
  status: number;
  statusText: string;
  headers: [string, string][];
}

/** Process-memory fallback for environments without Cache Storage (Node, tests, old browsers). */
function createMemoryStore(): CacheStore {
  const map = new Map<string, Stored>();
  return {
    async get(url) {
      const s = map.get(url);
      return s
        ? new Response(s.body.slice(0), { status: s.status, statusText: s.statusText, headers: s.headers })
        : undefined;
    },
    async put(url, res) {
      map.set(url, {
        body: await res.arrayBuffer(),
        status: res.status,
        statusText: res.statusText,
        headers: [...res.headers.entries()],
      });
    },
    async has(url) {
      return map.has(url);
    },
    async clear() {
      map.clear();
    },
  };
}

/**
 * A response cache backed by Cache Storage (`name`), falling back to memory when the
 * environment has none. Keys are absolute URLs.
 */
export function createCacheStore(name: string, caches?: CachesLike | null): CacheStore {
  const impl = caches === undefined ? (globalThis as { caches?: CachesLike }).caches : caches;
  if (!impl) return createMemoryStore();

  const open = (): Promise<Cache> => impl.open(name);
  return {
    async get(url) {
      return (await (await open()).match(url)) ?? undefined;
    },
    async put(url, res) {
      await (await open()).put(url, res);
    },
    async has(url) {
      return (await (await open()).match(url)) !== undefined;
    },
    async clear() {
      await impl.delete(name);
    },
  };
}
