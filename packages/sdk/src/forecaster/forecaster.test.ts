import ngeohash from 'ngeohash';
import { describe, expect, it } from 'vitest';
import type { Forecast, MonitorSample, Position, ZoneCell } from '../types.js';
import { createForecaster, indexZones, spatialLookahead, type Forecaster } from './index.js';
import { destinationPoint } from './geo.js';

// ---------------------------------------------------------------- spatial fixtures

const CELL = ngeohash.encode(12.9348, 77.6262, 7);
const [minLat, minLon, maxLat] = ngeohash.decode_bbox(CELL);
/** Middle of the cell's west edge: a rider heading east (90°) enters the cell here. */
const WEST_EDGE = { lat: (minLat + maxLat) / 2, lng: minLon };

const BASEMENT: ZoneCell = { geohash: CELL, label: 'Basement P2', outageRate: 0.9, avgKbps: 18 };

/** A rider heading east, `metres` short of the cell's west edge. */
function riderBefore(metres: number, speedMps = 5, headingDeg = 90): Position {
  const p = destinationPoint(WEST_EDGE.lat, WEST_EDGE.lng, 270, metres);
  return { lat: p.lat, lng: p.lng, speedMps, headingDeg };
}

// ---------------------------------------------------------------- temporal fixtures

const probe = (t: number, rttMs: number, ok = true, kbps = 1000): MonitorSample => ({
  t,
  rttMs,
  kbps: ok ? kbps : 0,
  ok,
});

/** Feed a probe every 2 s (60 s window), return every forecast produced. */
function run(
  f: Forecaster,
  gen: (t: number, i: number) => MonitorSample,
  durationSec: number,
  position?: Position
): Forecast[] {
  const all: MonitorSample[] = [];
  const out: Forecast[] = [];
  for (let i = 0, t = 0; t <= durationSec; i++, t += 2) {
    all.push(gen(t, i));
    out.push(f.update({ nowSec: t, samples: all.filter((s) => s.t > t - 60), position }));
  }
  return out;
}

/** Healthy: ~60 ms RTT with small deterministic jitter, ~1 Mbps. */
const healthy = (t: number, i: number): MonitorSample =>
  probe(t, 55 + ((i * 7) % 15), true, 900 + ((i * 37) % 200));

/** Healthy until 16 s, then RTT climbs ~40 ms/s while every other probe fails. */
const degrading = (t: number, i: number): MonitorSample => {
  if (t < 16) return healthy(t, i);
  const rtt = 60 + (t - 16) * 40;
  const ok = i % 2 === 0;
  return probe(t, rtt, ok, 1000 * Math.max(0.2, 1 - (t - 16) / 15));
};

// ---------------------------------------------------------------- tests

describe('(1) spatial lookahead', () => {
  const zones = [BASEMENT];

  it.each([40, 60, 100])(
    'rider %i m from the zone at 5 m/s gets etaDarkSec ≈ distance/5 (±2 s)',
    (metres) => {
      const forecast = createForecaster({ zones }).update({
        nowSec: 0,
        samples: [],
        position: riderBefore(metres),
      });
      expect(forecast.etaDarkSec).not.toBeNull();
      expect(Math.abs(forecast.etaDarkSec! - metres / 5)).toBeLessThan(2);
      expect(forecast.reasons[0]).toBe(`Weak zone 'Basement P2' in ${Math.round(forecast.etaDarkSec!)}s`);
    }
  );

  it('is accurate to well under a step even though the path is sampled every 25 m', () => {
    // 60 m is not a multiple of 25 m; without boundary refinement eta would be 15 s, not 12 s.
    const hit = spatialLookahead(indexZones(zones), riderBefore(60));
    expect(hit!.etaDarkSec).toBeCloseTo(12, 0);
  });

  it('reports eta 0 when already inside the zone', () => {
    const inside = { lat: WEST_EDGE.lat, lng: WEST_EDGE.lng + 0.0003, speedMps: 5, headingDeg: 90 };
    const hit = spatialLookahead(indexZones(zones), inside);
    expect(hit!.etaDarkSec).toBe(0);
  });

  it('ignores zones further than 30 s of travel away', () => {
    expect(spatialLookahead(indexZones(zones), riderBefore(200))).toBeNull();
  });

  it('ignores zones behind the rider and a stationary rider outside a zone', () => {
    expect(spatialLookahead(indexZones(zones), riderBefore(60, 5, 270))).toBeNull();
    expect(spatialLookahead(indexZones(zones), riderBefore(60, 0))).toBeNull();
  });

  it('flags a cell that is slow (<64 kbps) even if few samples failed, but not a healthy one', () => {
    const slow: ZoneCell = { ...BASEMENT, outageRate: 0.1, avgKbps: 30 };
    const fine: ZoneCell = { ...BASEMENT, outageRate: 0.1, avgKbps: 4000 };
    expect(spatialLookahead(indexZones([slow]), riderBefore(60))).not.toBeNull();
    expect(spatialLookahead(indexZones([fine]), riderBefore(60))).toBeNull();
  });

  it('zeroes the per-second forecast from the ETA onwards', () => {
    const f = createForecaster({ zones }).update({
      nowSec: 0,
      samples: [probe(0, 60), probe(-2, 60), probe(-4, 60)],
      position: riderBefore(60),
    });
    expect(f.kbpsSeries).toHaveLength(30);
    expect(f.kbpsSeries[5]).toBeGreaterThan(0);
    expect(f.kbpsSeries[Math.ceil(f.etaDarkSec!)]).toBe(0);
    expect(f.kbpsSeries[29]).toBe(0);
  });
});

