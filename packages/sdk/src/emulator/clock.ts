import type { TimeSource } from '../types.js';

type Timer = ReturnType<typeof setTimeout>;

export interface Clock extends TimeSource {
  /** Start (or resume) advancing. A paused clock never completes `sleep`s. */
  start(): void;
  pause(): void;
  /** Jump the timeline position (seconds). In-flight sleeps are unaffected. */
  seek(sec: number): void;
  /** Playback multiplier, e.g. 4 = four trace-seconds per real second. Must be > 0. */
  setSpeed(multiplier: number): void;
  getSpeed(): number;
  isRunning(): boolean;
  /** Called every `tickMs` real ms while running, and on seek/pause. Returns unsubscribe. */
  onTick(cb: (nowSec: number) => void): () => void;
}

export interface ClockOptions {
  /** Real-time source in ms. Defaults to Date.now. */
  nowMs?: () => number;
  /** Real-time interval between tick callbacks. Default 100. */
  tickMs?: number;
  /** Initial speed multiplier. Default 1. */
  speed?: number;
  /** Initial timeline position in seconds. Default 0. */
  startAt?: number;
}

interface Waiter {
  /** Absolute target on the monotonic `elapsed` axis (seconds). */
  target: number;
  resolve: () => void;
  cleanup: () => void;
}

const EPSILON = 1e-6;

/**
 * Timeline clock shared by every emulator instance in the Lab.
 *
 * Two axes are tracked: `position` (where we are in the trace; seekable) and
 * `elapsed` (monotonic virtual time that only moves while running). Sleeps are
 * scheduled on `elapsed`, so seeking never shortens or lengthens a request that
 * is already in flight, while pause/speed changes do affect it.
 */
export function createClock(opts: ClockOptions = {}): Clock {
  const nowMs = opts.nowMs ?? Date.now;
  const tickMs = opts.tickMs ?? 100;
  let speed = opts.speed ?? 1;
  let position = opts.startAt ?? 0;
  let elapsed = 0;
  let running = false;
  let anchor = 0;
  let timer: Timer | undefined;
  let ticker: ReturnType<typeof setInterval> | undefined;
  const waiters = new Set<Waiter>();
  const tickers = new Set<(nowSec: number) => void>();

  /** Fold real time since the last anchor into position/elapsed. */
  function advance(): void {
    if (!running) return;
    const real = nowMs();
    const dt = ((real - anchor) / 1000) * speed;
    anchor = real;
    position += dt;
    elapsed += dt;
  }

  function emitTick(): void {
    const t = clock.now();
    for (const cb of [...tickers]) cb(t);
  }

  function fire(): void {
    timer = undefined;
    advance();
    for (const w of [...waiters]) {
      if (w.target <= elapsed + EPSILON) {
        waiters.delete(w);
        w.cleanup();
        w.resolve();
      }
    }
    reschedule();
  }

  function reschedule(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!running || waiters.size === 0) return;
    advance();
    let next = Infinity;
    for (const w of waiters) next = Math.min(next, w.target);
    const realMs = Math.max(0, ((next - elapsed) * 1000) / speed);
    timer = setTimeout(fire, realMs);
  }

  const clock: Clock = {
    start() {
      if (running) return;
      running = true;
      anchor = nowMs();
      ticker = setInterval(emitTick, tickMs);
      reschedule();
    },

    pause() {
      if (!running) return;
      advance();
      running = false;
      if (ticker !== undefined) clearInterval(ticker);
      ticker = undefined;
      reschedule();
      emitTick();
    },

    seek(sec) {
      advance();
      position = Math.max(0, sec);
      emitTick();
    },

    setSpeed(multiplier) {
      if (!Number.isFinite(multiplier) || multiplier <= 0) {
        throw new RangeError('speed must be a finite number > 0');
      }
      advance();
      speed = multiplier;
      reschedule();
    },

    getSpeed: () => speed,
    isRunning: () => running,

    now() {
      advance();
      return position;
    },

    onTick(cb) {
      tickers.add(cb);
      return () => {
        tickers.delete(cb);
      };
    },

    sleep(ms, signal) {
      if (signal?.aborted) return Promise.reject(signal.reason ?? abortError());
      if (!(ms > 0)) return Promise.resolve();

      return new Promise<void>((resolve, reject) => {
        advance();
        const onAbort = (): void => {
          waiters.delete(waiter);
          reject(signal?.reason ?? abortError());
          reschedule();
        };
        const waiter: Waiter = {
          target: elapsed + ms / 1000,
          resolve,
          cleanup: () => signal?.removeEventListener('abort', onAbort),
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        waiters.add(waiter);
        reschedule();
      });
    },
  };

  return clock;
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}
