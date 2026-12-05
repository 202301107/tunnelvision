import { describe, expect, it } from 'vitest';
import type { BudgetItem } from '../types.js';
import { finishTimeSec, schedule, UNIT_BYTES } from './index.js';

const KB = 1024;
const flat = (kbps: number, n = 30): number[] => Array.from({ length: n }, () => kbps);
/** 8000 kbps = 1 MB/s: time is never the binding constraint. */
const FAST = { kbpsSeries: flat(8000), etaDarkSec: 30 as number | null };

const item = (id: string, kb: number, value: number, over: Partial<BudgetItem> = {}): BudgetItem => ({
  id,
  kind: 'fetch',
  bytes: kb * KB,
  value,
  deadline: 'before-drop',
  ...over,
});
const ids = (xs: readonly BudgetItem[]): string[] => xs.map((i) => i.id);

describe('critical items', () => {
  it('are always picked when they fit, even against far more valuable items', () => {
    const items = [
      item('big-value', 90, 100),
      item('crit-low', 60, 1, { deadline: 'critical' }),
      item('other', 30, 90),
    ];
    const plan = schedule(items, FAST, 100 * KB);
    expect(ids(plan.chosen)).toContain('crit-low');
    expect(plan.chosen[0].id).toBe('crit-low'); // and they go first
    expect(plan.usedBytes).toBeLessThanOrEqual(100 * KB);
  });

  it('only the critical items that do not fit are left out, and smaller ones still get in', () => {
    const items = [
      item('c1', 50, 10, { deadline: 'critical', neededBySec: 1 }),
      item('c2', 80, 99, { deadline: 'critical', neededBySec: 2 }),
      item('c3', 20, 5, { deadline: 'critical', neededBySec: 3 }),
    ];
    const plan = schedule(items, FAST, 100 * KB);
    expect(ids(plan.chosen)).toEqual(['c1', 'c3']);
    expect(ids(plan.deferred)).toEqual(['c2']);
  });

  it('leave the rest of the budget to the knapsack', () => {
    const items = [item('c', 40, 1, { deadline: 'critical' }), item('a', 40, 50), item('b', 40, 60)];
    const plan = schedule(items, FAST, 85 * KB);
    expect(ids(plan.chosen)).toEqual(['c', 'b']);
  });
});

describe('knapsack', () => {
  it('prefers value density over raw size: two small items beat one big one', () => {
    const items = [item('big', 90, 40), item('s1', 40, 30), item('s2', 40, 30)];
    const plan = schedule(items, FAST, 100 * KB);
    expect(new Set(ids(plan.chosen))).toEqual(new Set(['s1', 's2']));
    expect(ids(plan.deferred)).toEqual(['big']);
  });

  it('is optimal where greedy-by-density is not', () => {
    // capacity 10 units (40 KB). Greedy density picks A (10 KB, v=20) then fits B?
    // Optimal is B + C (20 KB + 20 KB = v 50) over A + one 20 KB (v 40).
    const items = [item('A', 10, 20), item('B', 20, 25), item('C', 20, 25)];
    const plan = schedule(items, FAST, 40 * KB);
    expect(new Set(ids(plan.chosen))).toEqual(new Set(['B', 'C']));
  });

  it('never exceeds the byte budget', () => {
    const items = Array.from({ length: 25 }, (_, i) => item(`i${i}`, 7 + ((i * 13) % 40), 1 + ((i * 29) % 100)));
    for (const budget of [0, 30 * KB, 120 * KB, 500 * KB, 5000 * KB]) {
      const plan = schedule(items, FAST, budget);
      expect(plan.usedBytes).toBeLessThanOrEqual(budget);
      expect(plan.chosen.length + plan.deferred.length).toBe(items.length);
    }
  });

  it('rounds sizes up to 4 KB units (a 1-byte item still costs one unit)', () => {
    expect(UNIT_BYTES).toBe(4096);
    const items = [item('a', 0, 5, { bytes: 1 }), item('b', 0, 5, { bytes: 1 })];
    // budget = exactly one unit: only one 1-byte item fits.
    expect(schedule(items, FAST, UNIT_BYTES).chosen).toHaveLength(1);
    expect(schedule(items, FAST, 2 * UNIT_BYTES).chosen).toHaveLength(2);
  });
});

