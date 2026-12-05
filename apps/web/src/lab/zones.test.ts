import { describe, expect, it } from 'vitest';
import type { TraceSample } from '@tunnelvision/sdk';
import { zoneSpans } from './zones';

const s = (t: number, downKbps: number, extra: Partial<TraceSample> = {}): TraceSample => ({
  t, lat: 0, lng: 0, speed: 0, heading: 0, downKbps, upKbps: 100, rttMs: 50, loss: 0, ...extra,
});

describe('zoneSpans', () => {
  it('finds outages and weak stretches with their labels', () => {
    const trace = [s(0, 9000), s(1, 300, { rttMs: 600 }), s(2, 0, { label: 'Basement P2' }), s(3, 0, { label: 'Basement P2' }), s(4, 9000), s(5, 9000, { loss: 0.08 })];
    expect(zoneSpans(trace)).toEqual([
      { from: 1, to: 2, kind: 'weak', label: undefined },
      { from: 2, to: 4, kind: 'outage', label: 'Basement P2' },
      { from: 5, to: 6, kind: 'weak', label: undefined },
    ]);
  });

  it('returns nothing for a healthy trace', () => {
    expect(zoneSpans([s(0, 9000), s(1, 12000)])).toEqual([]);
  });
});
