import type { TvStats } from '@tunnelvision/sdk';
import { STEP_IDS, type Progress, type StepResult } from './scenario';

// ---------------------------------------------------------------------------- one side of one run

export interface SideMetrics {
  /** Steps finished successfully, out of `stepsTotal`. */
  actionsCompleted: number;
  stepsTotal: number;
  /** Attempts that ended in an error the rider saw (before a retry worked, or before giving up). */
  actionsFailed: number;
  /** Time the rider spent on a spinner, in ms. */
  stallMs: number;
  /** Seconds from the first step's scheduled time to the end of the last step. */
  completionSec: number;
  /** Did every step finish? When not, completionSec is the time the rider stopped trying. */
  complete: boolean;
  /** Everything that crossed the network: app and prefetch payloads, uploads and probes. */
  bytesUsed: number;
  bytesProbe: number;
  /** Prefetched but never read. */
  bytesWasted: number;
  bytesPrefetched: number;
  writesTotal: number;
  /** Trace second at which the server had every write (nearest second), or null if it never did. */
  serverSyncedAtSec: number | null;
  /** Writes made minus writes the server has minus writes still queued. Must be 0. */
  writesLost: number;
}

/** What the server and the SDK say at the end of a run. */
export interface Outcome {
  stats: TvStats;
  /** Distinct write types the server holds for this side's first order (otp, proof, delivered). */
  writesAtServer: number;
  serverSyncedAtSec: number | null;
}

/** Spinner seconds so far, including the attempt on screen right now. */
function stallSecSoFar(p: Progress, nowSec: number): number {
  const done = p.steps.reduce((sum, s) => sum + s.stallSec, 0);
  return done + (p.current ? nowSec - p.current.attemptStartedAt : 0);
}

/**
 * Metrics from a side's progress and the SDK counters. Used live (partial) and at the end (final):
 * the same function, so what the scoreboard shows is what Run 5x adds up.
 */
export function buildSideMetrics(p: Progress, stats: TvStats, nowSec: number, out?: Outcome, firstStepAt = 0): SideMetrics {
  const last = p.steps.at(-1);
  const complete = p.finished && p.steps.every((s) => s.outcome === 'done');
  const writesAtServer = out?.writesAtServer ?? 0;
  return {
    actionsCompleted: p.steps.filter((s) => s.outcome === 'done').length,
    stepsTotal: STEP_IDS.length,
    actionsFailed: p.steps.reduce((n, s) => n + s.failedAttempts, 0),
    stallMs: Math.round(stallSecSoFar(p, nowSec) * 1000),
    completionSec: p.finished && last ? last.endedAt - firstStepAt : Math.max(0, nowSec - firstStepAt),
    complete,
    bytesUsed: stats.bytesNetwork + stats.bytesProbe,
    bytesProbe: stats.bytesProbe,
    bytesWasted: stats.bytesWasted,
    bytesPrefetched: stats.bytesPrefetched,
    writesTotal: stats.writesTotal,
    serverSyncedAtSec: out?.serverSyncedAtSec ?? null,
    writesLost: out ? stats.writesTotal - writesAtServer - stats.writesPending - stats.writesRejected : stats.writesLost,
  };
}

export interface RunMetrics {
  seed: number;
  reactive: SideMetrics;
  predictive: SideMetrics;
  /** Per-step detail, for the breakdown. */
  steps: { reactive: StepResult[]; predictive: StepResult[] };
  /** True when caches, outbox and database orders were verified empty before the run started. */
  cleanStart: boolean;
}

// ---------------------------------------------------------------------------- the metric table

export type Unit = 'count' | 'ms' | 'sec' | 'bytes';

export interface MetricDef {
  key: keyof SideMetrics & string;
  label: string;
  /** Short noun phrase for sentences: "-82% stall time". */
  noun: string;
  unit: Unit;
  better: 'lower' | 'higher';
  /** What the number means, one line. */
  help: string;
}

