import { describe, expect, it } from 'vitest';
import { createIoTracker } from './ioTracker';

describe('createIoTracker', () => {
  it('settles immediately when nothing is in flight', async () => {
    const io = createIoTracker();
    await io.settle();
    expect(io.busy()).toBe(0);
  });

  it('waits for tracked work, including work started by its continuation', async () => {
    const io = createIoTracker();
    const log: string[] = [];
    void io
      .track(new Promise<void>((r) => setTimeout(r, 15)))
      .then(() => {
        log.push('first');
        return io.track(new Promise<void>((r) => setTimeout(r, 15)));
      })
      .then(() => log.push('second'));
    expect(io.busy()).toBe(1);
    await io.settle();
    expect(log).toEqual(['first', 'second']);
    expect(io.busy()).toBe(0);
  });

  it('counts a rejected operation as finished', async () => {
    const io = createIoTracker();
    await io.track(Promise.reject(new Error('x'))).catch(() => undefined);
    await io.settle();
    expect(io.busy()).toBe(0);
  });
});
