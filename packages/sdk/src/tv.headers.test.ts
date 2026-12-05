import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createTunnelvision } from './tv.js';
import type { Tunnelvision } from './tv-types.js';

const idb = { indexedDB, IDBKeyRange };
let n = 0;
const open: Tunnelvision[] = [];

function make() {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(input), headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    return new Response('ok', { headers: { 'content-length': '2' } });
  }) as typeof fetch;
  const tv = createTunnelvision({
    apiBase: 'http://api.test',
    mode: 'reactive',
    fetch: fetchImpl,
    caches: null,
    namespace: `h${++n}`,
    outbox: { name: `headers-${n}`, dexie: idb },
    defaultHeaders: () => ({ Authorization: 'Bearer secret' }),
    autoStart: false,
  });
  open.push(tv);
  return { tv, seen };
}

afterEach(() => {
  while (open.length) open.pop()!.destroy();
});

describe('defaultHeaders', () => {
  it('adds the auth header to API reads and writes', async () => {
    const { tv, seen } = make();
    await tv.fetch('/api/orders');
    await tv.upload('/api/orders/x/otp', { otp: '1234' }, { idempotencyKey: 'k1' });
    expect(seen[0].headers.authorization).toBe('Bearer secret');
    expect(seen[1].headers.authorization).toBe('Bearer secret');
    expect(seen[1].headers['idempotency-key']).toBe('k1');
  });

  it('never leaks the token to another origin (map tiles)', async () => {
    const { tv, seen } = make();
    await tv.fetch('https://tile.openstreetmap.org/16/1/2.png');
    await tv.fetch('http://api.test.evil.example/steal'); // looks like the API origin, is not
    expect(seen[0].headers.authorization).toBeUndefined();
    expect(seen[1].headers.authorization).toBeUndefined();
  });

  it('lets a per-request header override the default', async () => {
    const { tv, seen } = make();
    await tv.fetch('/api/x', { headers: { Authorization: 'Bearer other' } });
    expect(seen[0].headers.authorization).toBe('Bearer other');
  });
});
