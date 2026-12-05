import {
  createEmulator,
  createVirtualClock,
  type Emulator,
  type TraceSample,
  type Tunnelvision,
  type TvStats,
  type VirtualClock,
} from '@tunnelvision/sdk';
import { INITIAL, createSession, type Session } from '../state/store';
import { startLabClient } from '../state/tvClient';
import { createIoTracker, type IoTracker } from './ioTracker';
import { createLabFetch } from './fixtureFetch';
import { fetchServerEvents, resetLabDb, SIDES, type LabOrder, type Side } from './labApi';
import { buildSideMetrics, type RunMetrics, type SideMetrics } from './metrics';
import { makeProofPhoto } from './photo';
import { createLabRider } from './rider';
import { newProgress, runScenario, stepsFor, type Progress, type StepDef } from './scenario';

/** How far past the trace's end (and the last step) a run keeps going to let the outbox drain. */
const DRAIN_SEC = 120;
/** Playback granularity when paced to wall time. */
const FRAME_SEC = 0.1;
/** The UI repaints at most this often (real ms), whatever the playback speed. */
const FRAME_MIN_MS = 120;

export interface SideRuntime {
  side: Side;
  ses: Session;
  tv: Tunnelvision;
  emulator: Emulator;
  progress: Progress;
  orders: LabOrder[];
  token: string;
  stats?: TvStats;
  /** Last trace second at which the outbox was seen non-empty. */
  lastNonEmptyAt: number;
}

export interface LabConfig {
  traceId: string;
  trace: readonly TraceSample[];
  seed: number;
  /** Sensitivity knob, applied to BOTH sides: SDK offlineCooldownSec (default 10). */
  cooldownSec?: number;
}

export interface PlayOptions {
  /** Pace the virtual clock to wall time (speed x). Otherwise run as fast as real I/O allows. */
  paced: boolean;
  /** Called after each step of the driver, throttled by the caller. */
  onFrame?: () => void;
}

export interface LabRun {
  readonly cfg: LabConfig;
  readonly clock: VirtualClock;
  readonly sides: Record<Side, SideRuntime>;
  readonly steps: readonly StepDef[];
  /** Real I/O in flight; the clock holds still while this is above 0. */
  readonly io: IoTracker;
  /** True when caches, outboxes and database orders were verified clean before the start. */
  readonly cleanStart: boolean;
  play(opts: PlayOptions): Promise<RunMetrics>;
  pause(): void;
  resume(): void;
  setSpeed(multiplier: number): void;
  isPaused(): boolean;
  /** The scoreboard right now (partial until the run has finished). */
  live(side: Side): SideMetrics;
  /** Stop everything and wipe what this run left behind. */
  dispose(): Promise<void>;
}

const LAB_CACHE = /:lab-/;

async function deleteLabCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  for (const name of await caches.keys()) if (LAB_CACHE.test(name)) await caches.delete(name);
}

async function labCacheNames(): Promise<string[]> {
  if (typeof caches === 'undefined') return [];
  return (await caches.keys()).filter((n) => LAB_CACHE.test(n));
}

/**
 * Build both sides for one run, on ONE virtual clock, the same trace and the same seed, each with
 * its own copy of the app (store, SDK client, emulator, caches, outbox) and its own rider and
 * orders on the server. Nothing runs until `play`.
 */
let setupChain: Promise<unknown> = Promise.resolve();

/** Setups take turns: each one resets the shared database rows, so two at once would trample each other. */
export function createLabRun(cfg: LabConfig, io: IoTracker = createIoTracker()): Promise<LabRun> {
  const next = setupChain.then(() => buildLabRun(cfg, io));
  setupChain = next.catch(() => undefined);
  return next;
}

