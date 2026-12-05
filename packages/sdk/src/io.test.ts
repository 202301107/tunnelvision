import { describe, expect, it } from 'vitest';
import { trackMethods } from './io.js';

describe('trackMethods', () => {
  it('passes promises to the tracker and leaves plain values alone', async () => {
    let open = 0;
    let seen = 0;
    const track = <T>(p: Promise<T>): Promise<T> => {
      open++;
      seen++;
      return p.finally(() => open--);
    };
    const store = trackMethods(
      { name: 'x', size: () => 3, load: async (n: number) => n * 2 },
      track
    );
    expect(store.name).toBe('x');
    expect(store.size()).toBe(3);
    expect(seen).toBe(0);
    const pending = store.load(4);
    expect(open).toBe(1);
    expect(await pending).toBe(8);
    expect(open).toBe(0);
  });

  it('leaves skipped methods untracked', async () => {
    let seen = 0;
    const track = <T>(p: Promise<T>): Promise<T> => (seen++, p);
    const box = trackMethods({ flush: async () => 1, load: async () => 2 }, track, ['flush']);
    expect(await box.flush()).toBe(1);
    expect(seen).toBe(0);
    expect(await box.load()).toBe(2);
    expect(seen).toBe(1);
  });

  it('returns the object itself when there is no tracker', () => {
    const o = { a: 1 };
    expect(trackMethods(o, undefined)).toBe(o);
  });
});
