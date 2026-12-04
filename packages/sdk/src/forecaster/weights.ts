/**
 * Every tunable number in the forecaster lives here, hand-set (no training data
 * in a 2-day hackathon). Change a number, re-run `npm test -w packages/sdk`.
 */

/**
 * Temporal model: p = sigmoid(bias + Σ weight_i * feature_i).
 *
 * Features are rescaled (see FEATURE_SCALE) so each is roughly 0..3 and the
 * weights are comparable. Calibrated against two anchor cases:
 *   stable link   (rtt 60 ms, flat, no failures, ratio 1)           -> p ≈ 0.06
 *   degrading link (rtt 500 ms, +50 ms/s, 40% failures, ratio 0.3)  -> p ≈ 0.94
 */
export interface TemporalWeights {
  bias: number;
  ewmaRtt: number;
  rttSlope: number;
  failRatio: number;
  kbpsRatio: number;
}

export const TEMPORAL_WEIGHTS: TemporalWeights = {
  /**
   * Intercept. Negative so that a healthy network scores low. It is -1.8 rather
   * than something more extreme because kbpsRatio (below) contributes another
   * -1.2 when the link is at its 30 s average (ratio = 1).
   */
  bias: -1.8,

  /**
   * EWMA of RTT, per 100 ms. +0.35 means a persistently slow link (500 ms)
   * adds 1.75 to the logit, but a merely mediocre one (150 ms) only 0.5. Weak
   * on purpose: plenty of healthy cellular links are slow but stable.
   */
  ewmaRtt: 0.35,

  /**
   * RTT slope over the last 10 s, per 10 ms/s of increase. The strongest
   * early-warning signal: latency climbs before packets start dying
   * (congestion, handover, walking into a building). +50 ms/s adds 2.5.
   * Only rising slopes count; an improving link is not "extra safe".
   */
  rttSlope: 0.5,

  /**
   * Fraction of probes that failed in the last 10 s (0..1). Direct evidence
   * the network is already dying. All probes failing alone gives
   * -1.8 + 3.0 + ... ≈ p 0.8; one failure in five (0.2) adds only 0.6, which
   * is deliberately not enough to cross 0.5 by itself (avoids false alarms).
   */
  failRatio: 3.0,

  /**
   * Throughput now / throughput 30 s average (clamped 0..2). NEGATIVE: a
   * healthy ratio near 1 pulls the logit down by 1.2; a collapse towards 0
   * removes that discount.
   */
  kbpsRatio: -1.2,
};

/** Divisors that put raw features into the units the weights above assume. */
export const FEATURE_SCALE = {
  /** ewmaRtt is divided by this (ms). */
  rttMs: 100,
  /** rttSlope is divided by this (ms per second). */
  slopeMsPerSec: 10,
  /** ewmaRtt is clamped to this before scaling so one 4 s timeout cannot dominate. */
  rttCapMs: 800,
  /** rttSlope is clamped to [0, this] before scaling. */
  slopeCapMsPerSec: 100,
} as const;

/** Per-probe smoothing factor for the RTT EWMA. 0.3 ≈ last ~3 probes (6 s) dominate. */
export const RTT_EWMA_ALPHA = 0.3;

/** Windows, in seconds. */
export const WINDOWS = {
  /** Slope and failure ratio look at this much recent history. */
  recentSec: 10,
  /** kbpsNow is the mean of probes in this window. */
  kbpsNowSec: 6,
  /** kbpsRatio compares kbpsNow against the mean over this window. */
  kbpsAvgSec: 30,
} as const;

/** Probes expected in `recentSec` (monitor default is one per 2 s). Used for confidence. */
export const EXPECTED_PROBES_RECENT = 5;

/** Temporal p is converted to an ETA only when it is above this. */
export const TEMPORAL_ETA_MIN_P = 0.5;

/** Horizon of the forecast in seconds (length of kbpsSeries). */
export const HORIZON_SEC = 30;

/**
 * Spatial and temporal estimates "agree" when both predict a drop and their ETAs
 * are within this many seconds. Agreement -> take the max p. Otherwise blend.
 */
export const AGREE_WITHIN_SEC = 10;

/**
 * Blend weights when the two sources do not agree (sum to 1). Spatial counts for
 * more: it is map-based and knows about a dead zone before any probe suffers.
 * Note this also applies when a zone is ahead but the link is still healthy
 * (temporal quiet), which pulls p down a little: 0.9 zone, p_t 0.06 -> 0.69.
 */
export const BLEND = { spatial: 0.75, temporal: 0.25 } as const;

/**
 * Output smoothing: p is an EWMA of the raw estimate, with a time constant so
 * the behaviour does not depend on how often update() is called. It rises fast
 * (a drop is coming; react) and falls slowly (do not flicker back to NORMAL).
 */
export const SMOOTHING = {
  riseTauSec: 1.5,
  fallTauSec: 5,
} as const;