export const METRICS: readonly MetricDef[] = [
  { key: 'actionsCompleted', label: 'Actions completed (of 6)', noun: 'actions completed', unit: 'count', better: 'higher', help: 'Scripted steps that finished.' },
  { key: 'actionsFailed', label: 'Failed attempts', noun: 'failed attempts', unit: 'count', better: 'lower', help: 'Attempts that ended in an error the rider saw.' },
  { key: 'stallMs', label: 'Total stall time', noun: 'stall time', unit: 'ms', better: 'lower', help: 'Time the rider watched a spinner.' },
  { key: 'completionSec', label: 'Task completion time', noun: 'completion time', unit: 'sec', better: 'lower', help: 'First step scheduled to last step finished.' },
  { key: 'bytesUsed', label: 'Bytes used', noun: 'bytes used', unit: 'bytes', better: 'lower', help: 'Everything moved over the network, probes included.' },
  { key: 'bytesWasted', label: 'Bytes wasted', noun: 'bytes wasted', unit: 'bytes', better: 'lower', help: 'Prefetched but never used.' },
  { key: 'writesLost', label: 'Writes lost', noun: 'writes lost', unit: 'count', better: 'lower', help: 'Writes the server never got and the outbox no longer holds. Must be 0.' },
];

/** Extra rows shown in exports and the scoreboard's detail. */
export const EXTRA_METRICS: readonly MetricDef[] = [
  { key: 'bytesProbe', label: 'of which probes', noun: 'probe bytes', unit: 'bytes', better: 'lower', help: 'The predictive side pays for its probes.' },
  { key: 'serverSyncedAtSec', label: 'Server has all writes at', noun: 'time to sync', unit: 'sec', better: 'lower', help: 'Trace second, to the nearest second.' },
];

// ---------------------------------------------------------------------------- formatting

export function formatValue(v: number | null, unit: Unit, digits = 1): string {
  if (v === null || !Number.isFinite(v)) return 'n/a';
  switch (unit) {
    case 'ms':
      return `${(v / 1000).toFixed(digits)} s`;
    case 'sec':
      return `${v.toFixed(digits)} s`;
    case 'bytes':
      return v >= 1024 * 1024 ? `${(v / 1024 / 1024).toFixed(2)} MB` : `${(v / 1024).toFixed(digits)} KB`;
    case 'count':
      return Number.isInteger(v) ? String(v) : v.toFixed(digits);
  }
}

// ---------------------------------------------------------------------------- the delta column

export interface Delta {
  /** "-82% stall time", "+1 action completed", "no change". Always words. */
  words: string;
  verdict: 'better' | 'worse' | 'same';
  /** Signed percent change (predictive vs reactive), or null when the baseline is 0. */
  pct: number | null;
}

const sign = (n: number): string => (n < 0 ? '\u2212' : '+');

/** Compare predictive with reactive for one metric. */
export function deltaFor(def: MetricDef, reactive: number | null, predictive: number | null): Delta {
  if (reactive === null || predictive === null) return { words: 'n/a', verdict: 'same', pct: null };
  const diff = predictive - reactive;
  if (Math.abs(diff) < 1e-9) return { words: `no change in ${def.noun}`, verdict: 'same', pct: reactive === 0 ? null : 0 };
  const improved = def.better === 'lower' ? diff < 0 : diff > 0;
  const verdict = improved ? 'better' : 'worse';
  if (reactive === 0) {
    return { words: `${sign(diff)}${formatValue(Math.abs(diff), def.unit)} ${def.noun} (baseline 0)`, verdict, pct: null };
  }
  const pct = (diff / Math.abs(reactive)) * 100;
  if (def.unit === 'count' && def.better === 'higher') {
    return { words: `${sign(diff)}${Math.abs(diff).toFixed(Number.isInteger(diff) ? 0 : 1)} ${def.noun}`, verdict, pct };
  }
  return { words: `${sign(pct)}${Math.abs(pct).toFixed(0)}% ${def.noun}`, verdict, pct };
}

// ---------------------------------------------------------------------------- mean and spread

export interface Stat {
  mean: number;
  /** Sample standard deviation (n - 1). 0 for a single run. */
  std: number;
  min: number;
  max: number;
  n: number;
}

export function stat(values: readonly number[]): Stat {
  const n = values.length;
  if (n === 0) return { mean: NaN, std: NaN, min: NaN, max: NaN, n: 0 };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0;
  return { mean, std: Math.sqrt(variance), min: Math.min(...values), max: Math.max(...values), n };
}

