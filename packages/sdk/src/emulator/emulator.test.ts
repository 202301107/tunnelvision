import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TraceSample } from '../types.js';
import { createClock, createEmulator } from './index.js';

const sample = (over: Partial<TraceSample> = {}): TraceSample => ({
  t: 0,
  lat: 12.93,
  lng: 77.62,
  speed: 5,
  heading: 90,
  downKbps: 800,
  upKbps: 400,
  rttMs: 100,
  loss: 0,
  ...over,
});

/** A fresh response each call (bodies are single-use). */
const body = (bytes: number, withLength = true): Response =>
  new Response(new Uint8Array(bytes), withLength ? { headers: { 'content-length': String(bytes) } } : {});

const advance = (ms: number): Promise<void> => vi.advanceTimersByTimeAsync(ms);

/** Observe a promise without awaiting it, so we can assert *when* it settles. */
function track<T>(p: Promise<T>) {
  const s = { done: false, value: undefined as T | undefined, error: undefined as unknown };
  p.then(
    (v) => {
      s.done = true;
      s.value = v;
    },
    (e: unknown) => {
      s.done = true;
      s.error = e;
    }
  );
  return s;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('delay maths', () => {
  it('headers arrive after one RTT, body after bytes*8/downKbps more', async () => {
    // 10_000 B * 8 / 800 kbps = 100 ms of streaming, after a 100 ms RTT.
    const emu = createEmulator([sample()], { baseFetch: async () => body(10_000) });
    emu.clock.start();

    const headers = track(emu.fetch('http://x/a'));
    await advance(99);
    expect(headers.done).toBe(false);
    await advance(1);
    expect(headers.done).toBe(true);

    const read = track(headers.value!.arrayBuffer());
    await advance(99);
    expect(read.done).toBe(false);
    await advance(1);
    expect(read.done).toBe(true);
    expect(read.value!.byteLength).toBe(10_000);
  });

  it('falls back to bytesHint when there is no Content-Length', async () => {
    // Real body is 100 B, but the hint says 20_000 B @ 1600 kbps = 100 ms.
    const emu = createEmulator([sample({ rttMs: 0, downKbps: 1600 })], {
      baseFetch: async () => body(100, false),
    });
    emu.clock.start();

    const res = await emu.fetch('http://x/a', { bytesHint: 20_000 });
    const read = track(res.arrayBuffer());
    await advance(99);
    expect(read.done).toBe(false);
    await advance(1);
    expect(read.done).toBe(true);
  });

  it('measures the body when there is neither Content-Length nor a hint', async () => {
    // 4_000 B @ 320 kbps = 100 ms.
    const emu = createEmulator([sample({ rttMs: 0, downKbps: 320 })], {
      baseFetch: async () => body(4_000, false),
    });
    emu.clock.start();

    const res = await emu.fetch('http://x/a');
    const read = track(res.arrayBuffer());
    await advance(99);
    expect(read.done).toBe(false);
    await advance(1);
    expect(read.done).toBe(true);
  });

  it('delays the real request by RTT plus bytes*8/upKbps for uploads', async () => {
    // 5_000 B * 8 / 400 kbps = 100 ms upload, after the 100 ms RTT.
    const base = vi.fn(async () => body(0));
    const emu = createEmulator([sample()], { baseFetch: base });
    emu.clock.start();

    void emu.fetch('http://x/u', { method: 'POST', body: new Uint8Array(5_000) });
    await advance(199);
    expect(base).not.toHaveBeenCalled();
    await advance(1);
    expect(base).toHaveBeenCalledTimes(1);
  });

  it('strips bytesHint before calling the real fetch', async () => {
    const base = vi.fn(async (_i: RequestInfo | URL, _init?: RequestInit) => body(0));
    const emu = createEmulator([sample({ rttMs: 0 })], { baseFetch: base });
    emu.clock.start();
    await emu.fetch('http://x/a', { bytesHint: 123 });
    expect(base.mock.calls[0][1]).not.toHaveProperty('bytesHint');
  });
});

describe('outage', () => {
  const dead = [sample({ downKbps: 0, upKbps: 0, rttMs: 10 })];

  it('hangs for 5s then rejects with TypeError("NetworkError"), never reaching the network', async () => {
    const base = vi.fn(async () => body(10));
    const emu = createEmulator(dead, { baseFetch: base });
    emu.clock.start();

    const r = track(emu.fetch('http://x/a'));
    await advance(4_999);
    expect(r.done).toBe(false);
    await advance(1);
    expect(r.done).toBe(true);
    expect(r.error).toBeInstanceOf(TypeError);
    expect((r.error as TypeError).message).toBe('NetworkError');
    expect(base).not.toHaveBeenCalled();
  });

  it('can be cancelled with an AbortSignal while hanging', async () => {
    const emu = createEmulator(dead, { baseFetch: async () => body(10) });
    emu.clock.start();
    const ctrl = new AbortController();

    const r = track(emu.fetch('http://x/a', { signal: ctrl.signal }));
    await advance(1_000);
    ctrl.abort();
    await advance(0);
    expect(r.done).toBe(true);
    expect((r.error as DOMException).name).toBe('AbortError');
  });

  it('recovers when the trace leaves the outage', async () => {
    const trace = [sample({ t: 0, downKbps: 0 }), sample({ t: 10, downKbps: 800, rttMs: 0 })];
    const emu = createEmulator(trace, { baseFetch: async () => body(10) });
    emu.clock.start();
    emu.clock.seek(10);
    const res = await emu.fetch('http://x/a');
    expect(res.status).toBe(200);
  });
});

describe('loss', () => {
  it('always fails (after the RTT) when loss = 1, and never when loss = 0', async () => {
    const base = vi.fn(async () => body(10));

    const lossy = createEmulator([sample({ rttMs: 50, loss: 1 })], { baseFetch: base });
    lossy.clock.start();
    const bad = track(lossy.fetch('http://x/a'));
    await advance(49);
    expect(bad.done).toBe(false);
    await advance(1);
    expect((bad.error as TypeError).message).toBe('NetworkError');
    expect(base).not.toHaveBeenCalled();

    const clean = createEmulator([sample({ rttMs: 0, loss: 0 })], { baseFetch: base });
    clean.clock.start();
    await expect(clean.fetch('http://x/a')).resolves.toBeInstanceOf(Response);
  });
});

describe('determinism', () => {
  async function outcomes(seed: number, n = 40): Promise<boolean[]> {
    const emu = createEmulator([sample({ rttMs: 0, loss: 0.5 })], {
      seed,
      baseFetch: async () => body(1),
    });
    emu.clock.start();
    const out: boolean[] = [];
    for (let i = 0; i < n; i++) {
      out.push(await emu.fetch('http://x/a').then(() => true, () => false));
    }
    return out;
  }

  it('same seed gives the identical loss pattern; a different seed does not', async () => {
    const a = await outcomes(42);
    const b = await outcomes(42);
    const c = await outcomes(7);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a).toContain(true);
    expect(a).toContain(false);
  });
});

