import { describe, expect, it, vi } from 'vitest';
import { createCacheStore } from '../cache/index.js';
import type { BudgetItem, DeclaredItem, Forecast, PolicyState } from '../types.js';
import { adaptationFor, gzip } from './adapt.js';
import { nextState, shouldPrepare, shouldRelax } from './machine.js';
import { createPolicy, type PolicyDeps } from './policy.js';
import { prefetchItems } from './prefetch.js';

const KB = 1024;

const forecast = (over: Partial<Forecast> = {}): Forecast => ({
  pDrop15s: 0,
  etaDarkSec: null,
  kbpsNow: 800,
  kbpsSeries: Array.from({ length: 30 }, () => 800), // 100,000 B/s
  confidence: 1,
  reasons: [],
  ...over,
});

/** Zone ahead in 10 s: only the first 10 s of the series carry data. */
const ahead = (): Forecast =>
  forecast({
    pDrop15s: 0.7,
    etaDarkSec: 10,
    kbpsSeries: Array.from({ length: 30 }, (_, t) => (t < 10 ? 800 : 0)),
  });

const decl = (id: string, kb: number, value: number, over: Partial<DeclaredItem> = {}): DeclaredItem => ({
  id,
  kind: 'fetch',
  url: `/${id}`,
  bytes: kb * KB,
  value,
  deadline: 'before-drop',
  ...over,
});

function fakeDeps(declared: DeclaredItem[], outbox: BudgetItem[] = []) {
  const calls: string[] = [];
  const prefetched: string[][] = [];
  const deps: PolicyDeps = {
    getDeclared: () => declared,
    getOutboxItems: async () => outbox,
    flushOutbox: vi.fn(async (force: boolean) => void calls.push(force ? 'flush(force)' : 'flush')),
    prefetch: vi.fn(async (items: DeclaredItem[]) => {
      calls.push('prefetch');
      prefetched.push(items.map((i) => i.id));
    }),
  };
  return { deps, calls, prefetched };
}

describe('state machine', () => {
  const quiet = forecast();
  const run = (state: PolicyState, f: Forecast, link: 'up' | 'down' = 'up', recoveryDone = false) =>
    nextState(state, { forecast: f, link, recoveryDone });

  it('NORMAL -> PREPARE when pDrop15s > 0.5 or etaDarkSec < 30', () => {
    expect(run('NORMAL', quiet)).toBe('NORMAL');
    expect(run('NORMAL', forecast({ pDrop15s: 0.51 }))).toBe('PREPARE');
    expect(run('NORMAL', forecast({ pDrop15s: 0.5 }))).toBe('NORMAL'); // strictly greater
    expect(run('NORMAL', forecast({ etaDarkSec: 29 }))).toBe('PREPARE');
    expect(run('NORMAL', forecast({ etaDarkSec: 30 }))).toBe('NORMAL'); // strictly less
  });

  it('PREPARE -> DARK when the link goes down; a surprise drop goes NORMAL -> DARK', () => {
    expect(run('PREPARE', ahead(), 'down')).toBe('DARK');
    expect(run('NORMAL', quiet, 'down')).toBe('DARK');
  });

  it('DARK -> RECOVER when the link is back, RECOVER -> NORMAL once recovery is done', () => {
    expect(run('DARK', quiet, 'down')).toBe('DARK');
    expect(run('DARK', quiet, 'up')).toBe('RECOVER');
    expect(run('RECOVER', quiet, 'up', false)).toBe('RECOVER');
    expect(run('RECOVER', quiet, 'up', true)).toBe('NORMAL');
    expect(run('RECOVER', quiet, 'down')).toBe('DARK');
  });

  it('has hysteresis: PREPARE only relaxes once the alarm is clearly over', () => {
    expect(shouldPrepare(forecast({ pDrop15s: 0.4, etaDarkSec: 25 }))).toBe(true);
    expect(run('PREPARE', forecast({ pDrop15s: 0.4 }))).toBe('PREPARE'); // between 0.3 and 0.5
    expect(run('PREPARE', forecast({ pDrop15s: 0.1, etaDarkSec: 35 }))).toBe('PREPARE');
    expect(shouldRelax(forecast({ pDrop15s: 0.1, etaDarkSec: 45 }))).toBe(true);
    expect(run('PREPARE', quiet)).toBe('NORMAL');
  });
});

