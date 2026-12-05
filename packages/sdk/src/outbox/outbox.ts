import Dexie, { type Table } from 'dexie';

export interface OutboxEntry {
  /** The idempotency key (crypto.randomUUID by default). Primary key, and stable across retries. */
  id: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string | ArrayBuffer;
  /** Body size, so the scheduler can reserve budget for it. */
  bytes: number;
  /** Higher flushes first. */
  priority: number;
  createdAt: number;
  attempts: number;
  /** Earliest time (ms, on the outbox clock) this may be retried. */
  nextAttemptAt: number;
  /** `rejected` = the server said 4xx: kept (never silently lost) but not retried. */
  status: 'pending' | 'rejected';
  lastError?: string;
}

export interface EnqueueInput {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string | ArrayBuffer;
  priority?: number;
  idempotencyKey?: string;
}

export interface FlushResult {
  sent: number;
  failed: number;
  rejected: number;
  /** Entries not attempted because they are backing off (or because the link just failed). */
  skipped: number;
}

export interface OutboxOptions {
  /** IndexedDB database name. Use a different one per client in the Lab. */
  name?: string;
  /** Performs the request. Throw (network) or return a Response (HTTP outcome). */
  send: (entry: OutboxEntry) => Promise<Response>;
  /** Clock in ms. Defaults to Date.now; pass the emulator clock in the Lab. */
  now?: () => number;
  backoff?: { baseMs?: number; maxMs?: number };
  /** Forwarded to Dexie; tests pass fake-indexeddb here. */
  dexie?: { indexedDB?: IDBFactory; IDBKeyRange?: typeof IDBKeyRange };
  /**
   * Lab only: told about each database operation inside `flush`, which as a whole cannot be tracked
   * (it waits on the emulated network). See TunnelvisionOptions.trackIo.
   */
  trackIo?: <T>(op: Promise<T>) => Promise<T>;
}

export interface Outbox {
  enqueue(input: EnqueueInput): Promise<OutboxEntry>;
  /** Send pending entries, highest priority first. `force` ignores backoff (use on reconnect). */
  flush(opts?: { force?: boolean }): Promise<FlushResult>;
  list(): Promise<OutboxEntry[]>;
  pendingCount(): Promise<number>;
  pendingBytes(): Promise<number>;
  /** True if any pending entry is due for a retry right now. */
  hasDue(): Promise<boolean>;
  clear(): Promise<void>;
  close(): void;
}

/** 1s, 2s, 4s, 8s, 16s, then capped at 30s. `attempts` is the number of failures so far (>= 1). */
export function backoffMs(attempts: number, baseMs = 1000, maxMs = 30_000): number {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, attempts - 1));
}

class OutboxDb extends Dexie {
  entries!: Table<OutboxEntry, string>;
  constructor(name: string, options?: OutboxOptions['dexie']) {
    super(name, options);
    this.version(1).stores({ entries: 'id, priority, createdAt, nextAttemptAt, status' });
  }
}

const byPriority = (a: OutboxEntry, b: OutboxEntry): number =>
  b.priority - a.priority || a.createdAt - b.createdAt;

const isRetryableStatus = (status: number): boolean =>
  status >= 500 || status === 408 || status === 429;

/**
 * Durable write queue. Every write gets an idempotency key at enqueue time and keeps it
 * across retries, so a request that reached the server but whose response was lost is safe
 * to resend. Entries live in IndexedDB, so they survive reloads and crashes.
 */
export function createOutbox(opts: OutboxOptions): Outbox {
  const db = new OutboxDb(opts.name ?? 'tunnelvision-outbox', opts.dexie);
  const now = opts.now ?? Date.now;
  const base = opts.backoff?.baseMs ?? 1000;
  const max = opts.backoff?.maxMs ?? 30_000;
  const io = opts.trackIo ?? (<T>(op: Promise<T>): Promise<T> => op);
  let inFlight: Promise<FlushResult> | undefined;

  async function runFlush(force: boolean): Promise<FlushResult> {
    const result: FlushResult = { sent: 0, failed: 0, rejected: 0, skipped: 0 };
    const pending = (await io(db.entries.where('status').equals('pending').toArray())).sort(byPriority);

    for (let i = 0; i < pending.length; i++) {
      const entry = pending[i];
      if (!force && entry.nextAttemptAt > now()) {
        result.skipped++;
        continue;
      }

      let res: Response | undefined;
      let error: string | undefined;
      try {
        res = await opts.send(entry);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }

      if (res?.ok) {
        await io(db.entries.delete(entry.id));
        result.sent++;
        continue;
      }

      if (res && !isRetryableStatus(res.status)) {
        // The server understood and said no. Keep it for inspection; do not hammer it.
        await io(
          db.entries.update(entry.id, {
            status: 'rejected',
            attempts: entry.attempts + 1,
            lastError: `HTTP ${res.status}`,
          })
        );
        result.rejected++;
        continue;
      }

      // Network failure or retryable status: back off.
      const attempts = entry.attempts + 1;
      const retryAt = now() + backoffMs(attempts, base, max);
      await io(
        db.entries.update(entry.id, {
          attempts,
          nextAttemptAt: retryAt,
          lastError: error ?? `HTTP ${res?.status}`,
        })
      );
      result.failed++;

      if (res === undefined) {
        // The link itself failed. Everything behind this entry would fail too: hold them to the
        // same retry time (without charging them an attempt) so priority order is preserved.
        for (const rest of pending.slice(i + 1)) {
          await io(db.entries.update(rest.id, { nextAttemptAt: retryAt }));
          result.skipped++;
        }
        break;
      }
    }
    return result;
  }

  return {
    async enqueue(input) {
      const body = input.body;
      const entry: OutboxEntry = {
        id: input.idempotencyKey ?? crypto.randomUUID(),
        url: input.url,
        method: input.method ?? 'POST',
        headers: { ...input.headers },
        body,
        bytes: typeof body === 'string' ? new TextEncoder().encode(body).byteLength : (body?.byteLength ?? 0),
        priority: input.priority ?? 0,
        createdAt: now(),
        attempts: 0,
        nextAttemptAt: 0,
        status: 'pending',
      };
      // `put` (not `add`): re-enqueueing the same idempotency key overwrites, never duplicates.
      await db.entries.put(entry);
      return entry;
    },

    flush(flushOpts) {
      // One flush at a time; a concurrent caller shares the running one.
      inFlight ??= runFlush(flushOpts?.force ?? false).finally(() => {
        inFlight = undefined;
      });
      return inFlight;
    },

    async list() {
      return (await db.entries.toArray()).sort(byPriority);
    },

    pendingCount: () => db.entries.where('status').equals('pending').count(),

    async pendingBytes() {
      const pending = await db.entries.where('status').equals('pending').toArray();
      return pending.reduce((sum, e) => sum + e.bytes, 0);
    },

    async hasDue() {
      const t = now();
      return (await db.entries.where('status').equals('pending').toArray()).some(
        (e) => e.nextAttemptAt <= t
      );
    },

    clear: () => db.entries.clear(),
    close: () => db.close(),
  };
}
