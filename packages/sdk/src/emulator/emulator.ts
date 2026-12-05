import type { TraceSample } from '../types.js';
import { estimateBodyBytes } from './body-bytes.js';
import { createClock, type Clock } from './clock.js';
import { createRng } from './rng.js';
import { sampleAt } from './trace.js';

/** `RequestInit` plus an optional size hint for responses that carry no Content-Length. */
export type EmulatedRequestInit = RequestInit & { bytesHint?: number };

export interface EmulatorOptions {
  /** Seed for the loss RNG. Same seed + same request order = same failures. Default 1. */
  seed?: number;
  /**
   * Timeline clock. Pass ONE clock to every emulator in the Lab so all clients
   * replay the same trace in lockstep. Omit to get a private clock.
   */
  clock?: Clock;
  /** The real fetch being shaped. Defaults to globalThis.fetch. */
  baseFetch?: typeof fetch;
  /** How long a dead connection hangs before failing. Default 5000 (timeline ms). */
  outageTimeoutMs?: number;
}

export interface Emulator {
  fetch: typeof fetch;
  clock: Clock;
  /** The trace sample in effect right now (at clock.now()). */
  currentSample(): TraceSample;
}

const MAX_CHUNKS = 10;
/**
 * Streaming is split into chunks only so a long download can feel conditions change part-way.
 * Chunks shorter than this are pointless and harmful: timers have ~1-15 ms granularity, so many
 * tiny sleeps over-run and make fast links look slow (a 33 ms probe measured at 1/10th speed).
 */
const MIN_CHUNK_MS = 250;
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

const networkError = (): TypeError => new TypeError('NetworkError');

function declaredLength(res: Response): number | undefined {
  const raw = res.headers.get('content-length');
  if (raw === null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * Wrap `fetch` so requests behave as if they ran over the trace's network:
 *
 *   1. wait rttMs                       (response headers arrive here)
 *   2. upload body: bytes*8/upKbps ms   (before the real request is sent)
 *   3. stream body: bytes*8/downKbps ms (paced in up to 10 chunks, re-reading the
 *      current sample each chunk, so a conditions change mid-download is felt)
 *
 * kbps is kilobits/second, i.e. exactly bits per millisecond, so ms = bits / kbps.
 * Response size = Content-Length, else `bytesHint`, else the measured body length.
 *
 * Failures are `TypeError('NetworkError')`:
 *   - outage (downKbps == 0): hangs `outageTimeoutMs` first, like a dead socket;
 *   - loss: one seeded draw per request, fails after the RTT.
 */
export function createEmulator(trace: readonly TraceSample[], opts: EmulatorOptions = {}): Emulator {
  if (trace.length === 0) throw new RangeError('trace must contain at least one sample');

  const samples = [...trace].sort((a, b) => a.t - b.t);
  const clock = opts.clock ?? createClock();
  const rng = createRng(opts.seed ?? 1);
  const baseFetch: typeof fetch = opts.baseFetch ?? ((input, init) => globalThis.fetch(input, init));
  const outageTimeoutMs = opts.outageTimeoutMs ?? 5000;

  const currentSample = (): TraceSample => sampleAt(samples, clock.now());

  async function paceResponse(
    res: Response,
    bytesHint: number | undefined,
    signal: AbortSignal | undefined
  ): Promise<Response> {
    if (NULL_BODY_STATUS.has(res.status)) return res;

    const data = new Uint8Array(await res.arrayBuffer());
    const bytes = declaredLength(res) ?? bytesHint ?? data.byteLength;
    const startKbps = currentSample().downKbps;
    const streamMs = startKbps > 0 ? (bytes * 8) / startKbps : 0;
    const chunks = Math.max(1, Math.min(MAX_CHUNKS, data.byteLength, Math.round(streamMs / MIN_CHUNK_MS)));
    const chunkSize = Math.ceil(data.byteLength / chunks);
    const accountedPerChunk = bytes / chunks;
    let index = 0;

    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const s = currentSample();
        if (s.downKbps <= 0) {
          await clock.sleep(outageTimeoutMs, signal);
          throw networkError();
        }
        await clock.sleep((accountedPerChunk * 8) / s.downKbps, signal);
        const slice = data.subarray(index * chunkSize, (index + 1) * chunkSize);
        index++;
        if (slice.byteLength > 0) controller.enqueue(slice);
        if (index >= chunks) controller.close();
      },
    });

    // We hand back already-decoded bytes, so the original encoding/length no longer apply.
    const headers = new Headers(res.headers);
    headers.delete('content-encoding');
    headers.set('content-length', String(data.byteLength));
    return new Response(body, { status: res.status, statusText: res.statusText, headers });
  }

  async function emulatedFetch(
    input: RequestInfo | URL,
    init?: EmulatedRequestInit
  ): Promise<Response> {
    const { bytesHint, ...rest } = init ?? {};
    const signal = rest.signal ?? (input instanceof Request ? input.signal : undefined);

    // Draw synchronously so the n-th call always consumes the n-th random number.
    const roll = rng();
    const start = currentSample();
    const uploadBytes = estimateBodyBytes(rest.body);

    const dead = start.downKbps <= 0 || (uploadBytes > 0 && start.upKbps <= 0);
    if (dead) {
      await clock.sleep(outageTimeoutMs, signal);
      throw networkError();
    }

    await clock.sleep(start.rttMs, signal);
    if (roll < start.loss) throw networkError();

    if (uploadBytes > 0) await clock.sleep((uploadBytes * 8) / start.upKbps, signal);

    const res = await baseFetch(input, rest);
    return paceResponse(res, bytesHint, signal ?? undefined);
  }

  return { fetch: emulatedFetch, clock, currentSample };
}