describe('policy', () => {
  it('on PREPARE: plans, flushes the outbox, then prefetches the chosen items in EDF order', async () => {
    const items = [
      decl('map', 200, 40, { neededBySec: 8 }),
      decl('profile', 20, 90, { neededBySec: 3 }),
      decl('menu', 30, 70),
      decl('promo', 50, 5, { deadline: 'whenever' }),
    ];
    const { deps, calls, prefetched } = fakeDeps(items);
    const policy = createPolicy(deps);
    const plans: number[] = [];
    policy.on('plan', (p) => plans.push(p.chosen.length));

    expect(policy.update(ahead(), 'up')).toBe('PREPARE');
    await policy.idle();

    expect(calls).toEqual(['flush', 'prefetch']); // writes before reads
    expect(prefetched[0]).toEqual(['profile', 'map', 'menu']); // EDF: needed-by 3, 8, then none
    expect(policy.getPlan()!.chosen.map((i) => i.id)).toEqual(['profile', 'map', 'menu']);
    expect(policy.getDeferred().map((i) => i.id)).toEqual(['promo']); // whenever is deferred
    expect(plans).toEqual([3]);
  });

  it('spends the budget by value: what does not fit is deferred, not prefetched', async () => {
    // ~10 s * 100,000 B/s * 0.7 = 700 KB budget; these want 900 KB.
    const items = [decl('hero', 600, 20), decl('a', 300, 80), decl('b', 300, 70)];
    const { deps, prefetched } = fakeDeps(items);
    const policy = createPolicy(deps);
    policy.update(ahead(), 'up');
    await policy.idle();
    expect(new Set(prefetched[0])).toEqual(new Set(['a', 'b']));
    expect(policy.getDeferred().map((i) => i.id)).toEqual(['hero']);
  });

  it('reserves budget for pending outbox writes (as critical uploads) and sends them first', async () => {
    const write: BudgetItem = { id: 'out-1', kind: 'upload', bytes: 600 * KB, value: 100, deadline: 'critical' };
    const items = [decl('a', 60, 80), decl('b', 300, 70)];
    const { deps, prefetched } = fakeDeps(items, [write]);
    const policy = createPolicy(deps);
    policy.update(ahead(), 'up');
    await policy.idle();
    expect(policy.getPlan()!.chosen[0].id).toBe('out-1');
    expect(prefetched[0]).toEqual(['a']); // budget ~683 KiB: the 600 KiB write leaves room for 'a' (60) but not 'b' (300)
  });

  it('turns the adaptations on in PREPARE and DARK, off in NORMAL and RECOVER', () => {
    expect(adaptationFor('NORMAL')).toEqual({ compressJson: false, imageQuality: null, tileZoomDelta: 0, deferWhenever: false });
    expect(adaptationFor('RECOVER').compressJson).toBe(false);
    for (const s of ['PREPARE', 'DARK'] as const) {
      expect(adaptationFor(s)).toEqual({ compressJson: true, imageQuality: 0.6, tileZoomDelta: -1, deferWhenever: true });
    }
  });

  it('DARK aborts a prefetch still in progress', async () => {
    let signal: AbortSignal | undefined;
    const { deps } = fakeDeps([decl('a', 10, 50)]);
    deps.prefetch = async (_items, s) => {
      signal = s;
      await new Promise((r) => s.addEventListener('abort', r, { once: true }));
    };
    const policy = createPolicy(deps);
    policy.update(ahead(), 'up');
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(signal!.aborted).toBe(false);
    policy.update(ahead(), 'down');
    expect(signal!.aborted).toBe(true);
    await policy.idle();
    expect(policy.getState()).toBe('DARK');
  });

  it('RECOVER: force-flushes the outbox, then resumes deferred items, then returns to NORMAL', async () => {
    const items = [decl('now', 20, 90), decl('later', 40, 5, { deadline: 'whenever' })];
    const { deps, calls, prefetched } = fakeDeps(items);
    const policy = createPolicy(deps);
    const states: string[] = [];
    policy.on('state', (c) => states.push(`${c.from}>${c.to}`));

    policy.update(ahead(), 'up');
    await policy.idle();
    policy.update(ahead(), 'down');
    calls.length = 0;
    prefetched.length = 0;

    policy.update(forecast(), 'up'); // link is back
    expect(policy.getState()).toBe('RECOVER');
    await policy.idle();

    expect(calls).toEqual(['flush(force)', 'prefetch']);
    expect(prefetched).toEqual([['later']]); // the deferred item, nothing else
    expect(policy.getState()).toBe('NORMAL');
    expect(policy.getDeferred()).toEqual([]);
    expect(states).toEqual(['NORMAL>PREPARE', 'PREPARE>DARK', 'DARK>RECOVER', 'RECOVER>NORMAL']);
  });

  it('a false alarm (PREPARE -> NORMAL) resumes the deferred items too', async () => {
    const items = [decl('later', 40, 5, { deadline: 'whenever' })];
    const { deps, prefetched } = fakeDeps(items);
    const policy = createPolicy(deps);
    policy.update(ahead(), 'up');
    await policy.idle();
    prefetched.length = 0;
    policy.update(forecast(), 'up');
    await policy.idle();
    expect(policy.getState()).toBe('NORMAL');
    expect(prefetched).toEqual([['later']]);
  });

  it('losing the link during RECOVER goes back to DARK and stops the recovery', async () => {
    const { deps } = fakeDeps([]);
    let release!: () => void;
    deps.flushOutbox = () => new Promise<void>((r) => (release = r));
    const policy = createPolicy(deps);
    policy.update(forecast(), 'down');
    policy.update(forecast(), 'up');
    expect(policy.getState()).toBe('RECOVER');
    policy.update(forecast(), 'down');
    expect(policy.getState()).toBe('DARK');
    release();
    await policy.idle();
    expect(policy.getState()).toBe('DARK'); // the late finish did not resurrect NORMAL
  });

  it('reports a failing side effect instead of throwing from update()', async () => {
    const { deps } = fakeDeps([decl('a', 10, 50)]);
    deps.flushOutbox = async () => {
      throw new Error('boom');
    };
    const policy = createPolicy(deps);
    const errors: string[] = [];
    policy.on('error', (e) => errors.push(e.phase));
    expect(() => policy.update(ahead(), 'up')).not.toThrow();
    await policy.idle();
    expect(errors).toEqual(['prepare']);
  });
});

