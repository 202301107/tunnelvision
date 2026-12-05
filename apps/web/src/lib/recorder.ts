import ngeohash from 'ngeohash';
import type { TraceSample } from '@tunnelvision/sdk';
import { bearingDeg, distanceM } from './geo';

/** A GPS reading, as the recorder needs it. */
export interface Fix {
  lat: number;
  lng: number;
  /** m/s, or null when the device does not report it. */
  speed: number | null;
  /** degrees from north, or null when not moving / not reported. */
  heading: number | null;
}

export interface ProbeResult {
  ok: boolean;
  rttMs: number;
  kbps: number;
}

/** One second of recording. `probe` is undefined while the probe is still in flight. */
export interface Row {
  t: number;
  fix?: Fix;
  probe?: ProbeResult;
  label?: string;
}

export interface RecorderDeps {
  /** The latest GPS fix, or undefined when there is none (or it is stale). */
  getFix(): Fix | undefined;
  probe(): Promise<ProbeResult>;
  intervalMs?: number;
}

export interface Recorder {
  start(): void;
  /** Stop ticking and wait for the probes still in flight. */
  stop(): Promise<void>;
  /** The label applied to every sample from now on, or undefined for none. */
  setLabel(label: string | undefined): void;
  getLabel(): string | undefined;
  /** Replace the recording with rows restored from storage (only while stopped). */
  load(rows: readonly Row[]): void;
  clear(): void;
  rows(): readonly Row[];
  isRunning(): boolean;
  subscribe(cb: () => void): () => void;
}

const FAILED: ProbeResult = { ok: false, rttMs: 0, kbps: 0 };

/**
 * Samples once per interval: the current GPS fix, a network probe and the active label. Probes run
 * concurrently (a slow probe on a bad link must not delay the next second), each filling in its own
 * row when it finishes. Framework-free so it can be tested with fake timers.
 */
export function createRecorder(deps: RecorderDeps): Recorder {
  const intervalMs = deps.intervalMs ?? 1000;
  let rows: Row[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let label: string | undefined;
  let nextT = 0;
  const inFlight = new Set<Promise<void>>();
  const listeners = new Set<() => void>();

  const notify = (): void => {
    rows = rows.slice(); // new array identity for React
    for (const cb of [...listeners]) cb();
  };

  function tick(): void {
    const row: Row = { t: nextT++, fix: deps.getFix(), label };
    rows.push(row);
    const p = deps
      .probe()
      .catch(() => FAILED)
      .then((result) => {
        row.probe = result;
        inFlight.delete(p);
        notify();
      });
    inFlight.add(p);
    notify();
  }

  return {
    start() {
      if (timer) return;
      rows = [];
      nextT = 0;
      tick();
      timer = setInterval(tick, intervalMs);
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      await Promise.allSettled([...inFlight]);
    },
    setLabel(next) {
      label = next;
      notify();
    },
    getLabel: () => label,
    load(restored) {
      if (timer) return;
      rows = restored.map((r) => ({ ...r }));
      nextT = rows.length > 0 ? rows[rows.length - 1].t + 1 : 0;
      notify();
    },
    clear() {
      if (timer) return;
      rows = [];
      nextT = 0;
      label = undefined;
      notify();
    },
    rows: () => rows,
    isRunning: () => timer !== undefined,
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

// ---------------------------------------------------------------------------- export

/** Failed share of the last five probes: 0 on a clean link, 1 in an outage, fractions while it degrades. */
const LOSS_WINDOW = 5;

/**
 * Turn rows into the trace format the emulator replays (see traces/README.md).
 *
 *  - Leading rows without a GPS fix are dropped and `t` restarts at 0.
 *  - A gap in GPS repeats the last known position.
 *  - A failed probe is an outage second: 0 kbps, 0 ms, loss 1 (the same convention as the demo trace).
 *  - `upKbps` is an estimate (30% of down): the recorder has no upload probe.
 *  - `loss` is the failed share of the last five probes.
 *  - Speed/heading fall back to values derived from consecutive positions when the device has none.
 */
export function toTrace(rows: readonly Row[]): TraceSample[] {
  const settled = rows.filter((r) => r.probe);
  const firstFix = settled.findIndex((r) => r.fix);
  if (firstFix < 0) return [];
  const usable = settled.slice(firstFix);
  const t0 = usable[0].t;

  const out: TraceSample[] = [];
  let fix = usable[0].fix as Fix;
  let prev: { lat: number; lng: number } | undefined;
  let heading = 0;

  usable.forEach((row, i) => {
    if (row.fix) fix = row.fix;
    const probe = row.probe as ProbeResult;

    let speed = fix.speed;
    if (speed === null || !Number.isFinite(speed)) speed = prev ? distanceM(prev, fix) : 0;
    if (fix.heading !== null && Number.isFinite(fix.heading)) heading = fix.heading;
    else if (prev && distanceM(prev, fix) > 1) heading = bearingDeg(prev, fix);
    prev = { lat: fix.lat, lng: fix.lng };

    const recent = usable.slice(Math.max(0, i - LOSS_WINDOW + 1), i + 1);
    const loss = recent.filter((r) => !(r.probe as ProbeResult).ok).length / recent.length;

    out.push({
      t: row.t - t0,
      lat: Math.round(fix.lat * 1e6) / 1e6,
      lng: Math.round(fix.lng * 1e6) / 1e6,
      speed: Math.round(speed * 10) / 10,
      heading: Math.round(heading) % 360,
      downKbps: probe.ok ? Math.round(probe.kbps) : 0,
      upKbps: probe.ok ? Math.round(probe.kbps * 0.3) : 0,
      rttMs: probe.ok ? Math.round(probe.rttMs) : 0,
      loss: Math.round(loss * 100) / 100,
      ...(row.label ? { label: row.label } : {}),
    });
  });
  return out;
}

/** Same layout as the files in traces/: one sample per line. */
export function traceToJson(trace: readonly TraceSample[]): string {
  const line = (s: TraceSample): string =>
    '  { ' + Object.entries(s).map(([k, v]) => `"${k}": ${JSON.stringify(v)}`).join(', ') + ' }';
  return `[\n${trace.map(line).join(',\n')}\n]\n`;
}

// ---------------------------------------------------------------------------- anonymous reports

/** The only things that leave the device: a ~150 m grid cell, a speed, and whether it worked. */
export interface ZoneReport {
  geohash7: string;
  kbps: number;
  success: boolean;
}

export function toReports(rows: readonly Row[]): ZoneReport[] {
  const reports: ZoneReport[] = [];
  for (const r of rows) {
    if (!r.fix || !r.probe) continue;
    reports.push({
      geohash7: ngeohash.encode(r.fix.lat, r.fix.lng, 7),
      kbps: r.probe.ok ? Math.round(r.probe.kbps) : 0,
      success: r.probe.ok,
    });
  }
  return reports;
}
