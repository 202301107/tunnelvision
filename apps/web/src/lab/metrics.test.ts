import { describe, expect, it } from 'vitest';
import type { TvStats } from '@tunnelvision/sdk';
import { aggregate, buildSideMetrics, deltaFor, formatValue, METRICS, stat, toMarkdown, type BatchResult, type RunMetrics, type SideMetrics } from './metrics';
import type { Progress, StepResult } from './scenario';

const stats = (over: Partial<TvStats> = {}): TvStats => ({
  mode: 'predictive', state: 'NORMAL', actionsCompleted: 0, actionsFailed: 0, stallMs: 0, bytesNetwork: 1000, bytesProbe: 200,
  bytesPrefetched: 500, bytesWasted: 100, writesTotal: 3, writesDelivered: 3, writesPending: 0, writesRejected: 0, writesLost: 0, ...over,
});

const step = (id: StepResult['id'], over: Partial<StepResult> = {}): StepResult => ({
  id, label: id, scheduledAt: 0, startedAt: 0, endedAt: 1, attempts: 1, failedAttempts: 0, stallSec: 1, outcome: 'done', ...over,
});

describe('stat', () => {
  it('uses the sample standard deviation', () => {
    const s = stat([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(s.mean).toBe(5);
    expect(s.std).toBeCloseTo(2.138, 3);
    expect(stat([3]).std).toBe(0);
  });
});

describe('deltaFor', () => {
  const stall = METRICS.find((m) => m.key === 'stallMs')!;
  const done = METRICS.find((m) => m.key === 'actionsCompleted')!;
  const wasted = METRICS.find((m) => m.key === 'bytesWasted')!;

  it('writes an improvement as a percentage in words', () => {
    const d = deltaFor(stall, 10_000, 1_800);
    expect(d.words).toBe('\u221282% stall time');
    expect(d.verdict).toBe('better');
    expect(d.pct).toBeCloseTo(-82);
  });

  it('treats more completed actions as better', () => {
    expect(deltaFor(done, 5, 6)).toMatchObject({ words: '+1 actions completed', verdict: 'better' });
  });

  it('calls a cost a cost: wasted bytes from a 0 baseline are worse', () => {
    const d = deltaFor(wasted, 0, 2048);
    expect(d.verdict).toBe('worse');
    expect(d.words).toContain('baseline 0');
  });

  it('says so when nothing changed', () => {
    expect(deltaFor(stall, 0, 0)).toMatchObject({ verdict: 'same', words: 'no change in stall time' });
  });
});

describe('buildSideMetrics', () => {
  const progress = (steps: StepResult[], finished = true): Progress => ({ steps, finished });

  it('adds probes to bytes used and sums failed attempts and spinner time', () => {
    const p = progress([step('open'), step('map', { failedAttempts: 2, attempts: 3, stallSec: 14.5 })]);
    const m = buildSideMetrics(p, stats(), 20, undefined, 3);
    expect(m.bytesUsed).toBe(1200);
    expect(m.actionsFailed).toBe(2);
    expect(m.stallMs).toBe(15_500);
    expect(m.completionSec).toBe(1 - 3);
  });

  it('includes the spinner on screen right now in a live reading', () => {
    const p: Progress = { steps: [step('open', { stallSec: 0.5 })], finished: false, current: { id: 'map', label: 'map', startedAt: 8, attemptStartedAt: 8, attempt: 1 } };
    expect(buildSideMetrics(p, stats(), 11.5).stallMs).toBe(4000);
  });

  it('counts lost writes against the server, not the SDK own tally', () => {
    const p = progress([step('open')]);
    const lost = buildSideMetrics(p, stats({ writesTotal: 3, writesPending: 1 }), 50, { stats: stats({ writesTotal: 3, writesPending: 1 }), writesAtServer: 1, serverSyncedAtSec: null });
    expect(lost.writesLost).toBe(1);
    const ok = buildSideMetrics(p, stats(), 50, { stats: stats(), writesAtServer: 3, serverSyncedAtSec: 110 });
    expect(ok.writesLost).toBe(0);
    expect(ok.serverSyncedAtSec).toBe(110);
  });

  it('is incomplete when a step was given up on', () => {
    expect(buildSideMetrics(progress([step('open', { outcome: 'gave-up' })]), stats(), 9).complete).toBe(false);
  });
});

describe('export', () => {
  const side = (stall: number): SideMetrics => ({
    actionsCompleted: 6, stepsTotal: 6, actionsFailed: 1, stallMs: stall, completionSec: 60, complete: true, bytesUsed: 100_000,
    bytesProbe: 0, bytesWasted: 0, bytesPrefetched: 0, writesTotal: 3, serverSyncedAtSec: 110, writesLost: 0,
  });
  const run = (seed: number, r: number, p: number): RunMetrics => ({
    seed, reactive: side(r), predictive: side(p), cleanStart: true,
    steps: { reactive: [step('open', { stallSec: r / 1000 })], predictive: [step('open', { stallSec: p / 1000 })] },
  });
  const batch: BatchResult = {
    traceId: 'blr-basement-run', traceSeconds: 180, seeds: [1, 2], runs: [run(1, 10_000, 2_000), run(2, 12_000, 2_000)],
    setup: {}, finishedAt: '2026-01-01T00:00:00Z', wallSeconds: 1,
  };

  it('aggregates mean and std over runs', () => {
    const row = aggregate(batch.runs).find((r) => r.def.key === 'stallMs')!;
    expect(row.reactive.mean).toBe(11_000);
    expect(row.reactive.std).toBeCloseTo(1414.2, 1);
    expect(row.predictive.mean).toBe(2000);
  });

  it('writes a markdown table with a change in words and no stray pipes', () => {
    const md = toMarkdown(batch);
    expect(md).toContain('| Metric | Reactive (standard PWA) | Tunnelvision (predictive) | Change |');
    expect(md).toContain('\u221282% stall time');
    expect(md).toContain('11.0 s \u00b1 1.4 s');
    for (const line of md.split('\n').filter((l) => l.startsWith('| Total stall'))) expect(line.split(' | ')).toHaveLength(4);
  });

  it('formats units', () => {
    expect(formatValue(2048, 'bytes')).toBe('2.0 KB');
    expect(formatValue(1500, 'ms')).toBe('1.5 s');
    expect(formatValue(null, 'sec')).toBe('n/a');
  });
});
