import ngeohash from 'ngeohash';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClock, createEmulator } from './emulator/index.js';
import { destinationPoint } from './forecaster/geo.js';
import { createTunnelvision } from './tv.js';
import type { StateChange } from './policy/index.js';
import type { PackedEvent, Tunnelvision, TvStats } from './tv-types.js';
import type { TraceSample, ZoneCell } from './types.js';

/**
 * End to end: one trace, one shared clock, two clients.
 *
 *   t=0..28   rider walks east at 5 m/s towards a mapped dead zone, link is fine (4 Mbps)
 *   t=28..60  inside the zone: full outage
 *   t=60+     link is back
 */
const CELL = ngeohash.encode(12.9348, 77.6262, 7);
const [minLat, minLon, maxLat] = ngeohash.decode_bbox(CELL);
const EDGE = { lat: (minLat + maxLat) / 2, lng: minLon };
const ZONE: ZoneCell = { geohash: CELL, label: 'Basement P2', outageRate: 0.9, avgKbps: 18 };

const trace: TraceSample[] = Array.from({ length: 100 }, (_, t) => {
  const along = 5 * t - 140; // metres past the zone's west edge (negative = before it)
  const p = destinationPoint(EDGE.lat, EDGE.lng, along < 0 ? 270 : 90, Math.abs(along));
  const dark = t >= 28 && t < 60;
  return {
    t, lat: p.lat, lng: p.lng, speed: 5, heading: 90,
    downKbps: dark ? 0 : 4000, upKbps: dark ? 0 : 2000, rttMs: 50, loss: 0,
  };
});

const KB = 1024;
const MENU = '/api/orders/ord_001?kb=30';
const MAP = '/api/map?kb=60';
const LOADED = '/api/profile?kb=5';

/** A fake server. Records what each client actually put on the wire. */
function makeServer() {
  const wire: { method: string; path: string; headers: Record<string, string> }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    wire.push({
      method: init?.method ?? 'GET',
      path: u.pathname + u.search,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    });
    if ((init?.method ?? 'GET') === 'POST') return new Response('{"ok":true}', { status: 200 });
    const n = u.pathname === '/api/probe' ? Number(u.searchParams.get('bytes')) : Number(u.searchParams.get('kb') ?? 1) * KB;
    return new Response(new Uint8Array(n), { headers: { 'content-length': String(n) } });
  };
  return { wire, fetchImpl: fetchImpl as typeof fetch };
}

