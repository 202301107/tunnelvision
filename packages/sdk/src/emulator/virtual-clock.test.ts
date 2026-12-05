import { describe, expect, it } from 'vitest';
import { createVirtualClock } from './virtual-clock.js';

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('createVirtualClock', () => {
  it('does not move without a driver, however long real time passes', async () => {
    const clock = createVirtualClock();
    let woke = false;
    void clock.sleep(1).then(() => (woke = true));
    await new Promise((r) => setTimeout(r, 30));
    expect(clock.now()).toBe(0);
    expect(woke).toBe(false);
  });

  it('wakes sleeps when advanced, earliest first, ties in call order', async () => {
    const clock = createVirtualClock();
    const order: string[] = [];
    void clock.sleep(2000).then(() => order.push('b'));
    void clock.sleep(1000).then(() => order.push('a'));
    void clock.sleep(2000).then(() => order.push('c'));
    expect(clock.nextWake()).toBe(1);
    clock.advanceTo(1);
    await flush();
    expect(order).toEqual(['a']);
    expect(clock.nextWake()).toBe(2);
    clock.advanceTo(2);
    await flush();
    expect(order).toEqual(['a', 'b', 'c']);
    expect(clock.nextWake()).toBe(Infinity);
  });

  it('measures sleeps from the current position', async () => {
    const clock = createVirtualClock({ startAt: 10 });
    void clock.sleep(500);
    expect(clock.nextWake()).toBeCloseTo(10.5);
  });

  it('resolves a zero-length sleep at once and rejects an aborted one', async () => {
    const clock = createVirtualClock();
    await clock.sleep(0);
    const ctrl = new AbortController();
    const p = clock.sleep(1000, ctrl.signal);
    ctrl.abort();
    await expect(p).rejects.toBeDefined();
    expect(clock.nextWake()).toBe(Infinity);
    ctrl.abort();
    await expect(clock.sleep(10, ctrl.signal)).rejects.toBeDefined();
  });

  it('lets a woken task schedule its next sleep before time moves on', async () => {
    const clock = createVirtualClock();
    const seen: number[] = [];
    void (async () => {
      for (let i = 0; i < 3; i++) {
        await clock.sleep(1000);
        seen.push(clock.now());
      }
    })();
    for (let i = 0; i < 3; i++) {
      clock.advanceTo(clock.nextWake());
      await flush();
    }
    expect(seen).toEqual([1, 2, 3]);
  });

  it('reports ticks and the speed it was given', () => {
    const clock = createVirtualClock();
    const ticks: number[] = [];
    const off = clock.onTick((t) => ticks.push(t));
    clock.advanceTo(0.5);
    off();
    clock.advanceTo(1);
    clock.setSpeed(4);
    expect(ticks).toEqual([0.5]);
    expect(clock.getSpeed()).toBe(4);
    expect(() => clock.setSpeed(0)).toThrow(RangeError);
  });
});
