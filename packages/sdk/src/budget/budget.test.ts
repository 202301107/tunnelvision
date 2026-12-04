import { describe, expect, it } from 'vitest';
import { budget, SAFETY } from './index.js';

const flat = (kbps: number, n = 30): number[] => Array.from({ length: n }, () => kbps);

describe('budget', () => {
  it('uses safety 0.7 as specified', () => {
    expect(SAFETY).toBe(0.7);
  });

  it('is Σ kbps*1000/8 over t < etaDarkSec, times 0.7, times confidence', () => {
    // 800 kbps = 100_000 B/s; 10 s = 1_000_000 B; * 0.7 = 700_000
    expect(budget({ kbpsSeries: flat(800), etaDarkSec: 10, confidence: 1 })).toBe(700_000);
    // confidence scales linearly
    expect(budget({ kbpsSeries: flat(800), etaDarkSec: 10, confidence: 0.5 })).toBe(350_000);
    expect(budget({ kbpsSeries: flat(800), etaDarkSec: 10, confidence: 0.9 })).toBe(630_000);
  });

  it('sums a varying per-second series and stops at the ETA', () => {
    const series = [1000, 1000, 400, 0, 0, 5000, ...flat(5000, 24)];
    // seconds 0..3 only: (1000 + 1000 + 400 + 0) kbps = 2400 * 125 = 300_000 B; * 0.7 = 210_000
    expect(budget({ kbpsSeries: series, etaDarkSec: 4, confidence: 1 })).toBe(210_000);
  });

  it('counts the partial second of a fractional ETA', () => {
    // eta 10.2 -> t = 0..10 -> 11 terms
    expect(budget({ kbpsSeries: flat(80), etaDarkSec: 10.2, confidence: 1 })).toBe(
      Math.round(11 * 80 * 125 * 0.7)
    );
  });

  it('uses the whole 30 s horizon when no drop is predicted', () => {
    expect(budget({ kbpsSeries: flat(100), etaDarkSec: null, confidence: 1 })).toBe(262_500);
  });

  it('is 0 when already dark, when confidence is 0, or when there is no throughput', () => {
    expect(budget({ kbpsSeries: flat(800), etaDarkSec: 0, confidence: 1 })).toBe(0);
    expect(budget({ kbpsSeries: flat(800), etaDarkSec: 10, confidence: 0 })).toBe(0);
    expect(budget({ kbpsSeries: flat(0), etaDarkSec: 10, confidence: 1 })).toBe(0);
  });

  it('clamps confidence to 0..1, caps the ETA at the series length, and accepts a safety override', () => {
    expect(budget({ kbpsSeries: flat(800), etaDarkSec: 10, confidence: 5 })).toBe(700_000);
    expect(budget({ kbpsSeries: flat(800), etaDarkSec: 10, confidence: -1 })).toBe(0);
    expect(budget({ kbpsSeries: flat(8, 30), etaDarkSec: 999, confidence: 1 })).toBe(
      Math.round(30 * 8 * 125 * 0.7)
    );
    expect(budget({ kbpsSeries: flat(800), etaDarkSec: 10, confidence: 1 }, { safety: 1 })).toBe(
      1_000_000
    );
  });
});