const idb = { indexedDB, IDBKeyRange };
const sleepReal = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('predictive vs reactive over the same trace', () => {
  const clock = createClock({ speed: 4 });
  const sp = makeServer();
  const sr = makeServer();
  let pred: Tunnelvision;
  let reac: Tunnelvision;
  const stateLog: StateChange[] = [];
  const packed: PackedEvent[] = [];
  let wireAtDark = Infinity;
  const out: {
    predMenu?: Response; reacMenu?: unknown; reacLoaded?: Response;
    predWrite?: string; reacWrite?: string; predStats?: TvStats; reacStats?: TvStats;
    predPrefetchedBeforeDark?: number; reacStallAtDark?: number;
  } = {};

  beforeAll(async () => {
    const emuP = createEmulator(trace, { seed: 1, clock, baseFetch: sp.fetchImpl });
    const emuR = createEmulator(trace, { seed: 1, clock, baseFetch: sr.fetchImpl });
    pred = createTunnelvision({ apiBase: 'http://api.test', mode: 'predictive', emulator: emuP, zones: [ZONE], caches: null, namespace: 'p', outbox: { name: 'e2e-p', dexie: idb } });
    reac = createTunnelvision({ apiBase: 'http://api.test', mode: 'reactive', emulator: emuR, zones: [ZONE], caches: null, namespace: 'r', outbox: { name: 'e2e-r', dexie: idb } });
    pred.on('packed', (p) => packed.push(p));
    pred.on('state', (c) => {
      stateLog.push(c);
      if (c.to === 'DARK') wireAtDark = Math.min(wireAtDark, sp.wire.length);
    });

    const item = (id: string, url: string, kb: number, value: number, deadline: 'critical' | 'before-drop' | 'whenever' = 'before-drop') =>
      ({ id, kind: 'fetch' as const, url, bytes: kb * KB, value, deadline });
    pred.declare([item('menu', MENU, 30, 90, 'critical'), item('map', MAP, 60, 60), item('promo', '/api/promo?kb=40', 40, 5, 'whenever')]);

    clock.start();

    // Before the zone: both clients load a profile on demand (what a normal PWA does).
    await reac.fetch(LOADED);
    await pred.fetch(LOADED);

    // Wait until the predictive client has warned and finished prefetching (all before t=28).
    await vi.waitFor(async () => expect((await pred.stats()).bytesPrefetched).toBeGreaterThanOrEqual(90 * KB), { timeout: 8000, interval: 20 });
    out.predPrefetchedBeforeDark = clock.now();

    // Then the link actually dies, and the predictive client notices.
    await vi.waitFor(() => expect(pred.getState()).toBe('DARK'), { timeout: 10_000, interval: 20 });
    const reacBefore = (await reac.stats()).stallMs;

    // In the dark: the user opens the menu (never loaded by the baseline) and the profile.
    out.predMenu = await pred.fetch(MENU, { deadline: 'critical' });
    out.reacMenu = await reac.fetch(MENU, { deadline: 'critical' }).catch((e: unknown) => e);
    out.reacLoaded = await reac.fetch(LOADED);
    out.reacStallAtDark = (await reac.stats()).stallMs - reacBefore;

    // And the rider submits a delivery (JSON write) with no signal.
    out.predWrite = (await pred.upload('/api/sync', { items: [{ idempotencyKey: 'k', orderId: 'ord_001', type: 'delivered' }] }, { deadline: 'critical', value: 100 })).status;
    out.reacWrite = (await reac.upload('/api/sync', { items: [{ idempotencyKey: 'k', orderId: 'ord_001', type: 'delivered' }] }, { deadline: 'critical', value: 100 })).status;

    // Ride out the zone; both outboxes must drain once the link returns.
    await vi.waitFor(async () => {
      const [a, b] = await Promise.all([pred.stats(), reac.stats()]);
      expect(a.writesPending + b.writesPending).toBe(0);
      expect(pred.getState()).toBe('NORMAL');
    }, { timeout: 20_000, interval: 50 });
    out.predStats = await pred.stats();
    out.reacStats = await reac.stats();
  }, 60_000);

  afterAll(() => {
    clock.pause();
    pred.destroy();
    reac.destroy();
  });

  it('the predictive client warns before the link dies, and recovers afterwards', () => {
    const path = stateLog.map((c) => `${c.from}>${c.to}`);
    expect(path).toEqual(['NORMAL>PREPARE', 'PREPARE>DARK', 'DARK>RECOVER', 'RECOVER>NORMAL']);
    const prepare = stateLog[0].forecast;
    expect(prepare.etaDarkSec).not.toBeNull();
    expect(prepare.reasons[0]).toMatch(/Weak zone 'Basement P2'/);
    expect(prepare.zoneLabel).toBe('Basement P2');
  });

  it('announces what it packed, with the zone it is packing for', () => {
    expect(packed.length).toBeGreaterThan(0);
    const first = packed[0];
    expect(first.zoneLabel).toBe('Basement P2');
    expect(first.ids).toEqual(expect.arrayContaining(['menu']));
    expect(first.bytes).toBeGreaterThanOrEqual(30 * KB);
    expect(pred.prefetchedIds()).toEqual(expect.arrayContaining(['menu', 'map']));
  });

  it('finished prefetching before dark (t < 28 trace-seconds)', () => {
    expect(out.predPrefetchedBeforeDark!).toBeLessThan(28);
  });

  it('the predictive client serves the never-opened menu from its prefetch cache in the dark', async () => {
    expect(out.predMenu!.ok).toBe(true);
    expect((await out.predMenu!.arrayBuffer()).byteLength).toBe(30 * KB);
  });

  it('the reactive baseline cannot: it never loaded the menu, so the request fails', () => {
    expect(out.reacMenu).toBeInstanceOf(TypeError);
  });

  it('but the baseline is fair: what it had already loaded is served from its cache', async () => {
    expect(out.reacLoaded!.ok).toBe(true);
    expect((await out.reacLoaded!.arrayBuffer()).byteLength).toBe(5 * KB);
  });

  it('defers `whenever` work: the promo is not fetched while at risk, only after recovery', () => {
    const promoAt = sp.wire.findIndex((w) => w.method === 'GET' && w.path.startsWith('/api/promo'));
    expect(promoAt).toBeGreaterThanOrEqual(0); // resumed on RECOVER, not dropped
    expect(promoAt).toBeGreaterThanOrEqual(wireAtDark); // and never before the dark
  });

  it('every write survived in both clients: queued in the dark, delivered after, none lost', () => {
    expect(out.predWrite).toBe('queued');
    expect(out.reacWrite).toBe('queued');
    for (const s of [out.predStats!, out.reacStats!]) {
      expect(s.writesTotal).toBe(1);
      expect(s.writesDelivered).toBe(1);
      expect(s.writesPending).toBe(0);
      expect(s.writesLost).toBe(0);
    }
  });

  it('writes carry an idempotency key, and the predictive one was gzipped on the way into the outbox', () => {
    const p = sp.wire.find((w) => w.method === 'POST')!;
    const r = sr.wire.find((w) => w.method === 'POST')!;
    expect(p.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(p.headers['content-encoding']).toBe('gzip');
    expect(r.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.headers['content-encoding']).toBeUndefined();
  });

  it('the baseline sends no probes; the predictive client does (that is its measurement overhead)', () => {
    expect(sr.wire.some((w) => w.path.startsWith('/api/probe'))).toBe(false);
    expect(sp.wire.some((w) => w.path.startsWith('/api/probe'))).toBe(true);
    expect(out.reacStats!.bytesProbe).toBe(0);
    expect(out.predStats!.bytesProbe).toBeGreaterThan(0);
  });

  it('the user waits far less in the predictive client', () => {
    expect(out.reacStallAtDark!).toBeGreaterThan(1000); // retry ladder on a dead link
    expect(out.predStats!.stallMs).toBeLessThan(out.reacStats!.stallMs);
  });

  it('accounts for prefetched bytes that were never used', () => {
    const s = out.predStats!;
    expect(s.bytesPrefetched).toBeGreaterThanOrEqual(90 * KB);
    expect(s.bytesWasted).toBeGreaterThan(0); // the map was prefetched but nobody opened it
    expect(s.bytesWasted).toBeLessThan(s.bytesPrefetched); // the menu was used
  });
});

describe('reactive mode in isolation', () => {
  it('retries a flaky read, then caches it and falls back to the cache when the network dies', async () => {
    const clock = createClock({ speed: 50 });
    const calls: number[] = [];
    let healthy = true;
    const baseFetch = (async () => {
      calls.push(1);
      if (!healthy) throw new TypeError('NetworkError');
      if (calls.length === 1) return new Response('boom', { status: 503 });
      return new Response('hello', { headers: { 'content-length': '5' } });
    }) as typeof fetch;
    const emu = createEmulator([trace[0]], { clock, baseFetch });
    const tv = createTunnelvision({ apiBase: 'http://api.test', mode: 'reactive', emulator: emu, caches: null, namespace: 'iso', outbox: { name: 'iso-r', dexie: idb } });
    clock.start();

    expect(await (await tv.fetch('/x')).text()).toBe('hello'); // 503 then success (one retry)
    expect(calls).toHaveLength(2);

    healthy = false;
    expect(await (await tv.fetch('/x')).text()).toBe('hello'); // network dead: served from cache
    expect(tv.getState()).toBe('DARK');
    await sleepReal(10);

    tv.destroy();
    clock.pause();
  }, 15_000);
});
