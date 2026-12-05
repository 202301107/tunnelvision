import { LOADED_CACHE, PREFETCH_CACHE, createCacheStore } from './cache/index.js';
import { createEmitter } from './emitter.js';
import { createForecaster } from './forecaster/index.js';
import { createMonitor } from './monitor/index.js';
import { fetchBuffered, toResponse, type RetryOptions, type ShapedFetch } from './net.js';
import { trackMethods } from './io.js';
import { createOutbox, type OutboxEntry } from './outbox/index.js';
import { createPolicy, downscaleImage, gzip, prefetchItems, type Link } from './policy/index.js';
import type { TvEvents, Tunnelvision, TunnelvisionOptions, TvStats, UploadBody, UploadResult } from './tv-types.js';
import { createWallClock } from './time.js';
import type { BudgetItem, Deadline, DeclaredItem, Forecast, MonitorSample, PolicyState, Position, ZoneCell } from './types.js';

export type * from './tv-types.js';

const DEFAULT_RETRY: RetryOptions = { retries: 2, timeoutMs: 4000, baseDelayMs: 500 };
const DEADLINE_RANK: Record<Deadline, number> = { critical: 2, 'before-drop': 1, whenever: 0 };
const NETWORK_DOWN = (): TypeError => new TypeError('NetworkError: offline and not cached');

/**
 * Create a Tunnelvision client.
 *
 * ## `predictive`
 * Probes the link, forecasts a drop, budgets the bytes left, and in PREPARE schedules and
 * prefetches the declared items into Cache Storage ("tv-prefetch"), flushes the outbox early,
 * gzips JSON, and defers `whenever` work. In DARK all reads come from cache and all writes go
 * to the outbox.
 *
 * ## `reactive` (the baseline)
 * A normal, well-built offline-capable PWA, deliberately NOT a strawman:
 *  - on-demand fetch with a per-attempt timeout and retries with backoff;
 *  - a cache of whatever has already been loaded, used when the network fails;
 *  - a circuit breaker: after a request exhausts its retries it serves from cache for a while, and
 *    gives a cache miss one attempt instead of making every call wait out the retry ladder again;
 *  - the same durable outbox (idempotent writes, priority flush, backoff).
 * It has NO probes, NO forecast, NO budget, NO prefetch. Any difference in the Lab is therefore
 * attributable to prediction, not to having an outbox or a cache.
 */
