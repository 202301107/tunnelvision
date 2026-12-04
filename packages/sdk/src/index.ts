/**
 * @tunnelvision/sdk — predictive, network-aware request scheduling.
 *
 * See SPEC.md for the full design. This entrypoint currently exposes the
 * package version and placeholder types; modules (emulator, monitor,
 * forecaster, budget, scheduler, outbox, policy, tv) land incrementally.
 */

export const SDK_VERSION = '0.0.0';

/** Forecast emitted by the forecaster module (see SPEC.md §forecaster). */
export interface Forecast {
  /** Probability of a connectivity drop within 15s, 0..1. */
  pDrop15s: number;
  /** Estimated seconds until the network goes dark, or null if none predicted. */
  etaDarkSec: number | null;
  /** Current measured throughput in kbps. */
  kbpsNow: number;
  /** Per-second throughput forecast, length 30. */
  kbpsSeries: number[];
  /** Forecast confidence, 0..1. */
  confidence: number;
  /** Human-readable reasons, e.g. "Weak zone 'Basement P2' in 14s". */
  reasons: string[];
}

/** Placeholder greeting so the minimal build has something runnable. */
export function hello(): string {
  return `@tunnelvision/sdk v${SDK_VERSION}`;
}
