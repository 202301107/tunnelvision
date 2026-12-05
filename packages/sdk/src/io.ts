/** Called with every real asynchronous operation the SDK starts (storage, compression, image work). */
export type TrackIo = <T>(op: Promise<T>) => Promise<T>;

const isPromise = (v: unknown): v is Promise<unknown> => typeof (v as { then?: unknown } | null)?.then === 'function';

/**
 * Wrap an object so every promise its methods return is passed to `track`. The Lab's virtual clock
 * uses this to hold time still while a real IndexedDB / Cache Storage call is in flight, so the
 * order of events never depends on how fast the machine is.
 *
 * `skip` lists methods that wait on the (emulated) network, such as an outbox flush: those depend
 * on the virtual clock moving, so counting them as "real work in flight" would stop it for good.
 */
export function trackMethods<T extends object>(target: T, track: TrackIo | undefined, skip: readonly string[] = []): T {
  if (!track) return target;
  return new Proxy(target, {
    get(obj, key, receiver) {
      const value = Reflect.get(obj, key, receiver) as unknown;
      if (typeof value !== 'function' || skip.includes(String(key))) return typeof value === 'function' ? value.bind(obj) : value;
      return (...args: unknown[]): unknown => {
        const out = (value as (...a: unknown[]) => unknown).apply(obj, args);
        return isPromise(out) ? track(out) : out;
      };
    },
  });
}
