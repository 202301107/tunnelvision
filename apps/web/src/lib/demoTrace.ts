import ngeohash from 'ngeohash';
import type { TraceSample, ZoneCell } from '@tunnelvision/sdk';
import { bearingDeg, distanceM, type LatLng } from './geo';

/**
 * The three seeded dead zones (same as apps/api seed). Used when the API's /api/zones cannot be
 * reached, and to build the demo trace, so the replay always crosses them.
 */
export const DEMO_ZONES: ZoneCell[] = [
  { geohash: 'tdr1w6g', label: 'Metro underpass', outageRate: 0.8, avgKbps: 42 },
  { geohash: 'tdr1w6t', label: 'Basement P2', outageRate: 0.9, avgKbps: 18 },
  { geohash: 'tdr1w6q', label: 'Lift lobby', outageRate: 0.6, avgKbps: 85 },
];

/** A bike ride in Koramangala: street -> metro underpass -> basement car park -> lift lobby. */
const ROUTE: LatLng[] = [
  { lat: 12.9368, lng: 77.6215 },
  { lat: 12.936, lng: 77.6232 }, // Metro underpass
  { lat: 12.9348, lng: 77.6262 }, // Basement P2
  { lat: 12.9332, lng: 77.6278 }, // Lift lobby
  { lat: 12.9322, lng: 77.629 },
];

const SPEED_MPS = 6;
const LEAD_IN_SEC = 5; // seconds of degradation before a dead cell (RTT climbs, throughput falls)

const NORMAL = { down: 5000, up: 2000, rtt: 55 };

/** Points along the route, one per second at a constant speed. */
function walk(route: readonly LatLng[], speedMps: number): { p: LatLng; heading: number }[] {
  const out: { p: LatLng; heading: number }[] = [];
  let carry = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    const len = distanceM(a, b);
    const heading = bearingDeg(a, b);
    for (let d = carry; d < len; d += speedMps) {
      const f = d / len;
      out.push({ p: { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f }, heading });
      carry = d + speedMps - len;
    }
  }
  return out;
}

/**
 * Deterministic per-second trace for the dev "Trace replay" mode. Dead cells are full outages,
 * the weak cell is slow and lossy, and the seconds before a dead cell degrade gradually (like a
 * real handover or walking into a building), so both the map-based and the probe-based
 * forecasts have something to see.
 */
export function buildDemoTrace(zones: readonly ZoneCell[] = DEMO_ZONES): TraceSample[] {
  const byHash = new Map(zones.map((z) => [z.geohash, z]));
  const isDead = (z?: ZoneCell): boolean => !!z && z.outageRate >= 0.7;
  const points = walk(ROUTE, SPEED_MPS);
  const cells = points.map((pt) => byHash.get(ngeohash.encode(pt.p.lat, pt.p.lng, 7)));

  return points.map((pt, t) => {
    const here = cells[t];
    let ahead = Infinity;
    for (let k = 1; k <= LEAD_IN_SEC && t + k < cells.length; k++) {
      if (isDead(cells[t + k])) {
        ahead = k;
        break;
      }
    }

    let sample = { downKbps: NORMAL.down, upKbps: NORMAL.up, rttMs: NORMAL.rtt, loss: 0 };
    if (isDead(here)) sample = { downKbps: 0, upKbps: 0, rttMs: 0, loss: 1 };
    else if (here) sample = { downKbps: 40, upKbps: 20, rttMs: 450, loss: 0.15 }; // weak, not dead
    else if (ahead <= LEAD_IN_SEC) {
      const f = ahead / (LEAD_IN_SEC + 1); // 1 = far, 0 = at the door
      sample = {
        downKbps: Math.round(NORMAL.down * f),
        upKbps: Math.round(NORMAL.up * f),
        rttMs: Math.round(NORMAL.rtt + (1 - f) * 500),
        loss: Math.round((1 - f) * 8) / 100,
      };
    }
    return {
      t,
      lat: pt.p.lat,
      lng: pt.p.lng,
      speed: SPEED_MPS,
      heading: Math.round(pt.heading),
      ...sample,
      ...(here ? { label: here.label } : {}),
    };
  });
}
