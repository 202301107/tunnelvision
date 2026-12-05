import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRecorder, toReports, toTrace, traceToJson, type Fix, type ProbeResult, type Row } from './recorder';

const fix = (lat: number, lng: number, extra: Partial<Fix> = {}): Fix => ({ lat, lng, speed: 5, heading: 90, ...extra });
const ok = (kbps = 4000, rttMs = 60): ProbeResult => ({ ok: true, kbps, rttMs });
const down: ProbeResult = { ok: false, kbps: 0, rttMs: 2500 };

describe('createRecorder', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('samples once a second with the current fix, probe result and label', async () => {
    let n = 0;
    const rec = createRecorder({ getFix: () => fix(12.9, 77.6 + n * 0.0001), probe: async () => ok(1000 + n++) });
    rec.start();
    rec.setLabel('Tunnel');
    await vi.advanceTimersByTimeAsync(2000);
    await rec.stop();
    const rows = rec.rows();
    expect(rows.map((r) => r.t)).toEqual([0, 1, 2]);
    expect(rows.every((r) => r.probe?.ok)).toBe(true);
    expect(rows[0].label).toBeUndefined(); // label was set after the first tick
    expect(rows[1].label).toBe('Tunnel');
  });

  it('does not let a slow probe hold up the next second, and stop() waits for it', async () => {
    const rec = createRecorder({
      getFix: () => fix(12.9, 77.6),
      probe: () => new Promise((res) => setTimeout(() => res(down), 2500)),
    });
    rec.start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(rec.rows()).toHaveLength(3); // ticks kept coming
    expect(rec.rows().every((r) => r.probe === undefined)).toBe(true);
    const stopping = rec.stop();
    await vi.advanceTimersByTimeAsync(3000);
    await stopping;
    expect(rec.rows().every((r) => r.probe?.ok === false)).toBe(true);
  });

  it('treats a probe that throws as a failed second', async () => {
    const rec = createRecorder({ getFix: () => undefined, probe: () => Promise.reject(new Error('boom')) });
    rec.start();
    await rec.stop();
    expect(rec.rows()[0].probe).toEqual({ ok: false, rttMs: 0, kbps: 0 });
  });

  it('notifies subscribers and can restore rows', async () => {
    const rec = createRecorder({ getFix: () => undefined, probe: async () => ok() });
    const seen = vi.fn();
    rec.subscribe(seen);
    rec.load([{ t: 0, probe: ok() }, { t: 1, probe: ok() }]);
    expect(seen).toHaveBeenCalled();
    rec.start();
    expect(rec.rows()[0].t).toBe(0); // a new recording starts from scratch
    await rec.stop();
  });
});

describe('toTrace', () => {
  const rows: Row[] = [
    { t: 3, probe: ok() }, // no GPS yet: dropped
    { t: 4, fix: fix(12.9, 77.6), probe: ok(5000, 55), label: 'Basement' },
    { t: 5, fix: fix(12.9, 77.6001), probe: down },
    { t: 6, probe: down }, // GPS gap: last position is reused
    { t: 7, fix: fix(12.9, 77.6003), probe: ok(300, 400) },
  ];
  const trace = toTrace(rows);

  it('drops leading rows without a fix and restarts t at 0', () => {
    expect(trace.map((s) => s.t)).toEqual([0, 1, 2, 3]);
    expect(trace[0].lat).toBe(12.9);
  });

  it('turns failed probes into outage seconds and carries the position over a gap', () => {
    expect(trace[1]).toMatchObject({ downKbps: 0, upKbps: 0, rttMs: 0 });
    expect(trace[2]).toMatchObject({ downKbps: 0, lng: 77.6001 });
    expect(trace[0]).toMatchObject({ downKbps: 5000, rttMs: 55, label: 'Basement' });
  });

  it('computes loss as the failed share of the last five probes', () => {
    expect(trace[0].loss).toBe(0);
    expect(trace[1].loss).toBe(0.5);
    expect(trace[2].loss).toBe(0.67);
    expect(trace[3].loss).toBe(0.5);
  });

  it('derives speed and heading from positions when the device has none', () => {
    const t = toTrace([
      { t: 0, fix: fix(12.9, 77.6, { speed: null, heading: null }), probe: ok() },
      { t: 1, fix: fix(12.9, 77.6001, { speed: null, heading: null }), probe: ok() },
    ]);
    expect(t[1].speed).toBeGreaterThan(9);
    expect(t[1].speed).toBeLessThan(12);
    expect(t[1].heading).toBe(90);
  });

  it('returns nothing when there was never a fix, and ignores unanswered probes', () => {
    expect(toTrace([{ t: 0, probe: ok() }])).toEqual([]);
    expect(toTrace([{ t: 0, fix: fix(1, 1) }])).toEqual([]);
  });

  it('round-trips through JSON in the traces/ layout', () => {
    expect(JSON.parse(traceToJson(trace))).toEqual(trace);
    expect(traceToJson(trace).split('\n')).toHaveLength(trace.length + 3);
  });
});

describe('toReports', () => {
  it('sends only geohash7, kbps and success', () => {
    const reports = toReports([
      { t: 0, fix: fix(12.9348, 77.6262), probe: ok(1234.6), label: 'Basement' },
      { t: 1, fix: fix(12.9348, 77.6262), probe: down },
      { t: 2, probe: ok() }, // no position: cannot be reported
    ]);
    expect(reports).toEqual([
      { geohash7: 'tdr1w6t', kbps: 1235, success: true },
      { geohash7: 'tdr1w6t', kbps: 0, success: false },
    ]);
    expect(Object.keys(reports[0]).sort()).toEqual(['geohash7', 'kbps', 'success']);
  });
});
