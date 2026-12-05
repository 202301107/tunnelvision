import { FILE_TRACE_OPTIONS, loadTrace } from '../lib/traces';
import { createLabRun, type LabRun } from './engine';
import { createIoTracker } from './ioTracker';
import { SIDES } from './labApi';
import type { BatchResult, RunMetrics } from './metrics';
import { PHOTO_TARGET_BYTES } from './photo';
import { useLab } from './labStore';
import { TILE_FIXTURE_BYTES } from './fixtureFetch';
import { GIVE_UP_SEC, RETRY_GAP_SEC } from './scenario';

/** Seeds for Run 5x. */
export const BATCH_SEEDS = [1, 2, 3, 4, 5] as const;

/** `/lab?cooldown=30` changes the offline cooldown of both sides (a sensitivity check; default is the SDK's 10 s). */
const cooldownSec = ((): number | undefined => {
  const v = Number(new URLSearchParams(globalThis.location?.search).get('cooldown'));
  return Number.isFinite(v) && v > 0 ? v : undefined;
})();

const set = useLab.setState;
const get = useLab.getState;

function snapshot(run: LabRun): void {
  set({
    t: run.clock.now(),
    live: { reactive: run.live('reactive'), predictive: run.live('predictive') },
  });
}

let token = 0; // bumps whenever the visible run is replaced, so a stale run cannot touch the screen

async function discardRun(): Promise<void> {
  const run = get().run;
  set({ run: undefined });
  token++;
  await run?.dispose();
}

/** Build a clean visible run at t=0 for the selected trace and seed. */
export async function prepare(): Promise<void> {
  const mine = ++token;
  const old = get().run;
  set({ phase: 'loading', error: undefined, result: undefined, run: undefined, t: 0, live: undefined });
  await old?.dispose();
  try {
    const { traceId, seed } = get();
    const trace = get().trace ?? (await loadTrace(traceId));
    const run = await createLabRun({ traceId, trace, seed, cooldownSec });
    if (mine !== token) return void (await run.dispose());
    run.setSpeed(get().speed);
    set({ trace, run, phase: 'ready' });
    snapshot(run);
  } catch (err) {
    if (mine === token) set({ phase: 'error', error: err instanceof Error ? err.message : String(err) });
  }
}

export async function selectTrace(id: string): Promise<void> {
  set({ traceId: id, trace: undefined, batch: undefined });
  try {
    set({ trace: await loadTrace(id) });
  } catch (err) {
    set({ phase: 'error', error: err instanceof Error ? err.message : String(err) });
    return;
  }
  await prepare();
}

export function setSeed(seed: number): void {
  set({ seed });
}

export function setSpeed(speed: number): void {
  set({ speed });
  get().run?.setSpeed(speed);
}

export function play(): void {
  const { run, phase } = get();
  if (!run) return;
  if (phase === 'paused') {
    run.resume();
    set({ phase: 'running' });
    return;
  }
  if (phase !== 'ready') return;
  set({ phase: 'running' });
  void run
    .play({ paced: true, onFrame: () => get().run === run && get().phase !== 'finished' && snapshot(run) })
    .then((result) => {
      if (get().run !== run) return;
      set({ phase: 'finished', result, t: run.clock.now(), live: { reactive: result.reactive, predictive: result.predictive } });
    })
    .catch((err: unknown) => {
      if (get().run === run) set({ phase: 'error', error: err instanceof Error ? err.message : String(err) });
    });
}

export function pause(): void {
  const { run, phase } = get();
  if (!run || phase !== 'running') return;
  run.pause();
  set({ phase: 'paused' });
}

export const reset = prepare;

/** Run the scenario once per seed, as fast as the real server allows, on a virtual clock. */
export async function runBatch(seeds: readonly number[] = BATCH_SEEDS): Promise<void> {
  const { traceId } = get();
  const trace = get().trace ?? (await loadTrace(traceId));
  await discardRun();
  const startedAtMs = performance.now();
  const progress = (patch: Partial<NonNullable<ReturnType<typeof get>['batch']>>): void =>
    set((s) => ({ batch: { ...(s.batch as NonNullable<typeof s.batch>), ...patch, elapsedSec: (performance.now() - startedAtMs) / 1000 } }));
  set({
    phase: 'batch',
    result: undefined,
    live: undefined,
    batch: { total: seeds.length, done: 0, seed: seeds[0], runs: [], startedAtMs, elapsedSec: 0, status: 'running' },
  });
  const timer = setInterval(() => progress({}), 500);

  const runs: RunMetrics[] = [];
  try {
    for (const seed of seeds) {
      progress({ seed });
      const run = await createLabRun({ traceId, trace, seed, cooldownSec }, createIoTracker());
      try {
        runs.push(await run.play({ paced: false }));
      } finally {
        await run.dispose();
      }
      progress({ done: runs.length, runs: [...runs] });
    }
    const duration = trace.length > 0 ? trace[trace.length - 1].t + 1 : 0;
    const result: BatchResult = {
      traceId,
      traceSeconds: duration,
      seeds: [...seeds],
      runs,
      setup: {
        clock: 'virtual (deterministic): trace time advances only when no real I/O is in flight',
        scenario: 'open order, view map, enter OTP, upload proof photo, mark delivered, next order and its map',
        retryGapSec: RETRY_GAP_SEC,
        giveUpAfterSec: GIVE_UP_SEC,
        photoBytes: PHOTO_TARGET_BYTES,
        mapTileBytes: TILE_FIXTURE_BYTES,
        sides: SIDES.join(', '),
        offlineCooldownSec: cooldownSec ?? 10,
        allCleanStarts: runs.every((r) => r.cleanStart),
      },
      finishedAt: new Date().toISOString(),
      wallSeconds: Math.round((performance.now() - startedAtMs) / 100) / 10,
    };
    progress({ status: 'done', result, done: runs.length });
  } catch (err) {
    progress({ status: 'error', error: err instanceof Error ? err.message : String(err), runs: [...runs] });
  } finally {
    clearInterval(timer);
  }
  await prepare();
}

/** Pick the starting trace: the basement run when present, else the first file. */
export async function initLab(): Promise<void> {
  if (get().traceId) {
    if (!get().run) await prepare(); // came back to the page (a superseded prepare discards itself)
    return;
  }
  const first = FILE_TRACE_OPTIONS.find((o) => o.id === 'blr-basement-run') ?? FILE_TRACE_OPTIONS[0];
  if (!first) {
    set({ phase: 'error', error: 'There are no traces in traces/.' });
    return;
  }
  await selectTrace(first.id);
}

export async function disposeLab(): Promise<void> {
  await discardRun();
}

export { snapshot as refreshLive };