describe('(2) rising RTT + failures, no zones', () => {
  it('pushes pDrop15s above 0.6 and gives reasons and an ETA', () => {
    const out = run(createForecaster(), degrading, 30);
    const last = out[out.length - 1];
    expect(last.pDrop15s).toBeGreaterThan(0.6);
    expect(last.etaDarkSec).not.toBeNull();
    expect(last.etaDarkSec!).toBeLessThan(30);
    expect(last.reasons.join(' | ')).toMatch(/probes failing/);
    expect(last.reasons.join(' | ')).toMatch(/Throughput down/);
  });

  it('warns on a steadily rising RTT alone, before anything fails', () => {
    // +40 ms/s, every probe still succeeds.
    const rising = (t: number): MonitorSample => probe(t, 60 + t * 40, true, 1000);
    const out = run(createForecaster(), rising, 14);
    const last = out[out.length - 1];
    const stable = run(createForecaster(), healthy, 14);
    expect(last.reasons.join(' | ')).toMatch(/RTT rising \+\d+ ms\/s/);
    expect(last.pDrop15s).toBeGreaterThan(stable[stable.length - 1].pDrop15s + 0.3);
  });

  it('treats a link that has delivered nothing at all as dead, not neutral', () => {
    const dead = [0, 2, 4, 6, 8].map((t) => probe(t, 4000, false));
    const f = createForecaster().update({ nowSec: 8, samples: dead });
    expect(f.pDrop15s).toBeGreaterThan(0.7);
    expect(f.kbpsNow).toBe(0);
  });
});

describe('(3) stable network', () => {
  it('keeps pDrop15s below 0.2 throughout and predicts no drop', () => {
    const out = run(createForecaster(), healthy, 120);
    for (const f of out) expect(f.pDrop15s).toBeLessThan(0.2);
    const last = out[out.length - 1];
    expect(last.etaDarkSec).toBeNull();
    expect(last.reasons).toEqual(['Network stable']);
    expect(last.confidence).toBe(1);
  });

  it('is not alarmed by a single failed probe', () => {
    const out = run(createForecaster(), (t, i) => (t === 20 ? probe(t, 4000, false) : healthy(t, i)), 40);
    expect(Math.max(...out.map((f) => f.pDrop15s))).toBeLessThan(0.35);
  });
});

describe('combining spatial and temporal', () => {
  const zones = [BASEMENT];

  it('takes the max when both predict a drop within 10 s of each other', () => {
    // Temporal says "imminent" (all probes failing, tanking) while the map says ~12 s.
    const f = createForecaster({ zones });
    const dying = (t: number): MonitorSample => probe(t, 300, false);
    const out = f.update({
      nowSec: 8,
      samples: [dying(0), dying(2), dying(4), dying(6), dying(8)],
      position: riderBefore(60),
    });
    expect(out.pDrop15s).toBeGreaterThan(0.85); // max(spatial 0.9, temporal ~0.8)
    expect(out.reasons.length).toBeGreaterThanOrEqual(2);
  });

  it('blends (does not take the max) when only the map sees the drop', () => {
    const out = createForecaster({ zones }).update({
      nowSec: 8,
      samples: [0, 2, 4, 6, 8].map((t, i) => healthy(t, i)),
      position: riderBefore(60),
    });
    // 0.75 * 0.9 + 0.25 * p_temporal(≈0.06) ≈ 0.69: below the zone's own 0.9.
    expect(out.pDrop15s).toBeGreaterThan(0.6);
    expect(out.pDrop15s).toBeLessThan(0.8);
    expect(out.etaDarkSec).toBeCloseTo(12, 0);
  });

  it('smooths: rises quickly but not instantly, and falls more slowly than it rose', () => {
    const f = createForecaster();
    const good = [0, 2, 4, 6, 8].map((t, i) => healthy(t, i));
    const p0 = f.update({ nowSec: 8, samples: good }).pDrop15s;

    const bad = [...good, probe(10, 300, false), probe(12, 300, false), probe(14, 300, false)];
    const up = f.update({ nowSec: 14, samples: bad }).pDrop15s;
    const raw = createForecaster().update({ nowSec: 14, samples: bad }).pDrop15s; // first call: unsmoothed
    expect(up).toBeGreaterThan(p0);
    expect(up).toBeLessThan(raw);

    // Recover: same 6 s gap back to healthy data, p should still be most of the way up.
    const recovered = Array.from({ length: 8 }, (_, i) => healthy(16 + i * 2, i));
    const down = f.update({ nowSec: 20, samples: recovered }).pDrop15s;
    expect(down).toBeLessThan(up);
    expect(up - down).toBeLessThan(up - p0);
  });

  it('always returns reasons, even with no data at all', () => {
    const f = createForecaster().update({ nowSec: 0, samples: [] });
    expect(f.reasons).toEqual(['Waiting for probe data']);
    expect(f.confidence).toBe(0);
    expect(f.kbpsSeries).toHaveLength(30);
  });
});