async function buildLabRun(cfg: LabConfig, io: IoTracker): Promise<LabRun> {
  const clock = createVirtualClock();
  const labFetch = createLabFetch(io);
  const duration = cfg.trace.length > 0 ? cfg.trace[cfg.trace.length - 1].t + 1 : 0;
  const steps = stepsFor(cfg.traceId, duration);

  await deleteLabCaches(); // anything an earlier run left behind
  const setup = await resetLabDb();
  const photo = await makeProofPhoto();

  const sides = {} as Record<Side, SideRuntime>;
  for (const side of SIDES) {
    const ses = createSession({ id: `lab-${side}`, persist: false, track: io.track, scriptedMap: true, sdkMode: side });
    ses.store.setState({
      ...INITIAL,
      mode: 'trace',
      traceId: cfg.traceId,
      traceLength: duration,
      token: setup[side].token,
      riderName: `Lab ${side}`,
    });
    const emulator = createEmulator([...cfg.trace], { seed: cfg.seed, clock, baseFetch: labFetch });
    const client = startLabClient(ses, { sdkMode: side, emulator, namespace: `lab-${side}`, trackIo: io.track, offlineCooldownSec: cfg.cooldownSec });
    await client.tv.reset();
    await client.tv.loadZones().catch(() => 0); // the built-in zone list stays if this fails
    sides[side] = { side, ses, tv: client.tv, emulator, progress: newProgress(), orders: setup[side].orders, token: setup[side].token, lastNonEmptyAt: -1 };
  }

  // Verify the start really is clean: no cached responses, nothing queued, counters at zero.
  let cleanStart = (await labCacheNames()).length === 0;
  for (const side of SIDES) {
    const s = await sides[side].tv.stats();
    cleanStart &&= s.writesPending === 0 && s.writesTotal === 0 && s.bytesNetwork === 0 && s.bytesPrefetched === 0;
  }

  let paused = false;
  let wake: (() => void) | undefined;
  let finalStats: Partial<Record<Side, TvStats>> = {};
  const firstStepAt = steps[0]?.at ?? 0;

  const refresh = (rt: SideRuntime): void => {
    const s = rt.emulator.currentSample();
    rt.ses.store.setState({
      traceT: clock.now(),
      position: { lat: s.lat, lng: s.lng, speedMps: s.speed, headingDeg: s.heading },
      traceLabel: s.label,
      simDownKbps: s.downKbps,
      tvState: rt.tv.getState(),
      prefetched: rt.tv.prefetchedIds(),
    });
  };

  async function poll(rt: SideRuntime): Promise<void> {
    const stats = await rt.tv.stats();
    rt.stats = stats;
    if (stats.writesPending > 0) rt.lastNonEmptyAt = clock.now();
    rt.ses.store.setState({ stats, pending: stats.writesPending });
  }

  const emptyStats = (mode: Side): TvStats => ({
    mode, state: 'NORMAL', actionsCompleted: 0, actionsFailed: 0, stallMs: 0, bytesNetwork: 0, bytesProbe: 0, bytesPrefetched: 0,
    bytesWasted: 0, writesTotal: 0, writesDelivered: 0, writesPending: 0, writesRejected: 0, writesLost: 0,
  });

  const run: LabRun = {
    cfg,
    clock,
    sides,
    steps,
    io,
    cleanStart,
    pause: () => void (paused = true),
    resume() {
      paused = false;
      wake?.();
    },
    setSpeed: (m) => clock.setSpeed(m),
    isPaused: () => paused,

    live(side) {
      const rt = sides[side];
      return buildSideMetrics(rt.progress, finalStats[side] ?? rt.stats ?? emptyStats(side), clock.now(), undefined, firstStepAt);
    },

    async play(opts) {
      const maxSim = Math.max(duration, steps.at(-1)?.at ?? 0) + DRAIN_SEC;
      let scenariosDone = false;
      let lastFrameMs = -Infinity;
      const frame = (force = false): void => {
        const nowMs = performance.now();
        if (!force && nowMs - lastFrameMs < FRAME_MIN_MS) return;
        lastFrameMs = nowMs;
        for (const side of SIDES) refresh(sides[side]);
        opts.onFrame?.();
      };

      const tasks = SIDES.map((side) => {
        const rt = sides[side];
        const rider = createLabRider(rt.ses, clock, rt.orders, photo);
        return runScenario(rider, steps, rt.progress, () => frame(true));
      });
      void Promise.all(tasks).then(() => void (scenariosDone = true));

      let online = cfg.trace[0] ? cfg.trace[0].downKbps > 0 : true;
      let lastWhole = -1;
      clock.start();

      for (;;) {
        await io.settle();
        const now = clock.now();

        // Poll the SDK counters once per trace second (it reads IndexedDB, so only between steps).
        if (Math.floor(now) !== lastWhole) {
          lastWhole = Math.floor(now);
          for (const side of SIDES) await poll(sides[side]);
          frame(true);
        }
        if (scenariosDone && SIDES.every((s) => (sides[s].stats?.writesPending ?? 0) === 0)) break;
        if (now >= maxSim) break;

        const boundary = Math.floor(now + 1e-9) + 1;
        let target = Math.min(clock.nextWake(), boundary, opts.paced ? now + FRAME_SEC : Infinity);
        if (!(target > now)) target = now;

        if (opts.paced) {
          while (paused) await new Promise<void>((r) => (wake = r));
          const ms = ((target - now) / clock.getSpeed()) * 1000;
          if (ms > 0) await new Promise<void>((r) => setTimeout(r, ms));
          if (paused) continue; // paused while waiting: decide again from the same instant
        }

        clock.advanceTo(target);

        // The browser's `online` event, for both sides alike: the link just came back.
        const sample = sides.reactive.emulator.currentSample();
        const isOnline = sample.downKbps > 0;
        if (isOnline && !online) for (const side of SIDES) void sides[side].tv.flush().catch(() => undefined);
        online = isOnline;
        if (opts.paced) frame();
      }

      clock.pause();
      await io.settle();
      for (const side of SIDES) await poll(sides[side]);

      // What did the server actually receive?
      const outcome = {} as Record<Side, { writes: number; syncedAt: number | null; stats: TvStats }>;
      for (const side of SIDES) {
        const rt = sides[side];
        const stats = rt.stats as TvStats;
        const events = await fetchServerEvents(side);
        const first = rt.orders[0]?.id;
        const have = new Set(events.filter((e) => e.orderId === first).map((e) => e.type));
        const writes = ['otp_verified', 'proof_uploaded', 'delivered'].filter((t) => have.has(t)).length;
        const writeSteps = rt.progress.steps.filter((s) => s.id === 'otp' || s.id === 'photo' || s.id === 'deliver');
        const lastWrite = Math.max(0, ...writeSteps.map((s) => s.endedAt));
        const syncedAt = writes === stats.writesTotal && stats.writesPending === 0
          ? Math.max(lastWrite, rt.lastNonEmptyAt >= 0 ? rt.lastNonEmptyAt + 1 : 0)
          : null;
        outcome[side] = { writes, syncedAt, stats };
        finalStats[side] = stats;
      }

      const end = clock.now();
      const metrics = (side: Side): SideMetrics =>
        buildSideMetrics(
          sides[side].progress,
          outcome[side].stats,
          end,
          { stats: outcome[side].stats, writesAtServer: outcome[side].writes, serverSyncedAtSec: outcome[side].syncedAt },
          firstStepAt
        );
      frame(true);
      return {
        seed: cfg.seed,
        reactive: metrics('reactive'),
        predictive: metrics('predictive'),
        steps: { reactive: sides.reactive.progress.steps, predictive: sides.predictive.progress.steps },
        cleanStart,
      };
    },

    async dispose() {
      paused = false;
      wake?.();
      for (const side of SIDES) {
        const rt = sides[side];
        rt.ses.client?.dispose();
        await rt.tv.reset().catch(() => undefined);
      }
      await deleteLabCaches();
      finalStats = {};
    },
  };
  return run;
}
