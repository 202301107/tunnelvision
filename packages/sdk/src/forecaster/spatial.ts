import ngeohash from 'ngeohash';
import type { Position, ZoneCell } from '../types.js';
import { HORIZON_SEC } from './weights.js';
import { destinationPoint } from './geo.js';

/** Distance between path samples, metres (SPEC.md: every 25 m). */
export const PATH_STEP_M = 25;
export const GEOHASH_PRECISION = 7;

/** A cell is "dark" when more than half of samples failed... */
export const DARK_OUTAGE_RATE = 0.5;
/** ...or it is slower than this. */
export const DARK_AVG_KBPS = 64;

export type ZoneIndex = ReadonlyMap<string, ZoneCell>;

export interface SpatialHit {
  zone: ZoneCell;
  /** Seconds until the device enters the dark cell (distance / speed). */
  etaDarkSec: number;
  distanceM: number;
  /** P(drop within 15 s) implied by the map alone, 0..1. */
  pDrop: number;
  /** How bad the cell is, 0.5..1. */
  risk: number;
}

export function indexZones(zones: readonly ZoneCell[]): ZoneIndex {
  return new Map(zones.map((z) => [z.geohash.toLowerCase(), z]));
}

export function isDarkZone(z: ZoneCell): boolean {
  return z.outageRate > DARK_OUTAGE_RATE || z.avgKbps < DARK_AVG_KBPS;
}

/**
 * How likely a device crossing this cell loses connectivity. A qualifying cell
 * is at least a coin flip (0.5); it grows with the outage rate and with how far
 * below 64 kbps the cell's average is.
 */
export function zoneRisk(z: ZoneCell): number {
  const slow = Math.min(1, Math.max(0, 1 - z.avgKbps / DARK_AVG_KBPS));
  return Math.min(1, Math.max(0.5, z.outageRate, slow));
}

function cellAt(index: ZoneIndex, lat: number, lng: number): ZoneCell | undefined {
  return index.get(ngeohash.encode(lat, lng, GEOHASH_PRECISION));
}

/**
 * Walk from `pos` along its heading, one sample every 25 m, for up to 30 s of
 * travel at the current speed. The first dark cell hit gives the ETA.
 *
 * 25 m at walking speed is 5 s, which is far too coarse for an ETA, so once a
 * step lands inside a dark cell we bisect back towards the previous step to
 * find where the cell boundary actually is (to < 1 m).
 */
export function spatialLookahead(index: ZoneIndex, pos: Position): SpatialHit | null {
  if (index.size === 0) return null;

  const speed = Math.max(0, pos.speedMps);
  const maxDistance = speed * HORIZON_SEC;
  const steps = Math.floor(maxDistance / PATH_STEP_M);

  for (let k = 0; k <= steps; k++) {
    const d = k * PATH_STEP_M;
    const p = destinationPoint(pos.lat, pos.lng, pos.headingDeg, d);
    const zone = cellAt(index, p.lat, p.lng);
    if (!zone || !isDarkZone(zone)) continue;

    let entry = d;
    if (k > 0) {
      let lo = d - PATH_STEP_M; // known not inside this cell
      let hi = d; // known inside
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) / 2;
        const m = destinationPoint(pos.lat, pos.lng, pos.headingDeg, mid);
        if (cellAt(index, m.lat, m.lng) === zone) hi = mid;
        else lo = mid;
      }
      entry = hi;
    }

    const etaDarkSec = speed > 0 ? entry / speed : 0;
    const risk = zoneRisk(zone);
    // Full strength inside 15 s, fading to half strength at the 30 s horizon.
    const horizonFactor = etaDarkSec <= 15 ? 1 : Math.max(0, 1 - (etaDarkSec - 15) / 30);
    return { zone, etaDarkSec, distanceM: entry, pDrop: Math.min(1, risk * horizonFactor), risk };
  }
  return null;
}

/**
 * Per-second throughput expected along the projected path: `baseKbps` on open
 * road, 0 inside a dark cell, capped at the cell average inside a merely weak one.
 */
export function projectKbps(index: ZoneIndex, pos: Position | undefined, baseKbps: number): number[] {
  const series: number[] = [];
  for (let t = 0; t < HORIZON_SEC; t++) {
    let kbps = baseKbps;
    if (pos && index.size > 0) {
      const p = destinationPoint(pos.lat, pos.lng, pos.headingDeg, Math.max(0, pos.speedMps) * t);
      const zone = cellAt(index, p.lat, p.lng);
      if (zone) kbps = isDarkZone(zone) ? 0 : Math.min(baseKbps, zone.avgKbps);
    }
    series.push(kbps);
  }
  return series;
}
