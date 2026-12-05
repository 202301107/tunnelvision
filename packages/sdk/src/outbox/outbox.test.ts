import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backoffMs, createOutbox, type Outbox, type OutboxEntry } from './index.js';

let n = 0;
const open: Outbox[] = [];

function make(send: (e: OutboxEntry) => Promise<Response>, name = `ob-${++n}`, clock = { t: 1_000 }) {
  const ob = createOutbox({ name, send, now: () => clock.t, dexie: { indexedDB, IDBKeyRange } });
  open.push(ob);
  return { ob, clock, name };
}

const ok = (): Promise<Response> => Promise.resolve(new Response('{}', { status: 200 }));
const netDown = (): Promise<Response> => Promise.reject(new TypeError('NetworkError'));

afterEach(() => {
  while (open.length) open.pop()!.close();
});

describe('backoff', () => {
  it('doubles from 1s and caps at 30s', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map((a) => backoffMs(a))).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ]);
  });
});

describe('enqueue', () => {
  it('assigns a UUID idempotency key and stores the write', async () => {
    const { ob } = make(ok);
    const e = await ob.enqueue({ url: 'http://x/a', body: '{"a":1}', priority: 5 });
    expect(e.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(e.bytes).toBe(7);
    expect(await ob.pendingCount()).toBe(1);
    expect(await ob.pendingBytes()).toBe(7);
  });

  it('survives a reload: a new outbox on the same database sees the entries', async () => {
    const first = make(ok, 'survive');
    const e = await first.ob.enqueue({ url: 'http://x/a', body: 'hello' });
    first.ob.close();

    const second = make(ok, 'survive');
    const list = await second.ob.list();
    expect(list.map((x) => x.id)).toEqual([e.id]);
    expect(list[0].body).toBe('hello');
  });

  it('keeps binary bodies intact', async () => {
    const { ob } = make(ok);
    const bytes = new Uint8Array([1, 2, 3, 250]).buffer;
    const e = await ob.enqueue({ url: 'http://x/p', body: bytes });
    const [stored] = await ob.list();
    expect(e.bytes).toBe(4);
    expect([...new Uint8Array(stored.body as ArrayBuffer)]).toEqual([1, 2, 3, 250]);
  });

  it('re-enqueueing the same idempotency key does not create a duplicate', async () => {
    const { ob } = make(ok);
    await ob.enqueue({ url: 'http://x/a', idempotencyKey: 'k1' });
    await ob.enqueue({ url: 'http://x/a', idempotencyKey: 'k1' });
    expect(await ob.pendingCount()).toBe(1);
  });
});

describe('flush', () => {
  it('sends highest priority first, then oldest first, and removes what was sent', async () => {
    const sent: string[] = [];
    const clock = { t: 1 };
    const { ob } = make(async (e) => (sent.push(e.url), new Response('ok')), undefined, clock);
    await ob.enqueue({ url: 'low-old', priority: 1 });
    clock.t = 2;
    await ob.enqueue({ url: 'high', priority: 9 });
    clock.t = 3;
    await ob.enqueue({ url: 'low-new', priority: 1 });

    const r = await ob.flush();
    expect(sent).toEqual(['high', 'low-old', 'low-new']);
    expect(r).toMatchObject({ sent: 3, failed: 0 });
    expect(await ob.pendingCount()).toBe(0);
  });

  it('passes the same idempotency key on every retry', async () => {
    const seen: string[] = [];
    let fail = true;
    const { ob, clock } = make(async (e) => {
      seen.push(e.id);
      if (fail) throw new TypeError('NetworkError');
      return new Response('ok');
    });
    const e = await ob.enqueue({ url: 'http://x/a' });
    await ob.flush();
    fail = false;
    clock.t += 5_000;
    await ob.flush();
    expect(seen).toEqual([e.id, e.id]);
  });

  it('backs off 1s -> 2s -> 4s after consecutive network failures, then retries when due', async () => {
    const send = vi.fn(netDown);
    const { ob, clock } = make(send);
    await ob.enqueue({ url: 'http://x/a' });

    await ob.flush(); // attempt 1 at t=1000 -> next at 2000
    expect((await ob.list())[0]).toMatchObject({ attempts: 1, nextAttemptAt: 2_000 });

    clock.t = 1_999;
    expect((await ob.flush()).skipped).toBe(1);
    expect(send).toHaveBeenCalledTimes(1); // still backing off

    clock.t = 2_000;
    await ob.flush(); // attempt 2 -> +2s
    expect((await ob.list())[0]).toMatchObject({ attempts: 2, nextAttemptAt: 4_000 });

    clock.t = 4_000;
    await ob.flush(); // attempt 3 -> +4s
    expect((await ob.list())[0]).toMatchObject({ attempts: 3, nextAttemptAt: 8_000 });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('caps the delay at 30s', async () => {
    const { ob, clock } = make(netDown);
    await ob.enqueue({ url: 'http://x/a' });
    for (let i = 0; i < 10; i++) {
      await ob.flush({ force: true });
      clock.t += 1;
    }
    const [e] = await ob.list();
    expect(e.attempts).toBe(10);
    expect(e.nextAttemptAt - (clock.t - 1)).toBe(30_000);
  });

  it('force ignores backoff (what the policy does on reconnect)', async () => {
    let up = false;
    const { ob } = make(() => (up ? ok() : netDown()));
    await ob.enqueue({ url: 'http://x/a' });
    await ob.flush(); // fails, now backing off
    up = true;
    expect((await ob.flush()).sent).toBe(0); // not due yet
    expect((await ob.flush({ force: true })).sent).toBe(1);
    expect(await ob.pendingCount()).toBe(0);
  });

  it('stops at the first network failure and holds lower-priority entries behind it', async () => {
    const send = vi.fn(netDown);
    const { ob } = make(send);
    await ob.enqueue({ url: 'hi', priority: 9 });
    await ob.enqueue({ url: 'lo', priority: 1 });
    const r = await ob.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ failed: 1, skipped: 1 });
    const list = await ob.list();
    expect(list.map((e) => e.attempts)).toEqual([1, 0]); // 'lo' was not charged an attempt
    expect(list[1].nextAttemptAt).toBe(list[0].nextAttemptAt);
  });

  it('retries 5xx, but keeps (never deletes) a 4xx as rejected', async () => {
    const { ob, clock } = make(async (e) => new Response('', { status: e.url.endsWith('bad') ? 422 : 503 }));
    await ob.enqueue({ url: 'http://x/bad', priority: 9 });
    await ob.enqueue({ url: 'http://x/flaky', priority: 1 });

    const r = await ob.flush();
    expect(r).toMatchObject({ rejected: 1, failed: 1, sent: 0 });
    expect(await ob.pendingCount()).toBe(1); // flaky, still pending
    const all = await ob.list();
    expect(all.find((e) => e.url.endsWith('bad'))).toMatchObject({ status: 'rejected', lastError: 'HTTP 422' });

    clock.t += 60_000;
    await ob.flush();
    expect(all.length).toBe(2); // nothing was lost
    expect((await ob.list()).length).toBe(2);
  });

  it('shares one in-flight flush between concurrent callers (no double sends)', async () => {
    const send = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return new Response('ok');
    });
    const { ob } = make(send);
    await ob.enqueue({ url: 'http://x/a' });
    await Promise.all([ob.flush(), ob.flush(), ob.flush()]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('hasDue reflects backoff', async () => {
    const { ob, clock } = make(netDown);
    expect(await ob.hasDue()).toBe(false);
    await ob.enqueue({ url: 'http://x/a' });
    expect(await ob.hasDue()).toBe(true);
    await ob.flush();
    expect(await ob.hasDue()).toBe(false);
    clock.t += 1_000;
    expect(await ob.hasDue()).toBe(true);
  });
});
