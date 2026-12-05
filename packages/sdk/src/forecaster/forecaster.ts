import type { Forecast, MonitorSample, Position, ZoneCell } from '../types.js';
import {
  indexZones,
  projectKbps,
  spatialLookahead,
  type SpatialHit,
  type ZoneIndex,
} from './spatial.js';
import { temporalFeatures, temporalProbability, type TemporalFeatures } from './temporal.js';
import {
  AGREE_WITHIN_SEC,
  BLEND,
  EXPECTED_PROBES_RECENT,
  HORIZON_SEC,
  SMOOTHING,
  TEMPORAL_ETA_MIN_P,
} from './weights.js';

export interface ForecastInput {
  /** Timeline seconds, same axis as `samples[].t`. */
  nowSec: number;
  /** The monitor's ring buffer. */
  samples: readonly MonitorSample[];
  /** Omit when position is unknown (no GPS): only the temporal model runs. */
  position?: Position;
}

export interface Forecaster {
  /** Call on every new probe (or once a second); output is time-smoothed. */
  update(input: ForecastInput): Forecast;
  /** Replace the zone map (e.g. after refetching /api/zones). */
  setZones(zones: readonly ZoneCell[]): void;
  /** Forget smoothing state (e.g. when the Lab seeks the trace). */
  reset(): void;
}

export interface ForecasterOptions {
  zones?: readonly ZoneCell[];
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/**
 * Temporal evidence is a probability over a 15 s horizon, so it maps to an ETA
 * linearly: p = 0.5 -> 15 s (the median), p -> 1 -> now, p <= 0.5 -> no ETA.
 */
function temporalEta(pTemporal: number): number | null {
  return pTemporal > TEMPORAL_ETA_MIN_P ? HORIZON_SEC * (1 - pTemporal) : null;
}

function combine(
  spatial: SpatialHit | null,
  pTemporal: number,
  etaTemporal: number | null
): { p: number; eta: number | null; agree: boolean } {
  // No map evidence: the probes are all we have (this is how an unmapped dead
  // zone gets caught). "Nothing ahead on the map" is absence of data, not proof.
  if (!spatial) return { p: pTemporal, eta: etaTemporal, agree: false };

  const etas = [spatial.etaDarkSec, ...(etaTemporal === null ? [] : [etaTemporal])];
  const eta = Math.min(...etas);

  const agree = etaTemporal !== null && Math.abs(spatial.etaDarkSec - etaTemporal) <= AGREE_WITHIN_SEC;
  const p = agree
    ? Math.max(spatial.pDrop, pTemporal)
    : BLEND.spatial * spatial.pDrop + BLEND.temporal * pTemporal;
  return { p, eta, agree };
}

function explain(spatial: SpatialHit | null, f: TemporalFeatures): string[] {
  const reasons: string[] = [];
  if (spatial) {
    const name = spatial.zone.label || spatial.zone.geohash;
    reasons.push(
      spatial.etaDarkSec < 0.5
        ? `In weak zone '${name}' now`
        : `Weak zone '${name}' in ${Math.round(spatial.etaDarkSec)}s`
    );
  }
  if (f.failRatio10s >= 0.2) {
    reasons.push(`${Math.round(f.failRatio10s * 100)}% of probes failing in the last 10s`);
  }
  if (f.rttSlope10s >= 10) {
    reasons.push(
      `RTT rising +${Math.round(f.rttSlope10s)} ms/s (now ${Math.round(f.ewmaRtt)} ms)`
    );
  }
  if (f.kbpsRatio < 0.6) {
    reasons.push(`Throughput down ${Math.round((1 - f.kbpsRatio) * 100)}% vs 30s average`);
  }
  if (reasons.length === 0) {
    reasons.push(f.recentCount === 0 ? 'Waiting for probe data' : 'Network stable');
  }
  return reasons;
}

export function createForecaster(opts: ForecasterOptions = {}): Forecaster {
  let index: ZoneIndex = indexZones(opts.zones ?? []);
  let prevP: number | undefined;
  let prevT: number | undefined;

  /** EWMA with a time constant, so behaviour is independent of the call rate. */
  function smooth(raw: number, nowSec: number): number {
    if (prevP === undefined || prevT === undefined) return raw;
    const dt = Math.max(0, nowSec - prevT);
    const tau = raw > prevP ? SMOOTHING.riseTauSec : SMOOTHING.fallTauSec;
    const alpha = 1 - Math.exp(-dt / tau);
    return prevP + alpha * (raw - prevP);
  }

  return {
    setZones(zones) {
      index = indexZones(zones);
    },

    reset() {
      prevP = undefined;
      prevT = undefined;
    },

    update({ nowSec, samples, position }) {
      const features = temporalFeatures(samples, nowSec);
      const pTemporal = temporalProbability(features);
      const etaT = temporalEta(pTemporal);
      const spatial = position ? spatialLookahead(index, position) : null;

      const { p: rawP, eta, agree } = combine(spatial, pTemporal, etaT);
      const pDrop15s = clamp01(smooth(clamp01(rawP), nowSec));
      prevP = pDrop15s;
      prevT = nowSec;

      // Confidence: how much real evidence backs this forecast. Probe coverage
      // (are we hearing from the network?) or map evidence (a known-bad cell),
      // whichever is stronger; a small bonus when both sources agree.
      const coverage = clamp01(features.recentCount / EXPECTED_PROBES_RECENT);
      const spatialConfidence = spatial ? 0.5 + 0.5 * spatial.risk : 0;
      const confidence = clamp01(Math.max(coverage, spatialConfidence) + (agree ? 0.1 : 0));

      // Per-second throughput along the path; everything from the ETA on is dark.
      const kbpsSeries = projectKbps(index, position, features.kbpsNow).map((kbps, t) =>
        eta !== null && t >= eta ? 0 : kbps
      );

      return {
        pDrop15s,
        etaDarkSec: eta,
        kbpsNow: features.kbpsNow,
        kbpsSeries,
        confidence,
        reasons: explain(spatial, features),
        zoneLabel: spatial ? spatial.zone.label || spatial.zone.geohash : null,
      };
    },
  };
}
