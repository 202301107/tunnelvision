import type { MonitorSample, TimeSource } from '../types.js';

export interface MonitorOptions {
  /** The fetch path to probe through (the emulator's fetch in Lab mode, real fetch live). */
  fetch: typeof fetch;
  apiBase: string;
  /** Time between probe starts. Default 2000. */
  intervalMs?: number;
  /** Bytes requested from /api/probe. Default 16384. */
  probeBytes?: number;
  /** A probe still running after this long is aborted and recorded as failed. Default 4000. */
  timeoutMs?: number;
  /** Ring-buffer length in seconds. Default 60. */
  windowSec?: number;
  /**
   * Timeline to measure on. Pass the emulator's clock in Lab mode so RTT/kbps are
   * in trace time even at 4x speed. Defaults to wall-clock time.
   */
  clock?: TimeSource;
}

export interface ConnectionHint {
  effectiveType?: string;
  downlinkMbps?: number;
  rttMs?: number;
  saveData?: boolean;
}

export interface Monitor {
  start(): void;
  stop(): void;
  /** Run one probe now, record it, and return it. */
  probeOnce(): Promise<MonitorSample>;
  onSample(cb: (sample: MonitorSample) => void): () => void;
  /** Samples from the last `windowSec` seconds, oldest first. */
  samples(): MonitorSample[];
  latest(): MonitorSample | undefined;
  /** navigator.connection, when the browser has it. Progressive enhancement only. */
  connectionHint(): ConnectionHint | null;
}

interface NavigatorConnection {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}

function createWallClock(): TimeSource {
  const origin = Date.now();
  return {
    now: () => (Date.now() - origin) / 1000,
    sleep(ms, signal) {
      return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        const onAbort = (): void => {
          clearTimeout(id);
          reject(signal?.reason);
        };
        const id = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    },
  };
}

/**
 * Active probe loop. Each probe GETs /api/probe?bytes=N and records:
 *   rttMs = time until response headers (time-to-first-byte)
 *   kbps  = bodyBytes * 8 / (time to read the body after the headers)
 *   ok    = response ok, body non-empty, finished before the timeout
 */
export function createMonitor(opts: MonitorOptions): Monitor {
  const intervalMs = opts.intervalMs ?? 2000;
  const probeBytes = opts.probeBytes ?? 16384;
  const timeoutMs = opts.timeoutMs ?? 4000;
  const windowSec = opts.windowSec ?? 60;
  const clock = opts.clock ?? createWallClock();
  const url = `${opts.apiBase.replace(/\/+$/, '')}/api/probe?bytes=${probeBytes}`;

  const buffer: MonitorSample[] = [];
  const listeners = new Set<(s: MonitorSample) => void>();
  let stopCtrl: AbortController | undefined;

  const nowMs = (): number => clock.now() * 1000;

  async function measure(signal: AbortSignal): Promise<MonitorSample> {
    const t0 = nowMs();
    try {
      const res = await opts.fetch(url, { signal, cache: 'no-store' });
      const tHeaders = nowMs();
      const body = await res.arrayBuffer();
      const tEnd = nowMs();
      const ok = res.ok && body.byteLength > 0;
      const streamMs = Math.max(tEnd - tHeaders, 1);
      return {
        t: t0 / 1000,
        rttMs: tHeaders - t0,
        kbps: ok ? (body.byteLength * 8) / streamMs : 0,
        ok,
      };
    } catch {
      return { t: t0 / 1000, rttMs: nowMs() - t0, kbps: 0, ok: false };
    }
  }

  function record(sample: MonitorSample): void {
    // Keep ordered by start time (probes can overlap and finish out of order).
    let i = buffer.length;
    while (i > 0 && buffer[i - 1].t > sample.t) i--;
    buffer.splice(i, 0, sample);

    const cutoff = buffer[buffer.length - 1].t - windowSec;
    while (buffer.length > 0 && buffer[0].t < cutoff) buffer.shift();

    for (const cb of [...listeners]) {
      try {
        cb(sample);
      } catch (err) {
        console.error('tunnelvision monitor listener threw', err);
      }
    }
  }

  async function runProbe(stopSignal?: AbortSignal): Promise<MonitorSample> {
    const ctrl = new AbortController();
    const onStop = (): void => ctrl.abort();
    stopSignal?.addEventListener('abort', onStop, { once: true });
    // Timeout runs on the same timeline as everything else.
    clock.sleep(timeoutMs, ctrl.signal).then(
      () => ctrl.abort(),
      () => undefined
    );

    let sample: MonitorSample;
    try {
      sample = await measure(ctrl.signal);
    } finally {
      ctrl.abort(); // cancels the pending timeout sleep
      stopSignal?.removeEventListener('abort', onStop);
    }
    if (!stopSignal?.aborted) record(sample);
    return sample;
  }

  return {
    start() {
      if (stopCtrl) return;
      const ctrl = new AbortController();
      stopCtrl = ctrl;
      void (async () => {
        while (!ctrl.signal.aborted) {
          void runProbe(ctrl.signal);
          try {
            await clock.sleep(intervalMs, ctrl.signal);
          } catch {
            return;
          }
        }
      })();
    },

    stop() {
      stopCtrl?.abort();
      stopCtrl = undefined;
    },

    probeOnce: () => runProbe(),

    onSample(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },

    samples: () => [...buffer],
    latest: () => buffer[buffer.length - 1],

    connectionHint() {
      const nav = (globalThis as { navigator?: { connection?: NavigatorConnection } }).navigator;
      const c = nav?.connection;
      if (!c) return null;
      return {
        effectiveType: c.effectiveType,
        downlinkMbps: c.downlink,
        rttMs: c.rtt,
        saveData: c.saveData,
      };
    },
  };
}
