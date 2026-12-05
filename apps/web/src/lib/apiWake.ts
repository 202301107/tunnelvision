/**
 * Waking a sleeping API host. A free Render service stops after ~15 idle minutes and takes up to a
 * minute to boot on the next request; Neon's database can be suspended too. `GET /api/health?db=1`
 * starts both, so we call it until it answers 200.
 *
 * Pure: fetch, sleep and the clock are injected so the retry rules are testable.
 */

export interface WakeDeps {
  fetchFn: (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean }>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  now: () => number;
  /** Called after every failed attempt with the number of attempts so far. */
  onAttempt?: (attempts: number) => void;
}

export interface WakeOptions {
  base: string;
  /** Stop trying after this long. */
  maxMs?: number;
  /** One request may hang this long (a booting host often holds the connection open). */
  attemptTimeoutMs?: number;
  signal?: AbortSignal;
}

export type WakeResult = 'awake' | 'gave-up' | 'aborted';

export const healthUrl = (base: string): string => `${base.replace(/\/+$/, '')}/api/health?db=1`;

/** 1 s, 2 s, 3 s, then every 4 s: quick to notice the host is up, gentle while it boots. */
export const retryDelayMs = (attempt: number): number => Math.min(4000, 1000 * attempt);

export async function wakeApi(deps: WakeDeps, opts: WakeOptions): Promise<WakeResult> {
  const maxMs = opts.maxMs ?? 120_000;
  const attemptTimeoutMs = opts.attemptTimeoutMs ?? 15_000;
  const started = deps.now();
  let attempts = 0;

  while (!opts.signal?.aborted) {
    attempts++;
    const ctrl = new AbortController();
    const onOuterAbort = (): void => ctrl.abort();
    opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), attemptTimeoutMs);
    try {
      const res = await deps.fetchFn(healthUrl(opts.base), { signal: ctrl.signal });
      if (res.ok) return 'awake';
    } catch {
      // network error, 502 page from the proxy, timeout: all just mean "not up yet"
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onOuterAbort);
    }
    if (opts.signal?.aborted) break;
    deps.onAttempt?.(attempts);
    if (deps.now() - started >= maxMs) return 'gave-up';
    await deps.sleep(retryDelayMs(attempts), opts.signal).catch(() => undefined);
  }
  return 'aborted';
}

// ---------------------------------------------------------------------------- remembering a wake

const AWAKE_KEY = 'tv.apiAwakeAt';
/** Render sleeps after 15 idle minutes; trust a recent success for less than that. */
export const AWAKE_TTL_MS = 10 * 60_000;

export function recentlyAwake(now: number, storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): boolean {
  const at = Number(storage?.getItem(AWAKE_KEY));
  return Number.isFinite(at) && at > 0 && now - at >= 0 && now - at < AWAKE_TTL_MS;
}

export function markAwake(now: number, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): void {
  try {
    storage?.setItem(AWAKE_KEY, String(now));
  } catch {
    // storage full or blocked: waking again next time is harmless
  }
}

function safeStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
