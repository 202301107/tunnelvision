import type { Forecast } from '../types.js';

/** Haircut on the forecast: real links under-deliver the average (SPEC.md: 0.7). */
export const SAFETY = 0.7;

export interface BudgetOptions {
  safety?: number;
}

/**
 * ConnectivityBudget: how many bytes can still be moved before the network goes dark.
 *
 *   Σ_{t < etaDarkSec} kbpsSeries[t] * 1000 / 8  *  safety  *  confidence
 *
 * kbps * 1000 / 8 is bytes per second (1 kbps = 125 B/s). `t` counts whole
 * seconds, so a fractional ETA includes the partial second (eta 10.5 -> 11 terms).
 * When no drop is predicted (etaDarkSec === null) the whole forecast horizon counts.
 * Returns a whole number of bytes.
 */
export function budget(
  forecast: Pick<Forecast, 'kbpsSeries' | 'etaDarkSec' | 'confidence'>,
  opts: BudgetOptions = {}
): number {
  const { kbpsSeries, etaDarkSec } = forecast;
  const safety = opts.safety ?? SAFETY;
  const confidence = Math.min(1, Math.max(0, forecast.confidence));

  const seconds =
    etaDarkSec === null ? kbpsSeries.length : Math.min(kbpsSeries.length, Math.ceil(etaDarkSec));

  let bytes = 0;
  for (let t = 0; t < seconds; t++) bytes += (Math.max(0, kbpsSeries[t]) * 1000) / 8;

  return Math.round(bytes * safety * confidence);
}