describe('shared clock', () => {
  const trace = [sample({ t: 0, downKbps: 800 }), sample({ t: 1, downKbps: 100 }), sample({ t: 2, downKbps: 0 })];

  it('two emulators on one clock see the same sample and move together', () => {
    const clock = createClock();
    const a = createEmulator(trace, { seed: 1, clock });
    const b = createEmulator(trace, { seed: 2, clock });
    expect(a.clock).toBe(b.clock);

    clock.seek(1.5);
    expect(a.currentSample().t).toBe(1);
    expect(b.currentSample().t).toBe(1);

    clock.seek(0);
    expect(a.currentSample().downKbps).toBe(800);
    expect(b.currentSample().downKbps).toBe(800);
  });

  it('advances the sample with time and clamps at the end of the trace', async () => {
    const emu = createEmulator(trace, { baseFetch: async () => body(1) });
    emu.clock.start();
    expect(emu.currentSample().t).toBe(0);
    await advance(1_500);
    expect(emu.currentSample().t).toBe(1);
    emu.clock.seek(99);
    expect(emu.currentSample().t).toBe(2);
  });

  it('setSpeed(2) halves real-time delays', async () => {
    const emu = createEmulator([sample({ rttMs: 100 })], { baseFetch: async () => body(0) });
    emu.clock.setSpeed(2);
    emu.clock.start();
    const r = track(emu.fetch('http://x/a'));
    await advance(49);
    expect(r.done).toBe(false);
    await advance(1);
    expect(r.done).toBe(true);
  });

  it('pausing freezes in-flight requests until the clock resumes', async () => {
    const emu = createEmulator([sample({ rttMs: 100 })], { baseFetch: async () => body(0) });
    emu.clock.start();
    const r = track(emu.fetch('http://x/a'));
    await advance(50);
    emu.clock.pause();
    await advance(10_000);
    expect(r.done).toBe(false);
    emu.clock.start();
    await advance(49);
    expect(r.done).toBe(false);
    await advance(1);
    expect(r.done).toBe(true);
  });

  it('seeking does not shorten a request that is already in flight', async () => {
    const emu = createEmulator([sample({ t: 0, rttMs: 100 }), sample({ t: 50, rttMs: 100 })], {
      baseFetch: async () => body(0),
    });
    emu.clock.start();
    const r = track(emu.fetch('http://x/a'));
    await advance(10);
    emu.clock.seek(40);
    await advance(80);
    expect(r.done).toBe(false);
    await advance(10);
    expect(r.done).toBe(true);
  });

  it('onTick fires while running and stops after unsubscribe', async () => {
    const clock = createClock({ tickMs: 100 });
    const cb = vi.fn();
    const off = clock.onTick(cb);
    clock.start();
    await advance(350);
    expect(cb).toHaveBeenCalledTimes(3);
    off();
    await advance(500);
    expect(cb).toHaveBeenCalledTimes(3);
  });

  it('rejects a non-positive speed', () => {
    expect(() => createClock().setSpeed(0)).toThrow(RangeError);
  });
});

describe('createEmulator', () => {
  it('rejects an empty trace', () => {
    expect(() => createEmulator([])).toThrow(RangeError);
  });
});
