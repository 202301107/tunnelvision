/**
 * Counts the real asynchronous work in flight (HTTP to the API, IndexedDB, Cache Storage, image
 * encoding). The Lab's virtual clock only moves when nothing is in flight, so real latency can
 * stretch a run's wall-clock time but can never change its result.
 */
export interface IoTracker {
  track<T>(op: Promise<T>): Promise<T>;
  busy(): number;
  /** Where each operation still in flight was started (for debugging a run that will not advance). */
  open(): string[];
  /** Resolves once no tracked work is in flight and the event loop has been quiet for a few turns. */
  settle(): Promise<void>;
}

/** Quiet turns required in a row. Each is a macrotask, so promise chains get to run in between. */
const QUIET_TURNS = 4;

/** One task turn. MessageChannel has no 4 ms clamp, unlike nested setTimeout. */
function createTurn(): () => Promise<void> {
  if (typeof MessageChannel === 'undefined') return () => new Promise((r) => setTimeout(r, 0));
  const channel = new MessageChannel();
  const waiting: Array<() => void> = [];
  channel.port1.onmessage = () => waiting.shift()?.();
  return () =>
    new Promise<void>((resolve) => {
      waiting.push(resolve);
      channel.port2.postMessage(0);
    });
}

export function createIoTracker(): IoTracker {
  let open = 0;
  const origins = new Map<number, string>();
  let nextId = 0;
  const turn = createTurn();
  return {
    track(op) {
      open++;
      const id = nextId++;
      origins.set(id, new Error('tracked').stack ?? '');
      const done = (): void => void (open--, origins.delete(id));
      op.then(done, done);
      return op;
    },
    busy: () => open,
    open: () => [...origins.values()],
    async settle() {
      let quiet = 0;
      while (quiet < QUIET_TURNS) {
        await turn();
        quiet = open === 0 ? quiet + 1 : 0;
      }
    },
  };
}
