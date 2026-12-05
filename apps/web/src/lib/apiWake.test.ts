import { describe, expect, it } from 'vitest';
import { AWAKE_TTL_MS, healthUrl, markAwake, recentlyAwake, retryDelayMs, wakeApi } from './apiWake';

function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

describe('wakeApi', () => {
  it('returns as soon as the health check answers 200', async () => {
    const clock = fakeClock();
    const urls: string[] = [];
    const result = await wakeApi(
      { ...clock, fetchFn: async (url) => (urls.push(url), { ok: true }) },
      { base: 'https://api.example.com/' }
    );
    expect(result).toBe('awake');
    expect(urls).toEqual(['https://api.example.com/api/health?db=1']);
  });

  it('keeps retrying through errors and 5xx until the host is up', async () => {
    const clock = fakeClock();
    let calls = 0;
    const fails: number[] = [];
    const result = await wakeApi(
      {
        ...clock,
        onAttempt: (n) => fails.push(n),
        fetchFn: async () => {
          calls++;
          if (calls === 1) throw new TypeError('Failed to fetch');
          if (calls === 2) return { ok: false }; // 502/503 from the proxy while booting
          return { ok: true };
        },
      },
      { base: '' }
    );
    expect(result).toBe('awake');
    expect(calls).toBe(3);
    expect(fails).toEqual([1, 2]);
    expect(clock.now()).toBe(retryDelayMs(1) + retryDelayMs(2));
  });

  it('gives up after maxMs', async () => {
    const clock = fakeClock();
    const result = await wakeApi({ ...clock, fetchFn: async () => ({ ok: false }) }, { base: '', maxMs: 10_000 });
    expect(result).toBe('gave-up');
    expect(clock.now()).toBeGreaterThanOrEqual(10_000 - 4000);
  });

  it('stops when aborted', async () => {
    const ctrl = new AbortController();
    const clock = fakeClock();
    const result = await wakeApi(
      {
        ...clock,
        fetchFn: async () => {
          ctrl.abort();
          return { ok: false };
        },
      },
      { base: '', signal: ctrl.signal }
    );
    expect(result).toBe('aborted');
  });

  it('aborts a request that hangs past attemptTimeoutMs', async () => {
    const clock = fakeClock();
    let calls = 0;
    const result = await wakeApi(
      {
        ...clock,
        fetchFn: (_url, { signal }) =>
          ++calls === 1
            ? new Promise((_res, rej) => signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))
            : Promise.resolve({ ok: true }),
      },
      { base: '', attemptTimeoutMs: 20 }
    );
    expect(result).toBe('awake');
    expect(calls).toBe(2);
  });
});

describe('helpers', () => {
  it('backs off 1, 2, 3, then 4 s', () => {
    expect([1, 2, 3, 4, 9].map(retryDelayMs)).toEqual([1000, 2000, 3000, 4000, 4000]);
  });

  it('builds the health URL without doubled slashes', () => {
    expect(healthUrl('https://a.b/')).toBe('https://a.b/api/health?db=1');
    expect(healthUrl('')).toBe('/api/health?db=1');
  });

  it('remembers a recent wake for less than the sleep window', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(recentlyAwake(1000, storage)).toBe(false);
    markAwake(1000, storage);
    expect(recentlyAwake(1000 + AWAKE_TTL_MS - 1, storage)).toBe(true);
    expect(recentlyAwake(1000 + AWAKE_TTL_MS, storage)).toBe(false);
  });
});
