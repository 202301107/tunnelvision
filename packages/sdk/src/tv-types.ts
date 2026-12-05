import type { CachesLike } from './cache/index.js';
import type { TrackIo } from './io.js';
import type { Emulator } from './emulator/index.js';
import type { StateChange } from './policy/index.js';
import type { RetryOptions } from './net.js';
import type {
  Deadline,
  DeclaredItem,
  Forecast,
  Plan,
  PolicyState,
  Position,
  TimeSource,
  ZoneCell,
} from './types.js';

export type TvMode = 'predictive' | 'reactive';

export interface TunnelvisionOptions {
  /** Base URL of the API (used for probes, zones and relative request URLs). */
  apiBase: string;
  /**
   * `predictive` = forecast + budget + scheduler + prefetch + adaptations.
   * `reactive`   = the BASELINE: a well-built offline PWA with none of those (see tv.ts).
   */
  mode: TvMode;
  /** Lab/demo only: all traffic goes through this emulator, and its clock drives everything. */
  emulator?: Emulator;
  /** The real fetch (live mode, or underneath nothing when an emulator is given). */
  fetch?: typeof fetch;
  /** Override the timeline. Defaults to the emulator's clock, else wall time. */
  clock?: TimeSource;
  /** Initial zone map. See also `tv.loadZones()`. */
  zones?: readonly ZoneCell[];
  /** Position source for the spatial forecast. Defaults to the emulator's current trace sample. */
  getPosition?: () => Position | undefined;
  /** Suffix for cache and database names, to run several clients side by side. */
  namespace?: string;
  /** Cache Storage to use, or `null` to force an in-memory cache. Defaults to `globalThis.caches`. */
  caches?: CachesLike | null;
  /** Outbox database name and Dexie overrides (tests pass fake-indexeddb). */
  outbox?: { name?: string; dexie?: { indexedDB?: IDBFactory; IDBKeyRange?: typeof IDBKeyRange } };
  /** Retry policy for reads. Both modes use the same defaults, so neither gets an edge. */
  retry?: Partial<RetryOptions>;
  /** After a request fails every retry, serve from cache for this long before trying the network again. Default 10. */
  offlineCooldownSec?: number;
  probe?: { intervalMs?: number; probeBytes?: number; timeoutMs?: number };
  /**
   * Headers added to every request to the API origin (not to other origins, e.g. map tiles), called
   * per request so a refreshed token is picked up. Typically `{ Authorization: 'Bearer ...' }`.
   */
  defaultHeaders?: () => Record<string, string>;
  /**
   * Lab only: called with every real async operation the SDK starts on storage, compression or
   * images. Lets a virtual clock hold still until they finish. Network I/O is the emulator's job.
   */
  trackIo?: TrackIo;
  /** Start probing and background loops immediately. Default true. */
  autoStart?: boolean;
}

export interface TvFetchOptions {
  /** How much the app cares about this response, 1..100. */
  value?: number;
  deadline?: Deadline;
  /** Expected size, for emulation when the server sends no Content-Length. */
  bytesHint?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export type UploadBody = string | object | Blob | ArrayBuffer | Uint8Array;

export interface TvUploadOptions {
  value?: number;
  deadline?: Deadline;
  /** Reuse a key (e.g. one you already put in the body) instead of generating one. */
  idempotencyKey?: string;
  method?: string;
  headers?: Record<string, string>;
  contentType?: string;
}

export interface UploadResult {
  /** `sent`: the server answered. `queued`: safely stored in the outbox, will be sent later. */
  status: 'sent' | 'queued';
  idempotencyKey: string;
  response?: Response;
}

/** Counters for the Lab scoreboard. Read with `await tv.stats()` once the run is idle. */
export interface TvStats {
  mode: TvMode;
  state: PolicyState;
  /** tv.fetch / tv.upload calls that resolved (an upload that was queued counts as completed). */
  actionsCompleted: number;
  actionsFailed: number;
  /** Total ms the app waited inside tv.fetch / tv.upload for non-`whenever` requests. */
  stallMs: number;
  /** Response + upload bytes moved over the (emulated) network by the app and the prefetcher. */
  bytesNetwork: number;
  /** Probe traffic. Predictive-only overhead; reactive sends none. */
  bytesProbe: number;
  /** Bytes prefetched, and how many of them nobody ever read. */
  bytesPrefetched: number;
  bytesWasted: number;
  writesTotal: number;
  writesDelivered: number;
  writesPending: number;
  writesRejected: number;
  /** total - delivered - pending - rejected - in flight. Must be 0. */
  writesLost: number;
}

/** A round of prefetching finished: these items are now in the cache. */
export interface PackedEvent {
  ids: string[];
  bytes: number;
  zoneLabel: string | null;
}

export type TvEvents = {
  forecast: Forecast;
  plan: Plan;
  state: StateChange;
  packed: PackedEvent;
};

export interface Tunnelvision {
  mode: TvMode;
  fetch(url: string, opts?: TvFetchOptions): Promise<Response>;
  upload(url: string, body: UploadBody, opts?: TvUploadOptions): Promise<UploadResult>;
  /** Tell the scheduler what the app may need. Replaces items with the same id; `replace` drops all others. */
  declare(items: readonly DeclaredItem[], opts?: { replace?: boolean }): void;
  /** Ids of declared items that are in the prefetch cache right now. */
  prefetchedIds(): string[];
  on<K extends keyof TvEvents>(event: K, cb: (payload: TvEvents[K]) => void): () => void;
  /** Predictive: the policy state. Reactive: DARK while it is serving from cache after failures, else NORMAL. */
  getState(): PolicyState;
  getForecast(): Forecast | undefined;
  getPlan(): Plan | undefined;
  /** What the UI should shrink right now (JSON gzip, image quality, tile zoom). */
  getAdaptation(): { compressJson: boolean; imageQuality: number | null; tileZoomDelta: number; deferWhenever: boolean };
  setZones(zones: readonly ZoneCell[]): void;
  /** GET /api/zones through the unshaped fetch and use the result. Returns the cell count. */
  loadZones(): Promise<number>;
  stats(): Promise<TvStats>;
  /** Try to send everything waiting in the outbox now (Background Sync / `online` nudge). Safe to call any time. */
  flush(): Promise<void>;
  /** Wipe caches, outbox and counters (start of a Lab run). */
  reset(): Promise<void>;
  start(): void;
  /** Stop timers and probes and close the outbox database. */
  destroy(): void;
}
