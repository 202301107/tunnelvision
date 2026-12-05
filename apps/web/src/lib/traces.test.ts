/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import ngeohash from 'ngeohash';
import { describe, expect, it } from 'vitest';
import type { TraceSample } from '@tunnelvision/sdk';
import { TRACE_OPTIONS, loadTrace, traceProblem } from './traces';

const DIR = new URL('../../../../traces/', import.meta.url);
const read = (name: string): TraceSample[] => JSON.parse(readFileSync(new URL(name, DIR), 'utf8')) as TraceSample[];

/** Contiguous runs of samples satisfying `pred`: [firstT, lastT]. */
function runs(trace: TraceSample[], pred: (s: TraceSample) => boolean): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const s of trace) {
    const last = out[out.length - 1];
    if (!pred(s)) continue;
    if (last && last[1] === s.t - 1) last[1] = s.t;
    else out.push([s.t, s.t]);
  }
  return out;
}

describe('every file in traces/', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));

  it('is a valid trace and is offered in the picker', () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const f of files) {
      expect(traceProblem(read(f)), f).toBeNull();
      expect(TRACE_OPTIONS.map((o) => o.id)).toContain(f.replace('.json', ''));
    }
  });

  it('loads through loadTrace', async () => {
    expect((await loadTrace('blr-basement-run')).length).toBe(180);
    expect((await loadTrace('builtin')).length).toBeGreaterThan(30);
    await expect(loadTrace('nope')).rejects.toThrow(/No trace/);
  });
});

describe('blr-basement-run.json', () => {
  const trace = read('blr-basement-run.json');
  const outages = runs(trace, (s) => s.downKbps === 0);

  it('is 180 s with exactly one 35 s outage, inside Basement P2', () => {
    expect(trace).toHaveLength(180);
    expect(outages).toEqual([[70, 104]]);
    for (let t = 70; t <= 104; t++) expect(ngeohash.encode(trace[t].lat, trace[t].lng, 7)).toBe('tdr1w6t');
  });

  it('starts on good 4G (8-20 Mbps, 40-80 ms)', () => {
    for (const s of trace.slice(0, 60)) {
      expect(s.downKbps).toBeGreaterThanOrEqual(8000);
      expect(s.downKbps).toBeLessThanOrEqual(20000);
      expect(s.rttMs).toBeGreaterThanOrEqual(40);
      expect(s.rttMs).toBeLessThanOrEqual(80);
    }
  });

  it('degrades at the ramp: RTT climbs to ~600 ms with ~10% loss just before the outage', () => {
    const rtts = trace.slice(60, 70).map((s) => s.rttMs);
    expect(rtts).toEqual([...rtts].sort((a, b) => a - b)); // climbs steadily
    expect(trace[69].rttMs).toBeGreaterThanOrEqual(580);
    expect(trace[69].loss).toBeCloseTo(0.1, 1);
  });

  it('recovers, then has a short weak stretch in the Metro underpass', () => {
    expect(trace[115].downKbps).toBeGreaterThan(3000);
    const weak = trace.filter((s) => s.label === 'Metro underpass');
    expect(weak.length).toBeGreaterThanOrEqual(15);
    expect(weak.length).toBeLessThanOrEqual(25);
    for (const s of weak) {
      expect(s.downKbps).toBeGreaterThan(0);
      expect(s.downKbps).toBeLessThan(500);
      expect(ngeohash.encode(s.lat, s.lng, 7)).toBe('tdr1w6g');
    }
  });
});

describe('blr-metro-commute.json', () => {
  const trace = read('blr-metro-commute.json');

  it('is 240 s with two outages, each in its seeded cell', () => {
    expect(trace).toHaveLength(240);
    const outages = runs(trace, (s) => s.downKbps === 0);
    expect(outages).toHaveLength(2);
    const cell = (t: number): string => ngeohash.encode(trace[t].lat, trace[t].lng, 7);
    expect(cell(outages[0][0])).toBe('tdr1w6g');
    expect(cell(outages[0][1])).toBe('tdr1w6g');
    expect(cell(outages[1][0])).toBe('tdr1w6t');
    expect(cell(outages[1][1])).toBe('tdr1w6t');
  });
});