describe('prefetchItems', () => {
  const deps = (fetchImpl: (url: string) => Promise<Response>, store = createCacheStore('t', null)) => ({
    fetch: (url: string) => fetchImpl(url),
    store,
    resolveUrl: (u: string) => `http://api${u}`,
  });

  it('stores each response in order, skips cached ones and non-fetch items', async () => {
    const store = createCacheStore('t', null);
    await store.put('http://api/b', new Response('old'));
    const order: string[] = [];
    const stored: string[] = [];
    const items = [
      decl('a', 1, 1),
      decl('b', 1, 1),
      { ...decl('u', 1, 1), kind: 'upload' as const },
      decl('c', 1, 1),
    ];
    const r = await prefetchItems(items, {
      ...deps(async (u) => (order.push(u), new Response(`body:${u}`)), store),
      onStored: (i) => stored.push(i.id),
    });
    expect(order).toEqual(['http://api/a', 'http://api/c']);
    expect(r).toEqual({ fetched: ['a', 'c'], skipped: ['b'] });
    expect(stored).toEqual(['a', 'c']);
    expect(await (await store.get('http://api/a'))!.text()).toBe('body:http://api/a');
    expect(await (await store.get('http://api/b'))!.text()).toBe('old'); // not overwritten
  });

  it('stops at the first network failure instead of hammering a dead link', async () => {
    const calls: string[] = [];
    const r = await prefetchItems([decl('a', 1, 1), decl('b', 1, 1), decl('c', 1, 1)], deps(async (u) => {
      calls.push(u);
      if (u.endsWith('/b')) throw new TypeError('NetworkError');
      return new Response('ok');
    }));
    expect(calls).toHaveLength(2);
    expect(r).toMatchObject({ fetched: ['a'], failedAt: 'b' });
  });

  it('passes bytesHint through so the emulator charges the declared size', async () => {
    let hint: number | undefined;
    await prefetchItems([decl('a', 50, 1)], {
      ...deps(async () => new Response('x')),
      fetch: async (_u, init) => ((hint = init.bytesHint), new Response('x')),
    });
    expect(hint).toBe(50 * KB);
  });

  it('does not store error responses', async () => {
    const store = createCacheStore('t', null);
    const r = await prefetchItems([decl('a', 1, 1)], deps(async () => new Response('no', { status: 500 }), store));
    expect(r.skipped).toEqual(['a']);
    expect(await store.has('http://api/a')).toBe(false);
  });
});

describe('gzip', () => {
  it('compresses JSON and round-trips through gunzip', async () => {
    const json = JSON.stringify({ items: Array.from({ length: 100 }, (_, i) => ({ id: i, note: 'delivered' })) });
    const packed = await gzip(json);
    expect(packed).not.toBeNull();
    expect(packed!.byteLength).toBeLessThan(json.length / 3);
    const back = await new Response(
      new Blob([packed!]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).text();
    expect(back).toBe(json);
  });
});