export interface BatchRow {
  def: MetricDef;
  reactive: Stat;
  predictive: Stat;
  delta: Delta;
}

/** Mean and std per metric over the runs, and the delta of the means. */
export function aggregate(runs: readonly RunMetrics[], defs: readonly MetricDef[] = METRICS): BatchRow[] {
  return defs.map((def) => {
    const pick = (side: 'reactive' | 'predictive'): number[] =>
      runs.map((r) => r[side][def.key]).filter((v): v is number => typeof v === 'number');
    const reactive = stat(pick('reactive'));
    const predictive = stat(pick('predictive'));
    return { def, reactive, predictive, delta: deltaFor(def, reactive.mean, predictive.mean) };
  });
}

// ---------------------------------------------------------------------------- export

export interface BatchResult {
  traceId: string;
  traceSeconds: number;
  seeds: number[];
  runs: RunMetrics[];
  /** Everything needed to reproduce the numbers. */
  setup: Record<string, string | number | boolean>;
  finishedAt: string;
  wallSeconds: number;
}

const pm = (s: Stat, unit: Unit): string => `${formatValue(s.mean, unit)} \u00b1 ${formatValue(s.std, unit)}`;
/** Markdown cells must not contain a bare pipe. */
const cell = (text: string): string => text.replace(/\|/g, '\\|');

export function toMarkdown(batch: BatchResult): string {
  const rows = aggregate(batch.runs);
  const extra = aggregate(batch.runs, EXTRA_METRICS);
  const n = batch.runs.length;
  const lines: string[] = [
    `### Reactive PWA vs Tunnelvision: ${batch.traceId}, ${n} runs (seeds ${batch.seeds.join(', ')})`,
    '',
    '| Metric | Reactive (standard PWA) | Tunnelvision (predictive) | Change |',
    '| --- | --- | --- | --- |',
    ...rows.map((r) => `| ${cell(r.def.label)} | ${pm(r.reactive, r.def.unit)} | ${pm(r.predictive, r.def.unit)} | ${cell(r.delta.words)} (${r.delta.verdict}) |`),
    ...extra.map((r) => `| ${cell(r.def.label)} | ${pm(r.reactive, r.def.unit)} | ${pm(r.predictive, r.def.unit)} | ${cell(r.delta.words)} (${r.delta.verdict}) |`),
    '',
    `Mean \u00b1 sample standard deviation (n\u22121) over ${n} runs. Times are trace seconds (virtual clock). Bytes are KB = 1024 B.`,
    `Same trace, same seed and same scripted rider on both sides; seeds change which requests the emulator drops.`,
  ];

  const incomplete = batch.runs.flatMap((r) =>
    (['reactive', 'predictive'] as const).filter((s) => !r[s].complete).map((s) => `seed ${r.seed} ${s}`)
  );
  if (incomplete.length > 0) lines.push('', `Runs where the rider gave up on a step: ${incomplete.join('; ')}.`);

  // Per-step stall, so a reader can see where the difference comes from.
  const stepIds = STEP_IDS;
  const meanStall = (side: 'reactive' | 'predictive', id: string): number =>
    stat(batch.runs.map((r) => r.steps[side].find((s) => s.id === id)?.stallSec ?? 0)).mean;
  lines.push('', '| Step | Scheduled at | Reactive stall | Tunnelvision stall |', '| --- | --- | --- | --- |');
  for (const id of stepIds) {
    const sample = batch.runs[0]?.steps.reactive.find((s) => s.id === id);
    lines.push(
      `| ${cell(sample?.label ?? id)} | ${sample ? `${sample.scheduledAt} s` : ''} | ${formatValue(meanStall('reactive', id), 'sec')} | ${formatValue(meanStall('predictive', id), 'sec')} |`
    );
  }
  return lines.join('\n') + '\n';
}

export function toJson(batch: BatchResult): string {
  return JSON.stringify(
    {
      ...batch,
      summary: aggregate(batch.runs, [...METRICS, ...EXTRA_METRICS]).map((r) => ({
        metric: r.def.key,
        label: r.def.label,
        reactive: r.reactive,
        predictive: r.predictive,
        change: r.delta,
      })),
    },
    null,
    2
  );
}
