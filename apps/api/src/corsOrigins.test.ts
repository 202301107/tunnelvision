import { describe, expect, it } from 'vitest';
import { parseCorsOrigins } from './corsOrigins.js';

describe('parseCorsOrigins', () => {
  it('accepts an origin and a comma-separated list', () => {
    expect(parseCorsOrigins('https://tv.vercel.app')).toEqual(['https://tv.vercel.app']);
    expect(parseCorsOrigins(' https://a.app , http://localhost:5173 ')).toEqual(['https://a.app', 'http://localhost:5173']);
  });

  it('strips a pasted trailing slash', () => {
    expect(parseCorsOrigins('https://tv.vercel.app/')).toEqual(['https://tv.vercel.app']);
  });

  it('rejects paths, bare hosts and empty values with a clear message', () => {
    expect(() => parseCorsOrigins('https://tv.vercel.app/lab')).toThrow(/bare origin/);
    expect(() => parseCorsOrigins('tv.vercel.app')).toThrow(/not a URL/);
    expect(() => parseCorsOrigins('  ')).toThrow(/empty/);
  });
});
