import type { MonitorSample } from '../types.js';
import {
  FEATURE_SCALE,
  RTT_EWMA_ALPHA,
  TEMPORAL_WEIGHTS,
  WINDOWS,
  type TemporalWeights,
} from './weights.js';

export interface TemporalFeatures {
  /** EWMA of RTT over successful probes, ms. */
  ewmaRtt: number;
  /** Least-squares RTT slope over the last 10 s, ms per second. */
  rttSlope10s: number;
  /** Failed probes / all probes in the last 10 s, 0..1. */
  failRatio10s: number;
  /** kbps now (last ~6 s) / kbps 30 s average, clamped 0..2. 1 when there is no history. */
  kbpsRatio: number;
  /** Mean kbps of the last ~6 s of probes (failed count as 0). */
  kbpsNow: number;
  /** Probes seen in the last 10 s. */
  recentCount: number;
}

const mean = (xs: readonly number[]): number =>
  xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;

function slope(points: readonly { t: number; v: number }[]): number {
  if (points.length < 3) return 0;
  const mt = mean(points.map((p) => p.t));
  const mv = mean(points.map((p) => p.v));
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.t - mt) * (p.v - mv);
    den += (p.t - mt) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

/** Turn the monitor's ring buffer into the four model features (plus kbpsNow). */
export function temporalFeatures(
  samples: readonly MonitorSample[],
  nowSec: number
): TemporalFeatures {
  const known = samples.filter((s) => s.t <= nowSec).sort((a, b) => a.t - b.t);
  const within = (sec: number): MonitorSample[] => known.filter((s) => s.t > nowSec - sec);

  let ewmaRtt = 0;
  let seeded = false;
  for (const s of known) {
    if (!s.ok) continue;
    ewmaRtt = seeded ? RTT_EWMA_ALPHA * s.rttMs + (1 - RTT_EWMA_ALPHA) * ewmaRtt : s.rttMs;
    seeded = true;
  }

  const recent = within(WINDOWS.recentSec);
  const rttSlope10s = slope(recent.filter((s) => s.ok).map((s) => ({ t: s.t, v: s.rttMs })));
  const failRatio10s =
    recent.length === 0 ? 0 : recent.filter((s) => !s.ok).length / recent.length;

  const kbpsNow = mean(within(WINDOWS.kbpsNowSec).map((s) => s.kbps));
  const avgWindow = within(WINDOWS.kbpsAvgSec);
  const kbpsAvg = mean(avgWindow.map((s) => s.kbps));
  // No probes at all = no information (neutral 1). Probes that all delivered
  // nothing = a dead link (0), NOT neutral: otherwise a link that has been dead
  // since the window began would get the "healthy throughput" discount.
  const kbpsRatio =
    avgWindow.length === 0 ? 1 : kbpsAvg > 0 ? Math.min(2, Math.max(0, kbpsNow / kbpsAvg)) : 0;

  return { ewmaRtt, rttSlope10s, failRatio10s, kbpsRatio, kbpsNow, recentCount: recent.length };
}

export const logistic = (z: number): number => 1 / (1 + Math.exp(-z));

/** Logistic model over the features, using weights.ts. Returns P(drop within 15 s) from probes alone. */
export function temporalProbability(
  f: TemporalFeatures,
  w: TemporalWeights = TEMPORAL_WEIGHTS
): number {
  const rtt = Math.min(f.ewmaRtt, FEATURE_SCALE.rttCapMs) / FEATURE_SCALE.rttMs;
  const rise =
    Math.min(Math.max(f.rttSlope10s, 0), FEATURE_SCALE.slopeCapMsPerSec) /
    FEATURE_SCALE.slopeMsPerSec;
  const z =
    w.bias + w.ewmaRtt * rtt + w.rttSlope * rise + w.failRatio * f.failRatio10s + w.kbpsRatio * f.kbpsRatio;
  return logistic(z);
}
