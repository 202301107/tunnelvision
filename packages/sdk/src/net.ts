import type { TimeSource } from './types.js';

/** `fetch` that also understands `bytesHint` (the emulator uses it to size responses without Content-Length). */
export type ShapedFetch = (url: string, init?: RequestInit & { bytesHint?: number }) => Promise<Response>;

export interface RetryOptions {
  /** Extra attempts after the first. 0 = try once. */
  retries: number;
  /** Max wait for response headers, per attempt (timeline ms). */
  timeoutMs: number;
  /** First retry delay; doubles each retry. */
  baseDelayMs: number;
}

/** A fully-read response: the body is in memory, so it can be cached and re-served. */
export interface Fetched {
  status: number;
  statusText: string;
  headers: Headers;
  body: ArrayBuffer;
}

const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

export function toResponse(f: Fetched): Response {
  return new Response(NULL_BODY_STATUS.has(f.status) ? null : f.body.slice(0), {
    status: f.status,
    statusText: f.statusText,
    headers: f.headers,
  });
}

/** One attempt, aborted if the headers have not arrived within `timeoutMs` of timeline time. */
async function attempt(
  fetchFn: ShapedFetch,
  clock: TimeSource,
  url: string,
  init: RequestInit & { bytesHint?: number },
  timeoutMs: number
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = new AbortController();
  const caller = init.signal ?? undefined;
  const onCallerAbort = (): void => ctrl.abort(caller?.reason);
  caller?.addEventListener('abort', onCallerAbort, { once: true });

  clock.sleep(timeoutMs, timer.signal).then(
    () => ctrl.abort(new TypeError('NetworkError: timeout')),
    () => undefined // cancelled: the headers arrived in time
  );
  try {
    return await fetchFn(url, { ...init, signal: ctrl.signal });
  } finally {
    timer.abort();
    caller?.removeEventListener('abort', onCallerAbort);
  }
}

/**
 * Fetch and fully read a response, retrying network errors, timeouts and 5xx with exponential
 * backoff (baseDelayMs, x2, ...). 4xx is a real answer and is returned as-is. After the last
 * attempt a 5xx is returned (it is a response); a network error is thrown.
 */
export async function fetchBuffered(
  env: { fetch: ShapedFetch; clock: TimeSource },
  url: string,
  init: RequestInit & { bytesHint?: number },
  retry: RetryOptions
): Promise<Fetched> {
  let lastError: unknown;

  for (let i = 0; i <= retry.retries; i++) {
    if (init.signal?.aborted) throw init.signal.reason ?? new DOMException('Aborted', 'AbortError');
    const last = i === retry.retries;

    try {
      const res = await attempt(env.fetch, env.clock, url, init, retry.timeoutMs);
      const body = await res.arrayBuffer();
      const fetched: Fetched = { status: res.status, statusText: res.statusText, headers: res.headers, body };
      if (res.status < 500 || last) return fetched;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (init.signal?.aborted) throw err; // the caller gave up; do not retry
      lastError = err;
    }

    if (!last) await env.clock.sleep(retry.baseDelayMs * 2 ** i, init.signal ?? undefined);
  }
  throw lastError;
}