export function createTunnelvision(opts: TunnelvisionOptions): Tunnelvision {
  const predictive = opts.mode === 'predictive';
  const emulator = opts.emulator;
  const clock = opts.clock ?? emulator?.clock ?? createWallClock();
  const rawFetch: typeof fetch = emulator?.fetch ?? opts.fetch ?? ((i, init) => globalThis.fetch(i, init));
  const shaped: ShapedFetch = (url, init) => rawFetch(url, init as RequestInit);
  const retry: RetryOptions = { ...DEFAULT_RETRY, ...opts.retry };
  const cooldownSec = opts.offlineCooldownSec ?? 10;
  const ns = opts.namespace ? `:${opts.namespace}` : '';
  const net = { fetch: shaped, clock };

  const io = opts.trackIo ?? (<T>(p: Promise<T>): Promise<T> => p);
  const prefetchStore = trackMethods(createCacheStore(`${PREFETCH_CACHE}${ns}`, opts.caches), opts.trackIo);
  const loadedStore = trackMethods(createCacheStore(`${LOADED_CACHE}-${opts.mode}${ns}`, opts.caches), opts.trackIo);
  const events = createEmitter<TvEvents>();
  const lifecycle = new AbortController();

  // ------------------------------------------------------------------ counters
  const c = {
    completed: 0, failed: 0, stallMs: 0, bytesNetwork: 0, bytesProbe: 0,
    writesTotal: 0, writesDelivered: 0, writesInFlight: 0,
  };
  const prefetched = new Map<string, { bytes: number; used: boolean }>();
  const prefetchedItemIds = new Set<string>();
  let lastFailureAt: number | undefined;

  const declared = new Map<string, DeclaredItem>();
  let zones: readonly ZoneCell[] = opts.zones ?? [];
  let latestForecast: Forecast | undefined;
  let link: Link = 'up';
  /** Probes older than this are the outage itself; the forecast must not read them as a new failure. */
  let evidenceFrom = 0;

  // ------------------------------------------------------------------ helpers
  function resolveUrl(url: string): string {
    try {
      return new URL(url, opts.apiBase || globalThis.location?.href).href;
    } catch {
      return url;
    }
  }

  const circuitOpen = (): boolean => lastFailureAt !== undefined && clock.now() - lastFailureAt < cooldownSec;
  const noteFailure = (): void => void (lastFailureAt = clock.now());
  const noteSuccess = (): void => void (lastFailureAt = undefined);

  const apiOrigin = ((): string | undefined => {
    try {
      return new URL(opts.apiBase || globalThis.location?.href).origin;
    } catch {
      return undefined;
    }
  })();
  /** Auth-style headers go to the API only, never to third parties (map tiles, CDNs). */
  const apiHeaders = (abs: string): Record<string, string> =>
    opts.defaultHeaders && apiOrigin && abs.startsWith(`${apiOrigin}/`) ? opts.defaultHeaders() : {};

  // ------------------------------------------------------------------ outbox
  const outbox = trackMethods(createOutbox({
    name: opts.outbox?.name ?? `tunnelvision-outbox-${opts.mode}${ns}`,
    dexie: opts.outbox?.dexie,
    trackIo: opts.trackIo,
    now: () => clock.now() * 1000,
    send: async (entry: OutboxEntry) => {
      const f = await fetchBuffered(net, entry.url, {
        method: entry.method,
        headers: entry.headers,
        body: entry.body,
      }, { ...retry, retries: 0 });
      c.bytesNetwork += entry.bytes;
      noteSuccess();
      if (f.status >= 200 && f.status < 300) c.writesDelivered++; // 4xx is counted as rejected by the outbox
      return toResponse(f);
    },
  }), opts.trackIo, ['flush']);

  // ------------------------------------------------------------------ predictive machinery
  const forecaster = createForecaster({ zones });
  const monitor = predictive
    ? createMonitor({
        fetch: rawFetch,
        apiBase: opts.apiBase,
        clock,
        intervalMs: opts.probe?.intervalMs ?? 2000,
        probeBytes: opts.probe?.probeBytes ?? 16384,
        timeoutMs: opts.probe?.timeoutMs ?? 3000,
      })
    : undefined;
  const probeBytes = opts.probe?.probeBytes ?? 16384;

  const policy = predictive
    ? createPolicy({
        getDeclared: () => [...declared.values()],
        getOutboxItems: async () =>
          (await outbox.list())
            .filter((e) => e.status === 'pending')
            .map<BudgetItem>((e) => ({ id: e.id, kind: 'upload', bytes: e.bytes, value: 100, deadline: 'critical' })),
        isCached: (item) => prefetchStore.has(resolveUrl(item.url)),
        flushOutbox: (force) => outbox.flush({ force }),
        prefetch: async (items, signal) => {
          let roundBytes = 0;
          const result = await prefetchItems(items, {
            fetch: (url, init) =>
              shaped(url, { ...init, headers: { ...apiHeaders(url), ...(init.headers as Record<string, string> | undefined) } }),
            store: prefetchStore,
            resolveUrl,
            signal,
            onStored: (item, bytes, url) => {
              prefetched.set(url, { bytes, used: false });
              prefetchedItemIds.add(item.id);
              c.bytesNetwork += bytes;
              roundBytes += bytes;
            },
          });
          if (result.fetched.length > 0) {
            events.emit('packed', { ids: result.fetched, bytes: roundBytes, zoneLabel: latestForecast?.zoneLabel ?? null });
          }
        },
      })
    : undefined;

  policy?.on('state', (change) => events.emit('state', change));
  policy?.on('plan', (plan) => events.emit('plan', plan));

  function currentPosition(): Position | undefined {
    if (opts.getPosition) return opts.getPosition();
    if (!emulator) return undefined;
    const s = emulator.currentSample();
    return { lat: s.lat, lng: s.lng, speedMps: s.speed, headingDeg: s.heading };
  }

  /** Down after two failed probes in a row; up again on the first success. */
  function linkFrom(samples: readonly MonitorSample[]): Link {
    const last = samples[samples.length - 1];
    if (!last) return link;
    if (last.ok) return 'up';
    const prev = samples[samples.length - 2];
    return prev && !prev.ok ? 'down' : link;
  }

  function tick(): void {
    if (!policy || !monitor) return;
    const all = monitor.samples();
    const wasDown = link === 'down';
    link = linkFrom(all);
    if (wasDown && link === 'up') {
      // Back from the dark: forget the outage, or its failed probes would look like a fresh drop.
      evidenceFrom = all[all.length - 1]?.t ?? clock.now();
      forecaster.reset();
    }
    const samples = all.filter((s) => s.t >= evidenceFrom);
    latestForecast = forecaster.update({ nowSec: clock.now(), samples, position: currentPosition() });
    events.emit('forecast', latestForecast);
    policy.update(latestForecast, link);
  }

  const getState = (): PolicyState => (policy ? policy.getState() : circuitOpen() ? 'DARK' : 'NORMAL');

  function waitForState(want: PolicyState, signal?: AbortSignal): Promise<void> {
    if (getState() === want) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const off = events.on('state', (ch) => {
        if (ch.to === want) {
          off();
          resolve();
        }
      });
      signal?.addEventListener('abort', () => (off(), reject(signal.reason)), { once: true });
    });
  }

  // ------------------------------------------------------------------ reads
  async function serveFromCache(abs: string): Promise<Response | undefined> {
    const pre = policy ? await prefetchStore.get(abs) : undefined;
    if (pre) {
      const meta = prefetched.get(abs);
      if (meta) meta.used = true;
      return pre;
    }
    return loadedStore.get(abs);
  }

  async function read(url: string, o: { deadline?: Deadline; bytesHint?: number; signal?: AbortSignal; headers?: Record<string, string> }): Promise<Response> {
    const abs = resolveUrl(url);

    // A prefetched copy is always the best answer: it is already here.
    if (policy) {
      const pre = await prefetchStore.get(abs);
      if (pre) {
        const meta = prefetched.get(abs);
        if (meta) meta.used = true;
        return pre;
      }
      // Defer background work while a drop is near; it resumes when the link is healthy again.
      if (o.deadline === 'whenever' && getState() === 'PREPARE') await waitForState('NORMAL', o.signal);
      if (getState() === 'DARK') {
        const cached = await loadedStore.get(abs);
        if (cached) return cached;
        throw NETWORK_DOWN();
      }
    }

    // Recently failed every retry: do not make this caller wait out the ladder again. A cached copy
    // is served at once; without one the network still gets a single attempt (it may be back), but
    // no retries and no backoff.
    const failedRecently = circuitOpen();
    if (failedRecently) {
      const cached = await serveFromCache(abs);
      if (cached) return cached;
    }

    try {
      const f = await fetchBuffered(
        net,
        abs,
        { signal: o.signal, bytesHint: o.bytesHint, headers: { ...apiHeaders(abs), ...o.headers } },
        failedRecently ? { ...retry, retries: 0 } : retry
      );
      noteSuccess();
      c.bytesNetwork += f.body.byteLength;
      if (f.status >= 200 && f.status < 300) await loadedStore.put(abs, toResponse(f));
      return toResponse(f);
    } catch (err) {
      if (o.signal?.aborted) throw err;
      noteFailure();
      const cached = await serveFromCache(abs);
      if (cached) return cached;
      throw err;
    }
  }

  // ------------------------------------------------------------------ writes
  async function prepareBody(body: UploadBody, contentType?: string): Promise<{ data: string | ArrayBuffer; headers: Record<string, string> }> {
    const adapt = policy?.getAdaptation();
    const headers: Record<string, string> = {};

    if (typeof body === 'string' || (typeof body === 'object' && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && !ArrayBuffer.isView(body))) {
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      const type = contentType ?? (typeof body === 'string' ? 'text/plain' : 'application/json');
      headers['Content-Type'] = type;
      if (adapt?.compressJson && type.includes('json')) {
        const packed = await io(gzip(text));
        if (packed) {
          headers['Content-Encoding'] = 'gzip';
          return { data: packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength) as ArrayBuffer, headers };
        }
      }
      return { data: text, headers };
    }

    if (body instanceof Blob) {
      const blob = adapt?.imageQuality ? await io(downscaleImage(body, adapt.imageQuality)) : body;
      headers['Content-Type'] = contentType ?? (blob.type || 'application/octet-stream');
      return { data: await io(blob.arrayBuffer()), headers };
    }

    headers['Content-Type'] = contentType ?? 'application/octet-stream';
    const view = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array((body as ArrayBufferView).buffer, (body as ArrayBufferView).byteOffset, (body as ArrayBufferView).byteLength);
    return { data: view.slice().buffer as ArrayBuffer, headers };
  }

  async function write(url: string, body: UploadBody, o: NonNullable<Parameters<Tunnelvision['upload']>[2]> = {}): Promise<UploadResult> {
    const abs = resolveUrl(url);
    const key = o.idempotencyKey ?? crypto.randomUUID();
    const method = o.method ?? 'POST';
    const prepared = await prepareBody(body, o.contentType);
    const headers = { ...apiHeaders(abs), ...prepared.headers, ...o.headers, 'Idempotency-Key': key };
    const priority = DEADLINE_RANK[o.deadline ?? 'before-drop'] * 100 + (o.value ?? 50);

    const state = getState();
    const mustQueue = (policy && (state === 'DARK' || state === 'RECOVER')) || circuitOpen();

    if (!mustQueue) {
      try {
        const f = await fetchBuffered(net, abs, { method, headers, body: prepared.data }, { ...retry, retries: 0 });
        noteSuccess();
        c.bytesNetwork += typeof prepared.data === 'string' ? prepared.data.length : prepared.data.byteLength;
        if (f.status < 500) return { status: 'sent', idempotencyKey: key, response: toResponse(f) };
      } catch {
        noteFailure();
      }
    }

    // Stored durably BEFORE we return, so a reload or a dead link cannot lose it.
    await outbox.enqueue({ url: abs, method, headers, body: prepared.data, priority, idempotencyKey: key });
    return { status: 'queued', idempotencyKey: key };
  }

  /** Count an action and, for foreground work, the time the app spent waiting on it. */
  async function tracked<T>(foreground: boolean, run: () => Promise<T>): Promise<T> {
    const t0 = clock.now();
    try {
      const out = await run();
      c.completed++;
      return out;
    } catch (err) {
      c.failed++;
      throw err;
    } finally {
      if (foreground) c.stallMs += (clock.now() - t0) * 1000;
    }
  }

  // ------------------------------------------------------------------ background loop
  async function backgroundLoop(): Promise<void> {
    const { signal } = lifecycle;
    while (!signal.aborted) {
      try {
        await clock.sleep(1000, signal);
      } catch {
        return;
      }
      tick();
      // Retry due writes. Predictive leaves DARK/RECOVER to the policy (it force-flushes on reconnect).
      const idle = !policy || policy.getState() === 'NORMAL' || policy.getState() === 'PREPARE';
      if (idle && (await outbox.hasDue().catch(() => false))) await outbox.flush().catch(() => undefined);
    }
  }

  let started = false;
  function start(): void {
    if (started) return;
    started = true;
    if (monitor) {
      monitor.onSample((s) => {
        if (s.ok) c.bytesProbe += probeBytes;
        tick();
      });
      monitor.start();
    }
    void backgroundLoop();
  }

  // ------------------------------------------------------------------ public API
  const api: Tunnelvision = {
    mode: opts.mode,

    fetch: (url, o = {}) => tracked(o.deadline !== 'whenever', () => read(url, o)),

    upload: async (url, body, o = {}) => {
      c.writesTotal++;
      c.writesInFlight++;
      try {
        const res = await tracked(o.deadline !== 'whenever', () => write(url, body, o));
        if (res.status === 'sent') c.writesDelivered++;
        return res;
      } finally {
        c.writesInFlight--;
      }
    },

    declare(items, declareOpts) {
      if (declareOpts?.replace) declared.clear();
      for (const item of items) declared.set(item.id, item);
      policy?.replan();
    },

    prefetchedIds: () => [...prefetchedItemIds],
    on: (event, cb) => events.on(event, cb),
    getState,
    getForecast: () => latestForecast,
    getPlan: () => policy?.getPlan(),
    getAdaptation: () => policy?.getAdaptation() ?? { compressJson: false, imageQuality: null, tileZoomDelta: 0, deferWhenever: false },

    setZones(next) {
      zones = next;
      forecaster.setZones(next);
    },

    async loadZones() {
      const plain = opts.fetch ?? ((i: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(i, init));
      const res = await plain(`${opts.apiBase.replace(/\/+$/, '')}/api/zones`);
      const json = (await res.json()) as { cells?: { geohash: string; label: string | null; outage_rate: number; avg_kbps: number }[] };
      const cells = (json.cells ?? []).map<ZoneCell>((z) => ({
        geohash: z.geohash,
        label: z.label ?? z.geohash,
        outageRate: z.outage_rate,
        avgKbps: z.avg_kbps,
      }));
      api.setZones(cells);
      return cells.length;
    },

    async stats(): Promise<TvStats> {
      const all = await outbox.list();
      const pending = all.filter((e) => e.status === 'pending').length;
      const rejected = all.length - pending;
      let prefetchedBytes = 0;
      let wasted = 0;
      for (const m of prefetched.values()) {
        prefetchedBytes += m.bytes;
        if (!m.used) wasted += m.bytes;
      }
      return {
        mode: opts.mode,
        state: getState(),
        actionsCompleted: c.completed,
        actionsFailed: c.failed,
        stallMs: Math.round(c.stallMs),
        bytesNetwork: c.bytesNetwork,
        bytesProbe: c.bytesProbe,
        bytesPrefetched: prefetchedBytes,
        bytesWasted: wasted,
        writesTotal: c.writesTotal,
        writesDelivered: c.writesDelivered,
        writesPending: pending,
        writesRejected: rejected,
        writesLost: c.writesTotal - c.writesDelivered - pending - rejected - c.writesInFlight,
      };
    },

    async flush() {
      await outbox.flush({ force: true });
    },

    async reset() {
      await Promise.all([prefetchStore.clear(), loadedStore.clear(), outbox.clear()]);
      prefetched.clear();
      prefetchedItemIds.clear();
      declared.clear();
      forecaster.reset();
      lastFailureAt = undefined;
      latestForecast = undefined;
      link = 'up';
      evidenceFrom = 0;
      Object.assign(c, { completed: 0, failed: 0, stallMs: 0, bytesNetwork: 0, bytesProbe: 0, writesTotal: 0, writesDelivered: 0, writesInFlight: 0 });
    },

    start,
    destroy() {
      lifecycle.abort();
      monitor?.stop();
      policy?.destroy();
      outbox.close();
    },
  };

  if (opts.autoStart !== false) start();
  return api;
}
