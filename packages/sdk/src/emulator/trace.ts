import type { TraceSample } from '../types.js';

/**
 * Sample in effect at timeline second `t`: the last sample with sample.t <= t
 * (step function, no interpolation). Clamps to the first/last sample.
 * `trace` must be non-empty and sorted by `t`.
 */
export function sampleAt(trace: readonly TraceSample[], t: number): TraceSample {
  if (t <= trace[0].t) return trace[0];
  let lo = 0;
  let hi = trace.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (trace[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return trace[lo];
}
