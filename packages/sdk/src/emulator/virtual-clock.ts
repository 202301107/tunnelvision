import type { Clock } from './clock.js';

/** A clock that only moves when its driver says so: no real timers, so no timer jitter. */
export interface VirtualClock extends Clock {
  /** Timeline position (seconds) of the earliest pending sleep, or Infinity when nothing sleeps. */
  nextWake(): number;
  /**
   * Move the timeline to `sec` and resolve every sleep that has come due, earliest first. The driver
   * must not jump past `nextWake()` in one call and should let the microtask queue drain between
   * calls, so that work woken by one sleep can register its next sleep before time moves on.
   */
  advanceTo(sec: number): void;
}

interface Waiter {
  target: number;
  seq: number;
  resolve: () => void;
  cleanup: () => void;
}

const EPSILON = 1e-9;

/**
 * Deterministic timeline for benchmarks. Same sleeps in the same order give the same timeline,
 * whatever the machine, the tab or the real network is doing. `start`/`pause`/`setSpeed` only record
 * what the driver should do; they never schedule anything themselves.
 */
export function createVirtualClock(opts: { startAt?: number } = {}): VirtualClock {
  let position = opts.startAt ?? 0;
  let running = false;
  let speed = 1;
  let seq = 0;
  const waiters = new Set<Waiter>();
  const tickers = new Set<(nowSec: number) => void>();

  const emitTick = (): void => {
    for (const cb of [...tickers]) cb(position);
  };

  function nextWake(): number {
    let next = Infinity;
    for (const w of waiters) next = Math.min(next, w.target);
    return next;
  }

  function advanceTo(sec: number): void {
    if (sec > position) position = sec;
    const due = [...waiters].filter((w) => w.target <= position + EPSILON).sort((a, b) => a.target - b.target || a.seq - b.seq);
    for (const w of due) {
      waiters.delete(w);
      w.cleanup();
      w.resolve();
    }
    emitTick();
  }

  return {
    start: () => void (running = true),
    pause: () => void (running = false),
    seek(sec) {
      if (sec >= position) advanceTo(sec);
      else {
        position = Math.max(0, sec); // sleeps keep their absolute target
        emitTick();
      }
    },
    setSpeed(multiplier) {
      if (!Number.isFinite(multiplier) || multiplier <= 0) throw new RangeError('speed must be a finite number > 0');
      speed = multiplier;
    },
    getSpeed: () => speed,
    isRunning: () => running,
    now: () => position,
    onTick(cb) {
      tickers.add(cb);
      return () => void tickers.delete(cb);
    },
    nextWake,
    advanceTo,

    sleep(ms, signal) {
      if (signal?.aborted) return Promise.reject(signal.reason ?? abortError());
      if (!(ms > 0)) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
          waiters.delete(waiter);
          reject(signal?.reason ?? abortError());
        };
        const waiter: Waiter = {
          target: position + ms / 1000,
          seq: seq++,
          resolve,
          cleanup: () => signal?.removeEventListener('abort', onAbort),
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        waiters.add(waiter);
      });
    },
  };
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}