describe('time feasibility', () => {
  // 80 kbps = 10,000 B/s: a 1 MB budget would be a lie about what fits in 5 s.
  const slow = { kbpsSeries: flat(80), etaDarkSec: 5 as number | null };

  it('drops items that cannot finish before dark, lowest value-density first', () => {
    const items = [item('keep', 30, 80), item('drop', 30, 20)]; // 60 KB needs 6 s, only 5 s left
    const plan = schedule(items, slow, 1024 * KB);
    expect(ids(plan.chosen)).toEqual(['keep']);
    expect(ids(plan.deferred)).toEqual(['drop']);
    expect(plan.expectedFinishSec).toBeCloseTo((30 * KB) / 10_000, 5); // 80 kbps = 10,000 B/s
  });

  it('keeps everything that does fit (byte budget alone would not have caught this)', () => {
    const plan = schedule([item('a', 20, 10), item('b', 20, 10)], slow, 1024 * KB);
    expect(plan.chosen).toHaveLength(2); // 40 KB = 4 s < 5 s
    expect(plan.expectedFinishSec).toBeCloseTo((40 * KB) / 10_000, 5);
  });

  it('drops an item that cannot meet its own neededBySec', () => {
    const items = [
      item('late', 30, 90, { neededBySec: 2 }), // 30 KB needs 3 s
      item('ok', 10, 10, { neededBySec: 4 }),
    ];
    const plan = schedule(items, slow, 1024 * KB);
    expect(ids(plan.chosen)).toEqual(['ok']);
  });

  it('uses the per-second forecast, so a link that collapses mid-way is respected', () => {
    // 100,000 B/s for 2 s, then nothing: 200,000 B can ever arrive. a + b = 215,040 B is too much; a alone fits.
    const series = [800, 800, ...flat(0, 28)];
    const plan = schedule([item('a', 170, 50), item('b', 40, 50)], { kbpsSeries: series, etaDarkSec: 10 }, 1024 * KB);
    expect(ids(plan.chosen)).toEqual(['b']);
  });

  it('orders what remains earliest-deadline-first', () => {
    const items = [
      item('w', 5, 90, { deadline: 'whenever' }),
      item('b-late', 5, 10, { neededBySec: 20 }),
      item('b-soon', 5, 10, { neededBySec: 3 }),
      item('c', 5, 1, { deadline: 'critical' }),
    ];
    expect(ids(schedule(items, FAST, 1024 * KB).chosen)).toEqual(['c', 'b-soon', 'b-late', 'w']);
  });

  it('never drops critical items in the time pass, even when they run late', () => {
    const plan = schedule([item('c', 80, 1, { deadline: 'critical' })], slow, 1024 * KB);
    expect(ids(plan.chosen)).toEqual(['c']);
    expect(plan.expectedFinishSec).toBeCloseTo((80 * KB) / 10_000, 5); // ~8.2 s: after the 5 s ETA, still sent
  });

  it('treats etaDarkSec = null as "no drop predicted"', () => {
    const plan = schedule([item('a', 100, 10)], { kbpsSeries: flat(800), etaDarkSec: null }, 1024 * KB);
    expect(plan.chosen).toHaveLength(1);
  });
});

describe('edge cases', () => {
  it('gives an empty plan for a zero (or invalid) budget', () => {
    const items = [item('a', 1, 100), item('c', 1, 100, { deadline: 'critical' })];
    for (const b of [0, -5, NaN]) {
      const plan = schedule(items, FAST, b);
      expect(plan.chosen).toEqual([]);
      expect(plan.usedBytes).toBe(0);
      expect(plan.deferred).toHaveLength(2);
      expect(plan.budgetBytes).toBe(0);
      expect(plan.expectedFinishSec).toBe(0);
    }
  });

  it('handles no items, and does not mutate its input', () => {
    expect(schedule([], FAST, 1000 * KB).chosen).toEqual([]);
    const items = [item('b', 10, 1, { neededBySec: 9 }), item('a', 10, 2, { neededBySec: 1 })];
    const copy = [...items];
    schedule(items, FAST, 1000 * KB);
    expect(items).toEqual(copy);
  });

  it('is deterministic', () => {
    const items = Array.from({ length: 30 }, (_, i) => item(`i${i}`, 5 + (i % 9) * 3, 1 + ((i * 17) % 100)));
    expect(schedule(items, FAST, 200 * KB)).toEqual(schedule(items, FAST, 200 * KB));
  });

  it('finishTimeSec drains the forecast second by second', () => {
    expect(finishTimeSec(0, [100])).toBe(0);
    expect(finishTimeSec(125, [1])).toBe(1); // 1 kbps = 125 B/s
    expect(finishTimeSec(187.5, [1, 1])).toBeCloseTo(1.5, 5);
    expect(finishTimeSec(500, [1, 1])).toBe(Infinity);
  });
});

describe('performance', () => {
  it('schedules 40 items in under 5 ms', () => {
    const items = Array.from({ length: 40 }, (_, i) =>
      item(`i${i}`, 10 + ((i * 37) % 300), 1 + ((i * 53) % 100), {
        deadline: i % 7 === 0 ? 'critical' : i % 3 === 0 ? 'whenever' : 'before-drop',
        neededBySec: i % 2 ? 5 + i : undefined,
      })
    );
    const forecast = { kbpsSeries: flat(4000), etaDarkSec: 25 as number | null };
    for (let i = 0; i < 20; i++) schedule(items, forecast, 2000 * KB); // warm up the JIT

    const runs = Array.from({ length: 7 }, () => {
      const t0 = performance.now();
      schedule(items, forecast, 2000 * KB);
      return performance.now() - t0;
    }).sort((a, b) => a - b);
    expect(runs[Math.floor(runs.length / 2)]).toBeLessThan(5); // median of 7
  });
});
