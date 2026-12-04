import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmulator } from '../emulator/index.js';
import type { MonitorSample, TraceSample } from '../types.js';
import { createMonitor } from './index.js';

const sample = (over: Partial<TraceSample> = {}): TraceSample => ({
  t: 0,
  lat: 12.93,
  lng: 77.62,
  speed: 5,
  heading: 90,
  downKbps: 1000,
  upKbps: 500,
  rttMs: 50,
  loss: 0,
  ...over,
});

const body = (bytes: number): Response =>
  new Response(new Uint8Array(bytes), { headers: { 'content-length': String(bytes) } });

const advance = (ms: number): Promise<void> => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('monitor', () => {
  it('measures rtt (time to headers) and kbps (body rate) through the emulator', async () => {
    // 12_500 B @ 1000 kbps = 100 ms of streaming after a 50 ms RTT.
    const emu = createEmulator([sample()], { baseFetch: async () => body(12_500) });
    const mon = createMonitor({
      fetch: emu.fetch,
      apiBase: 'http://api',
      clock: emu.clock,
      probeBytes: 12_500,
    });
    emu.clock.start();

    let result: MonitorSample | undefined;
    void mon.probeOnce().then((s) => (result = s));
    await advance(150);

    expect(result).toBeDefined();
    expect(result!.ok).toBe(true);
    expect(result!.rttMs).toBeCloseTo(50, 0);
    expect(result!.kbps).toBeCloseTo(1000, 0);
    expect(mon.latest()).toEqual(result);
  });

  it('measures in trace time, not wall time, when the clock runs faster', async () => {
    const emu = createEmulator([sample()], { baseFetch: async () => body(12_500) });
    const mon = createMonitor({ fetch: emu.fetch, apiBase: 'http://api', clock: emu.clock });
    emu.clock.setSpeed(4);
    emu.clock.start();

    let result: MonitorSample | undefined;
    void mon.probeOnce().then((s) => (result = s));
    // 150 trace-ms at 4x is ~38 real ms; fake timers truncate fractional ms, so allow slack.
    await advance(80);
    expect(result).toBeDefined();
    // Wall-clock measurement would report ~12ms here; trace-time reports ~50.
    expect(result!.rttMs).toBeGreaterThan(45);
    expect(result!.rttMs).toBeLessThan(60);
  });

  it('records a failed probe when the connection is dead (aborted at timeoutMs)', async () => {
    const emu = createEmulator([sample({ downKbps: 0, upKbps: 0 })], {
      baseFetch: async () => body(10),
    });
    const mon = createMonitor({
      fetch: emu.fetch,
      apiBase: 'http://api',
      clock: emu.clock,
      timeoutMs: 1_500,
    });
    emu.clock.start();

    let result: MonitorSample | undefined;
    void mon.probeOnce().then((s) => (result = s));
    await advance(1_499);
    expect(result).toBeUndefined();
    await advance(1);
    expect(result).toMatchObject({ ok: false, kbps: 0 });
    expect(result!.rttMs).toBeCloseTo(1_500, 0);
  });

  it('probes every intervalMs, keeps a 60s window, and stops on stop()', async () => {
    const fetchSpy = vi.fn(async () => body(16));
    const mon = createMonitor({ fetch: fetchSpy, apiBase: 'http://api/', probeBytes: 16 });
    const seen: MonitorSample[] = [];
    mon.onSample((s) => seen.push(s));

    mon.start();
    await advance(70_000);
    mon.stop();

    // Probes start at t = 0, 2, ... 70 -> 36 emitted, but only t >= 10 stay buffered.
    expect(seen.length).toBeGreaterThanOrEqual(35);
    const kept = mon.samples();
    const newest = kept[kept.length - 1];
    expect(kept.length).toBeLessThanOrEqual(31);
    expect(kept.length).toBeGreaterThanOrEqual(30);
    expect(kept.every((s) => s.t >= newest.t - 60)).toBe(true);
    expect(kept.every((s, i) => i === 0 || s.t >= kept[i - 1].t)).toBe(true);
    expect(fetchSpy.mock.calls[0][0]).toBe('http://api/api/probe?bytes=16');

    const countAfterStop = seen.length;
    await advance(10_000);
    expect(seen.length).toBe(countAfterStop);
  });

  it('reads navigator.connection when present and returns null otherwise', () => {
    const mon = createMonitor({ fetch: async () => body(1), apiBase: 'http://api' });

    vi.stubGlobal('navigator', {});
    expect(mon.connectionHint()).toBeNull();

    vi.stubGlobal('navigator', {
      connection: { effectiveType: '4g', downlink: 10, rtt: 50, saveData: false },
    });
    expect(mon.connectionHint()).toEqual({
      effectiveType: '4g',
      downlinkMbps: 10,
      rttMs: 50,
      saveData: false,
    });
  });
});
