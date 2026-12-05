/**
 * Reproducible synthetic traces for the Lab and the Rider app's "Trace replay".
 *
 *   npm run gen:traces            (writes traces/blr-basement-run.json and traces/blr-metro-commute.json)
 *
 * A trace is described by two small tables, so changing a number here and re-running is all it
 * takes to get a different (but deterministic) file:
 *
 *   waypoints  time-stamped positions; the rider moves in straight lines between them
 *   segments   what the network does when: good | degrade | outage | recover | weak
 *
 * A segment may name the seeded dead-zone cell (geohash7) the rider must be inside for its whole
 * duration. The generator checks that and exits non-zero if the geometry and the timing disagree,
 * so a trace can never claim an outage in a place the zone map does not know about.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ngeohash from 'ngeohash';
import type { TraceSample } from '../packages/sdk/src/types.js';

// ---------------------------------------------------------------------------- the seeded cells
// Same cells as apps/api/scripts/seed.ts and apps/web/src/lib/demoTrace.ts.
export const ZONE = {
  basementP2: 'tdr1w6t',
  metroUnderpass: 'tdr1w6g',
  liftLobby: 'tdr1w6q',
} as const;

// ---------------------------------------------------------------------------- spec types
export interface Waypoint {
  t: number;
  lat: number;
  lng: number;
}

export type Kind = 'good' | 'degrade' | 'outage' | 'recover' | 'weak';

export interface Segment {
  /** First second (inclusive). */
  from: number;
  /** End second (exclusive). */
  to: number;
  kind: Kind;
  label: string;
  /** geohash7 the rider must be inside for every second of this segment. */
  zone?: string;
}

export interface TraceSpec {
  file: string;
  seed: number;
  /** Number of one-second samples (t = 0 .. durationSec - 1). */
  durationSec: number;
  waypoints: Waypoint[];
  segments: Segment[];
}

// ---------------------------------------------------------------------------- network model
const GOOD = { down: [8000, 20000], up: [2000, 6000], rtt: [40, 80] } as const; // good 4G
const DEGRADED = { down: 300, up: 80, rtt: 600, loss: 0.1 } as const; // the ramp: RTT 600 ms, 10% loss
const WEAK = { down: [100, 400], up: [30, 120], rtt: [300, 500], loss: [0.05, 0.15] } as const;
const WAKING = { down: 500, up: 120, rtt: 420, loss: 0.07 } as const; // the first seconds after an outage

interface Net {
  down: number;
  up: number;
  rtt: number;
  loss: number;
}

/** mulberry32: a tiny seeded PRNG, so the same spec always yields the same bytes. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lerp = (a: number, b: number, u: number): number => a + (b - a) * u;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const mix = (a: Net, b: Net, u: number): Net => ({
  down: lerp(a.down, b.down, u),
  up: lerp(a.up, b.up, u),
  rtt: lerp(a.rtt, b.rtt, u),
  loss: lerp(a.loss, b.loss, u),
});

// ---------------------------------------------------------------------------- geometry
const M_PER_DEG = 111_195;

function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dy = (b.lat - a.lat) * M_PER_DEG;
  const dx = (b.lng - a.lng) * M_PER_DEG * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

function bearingDeg(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number): number => (d * Math.PI) / 180;
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x =
    Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}

/** Position at second `t`: straight lines between the time-stamped waypoints. */
function positionAt(wps: readonly Waypoint[], t: number): { lat: number; lng: number } {
  if (t <= wps[0].t) return wps[0];
  for (let i = 1; i < wps.length; i++) {
    if (t <= wps[i].t) {
      const a = wps[i - 1];
      const b = wps[i];
      const u = (t - a.t) / (b.t - a.t);
      return { lat: lerp(a.lat, b.lat, u), lng: lerp(a.lng, b.lng, u) };
    }
  }
  return wps[wps.length - 1];
}

// ---------------------------------------------------------------------------- generator
function validate(spec: TraceSpec): void {
  const { waypoints: w, segments: s } = spec;
  const fail = (msg: string): never => {
    throw new Error(`${spec.file}: ${msg}`);
  };
  if (w[0].t !== 0) fail('first waypoint must be at t=0');
  if (w[w.length - 1].t < spec.durationSec - 1) fail('waypoints must reach the last sample');
  for (let i = 1; i < w.length; i++) if (w[i].t <= w[i - 1].t) fail('waypoint times must increase');
  if (s[0].from !== 0) fail('segments must start at t=0');
  if (s[s.length - 1].to !== spec.durationSec) fail('segments must end at durationSec');
  for (let i = 1; i < s.length; i++) if (s[i].from !== s[i - 1].to) fail(`gap or overlap before "${s[i].label}"`);
}

export function generate(spec: TraceSpec): TraceSample[] {
  validate(spec);
  const rand = rng(spec.seed);
  const wander = (w: number): number => clamp01(w + (rand() - 0.5) * 0.35);
  let w1 = rand();
  let w2 = rand();
  let w3 = rand();
  let last: Net = { down: lerp(GOOD.down[0], GOOD.down[1], w1), up: 4000, rtt: 60, loss: 0 };
  let segStart: Net = last;
  let segIndex = -1;

  const out: TraceSample[] = [];
  for (let t = 0; t < spec.durationSec; t++) {
    w1 = wander(w1);
    w2 = wander(w2);
    w3 = wander(w3);
    const idx = spec.segments.findIndex((s) => t >= s.from && t < s.to);
    const seg = spec.segments[idx];
    if (idx !== segIndex) {
      segIndex = idx;
      segStart = last; // ramps start from wherever the previous second ended
    }
    const u = seg.to - seg.from > 1 ? (t - seg.from) / (seg.to - seg.from - 1) : 1;
    const goodNow: Net = {
      down: lerp(GOOD.down[0], GOOD.down[1], w1),
      up: lerp(GOOD.up[0], GOOD.up[1], clamp01(0.7 * w1 + 0.3 * w3)),
      rtt: lerp(GOOD.rtt[0], GOOD.rtt[1], w2),
      loss: 0,
    };

    let net: Net;
    switch (seg.kind) {
      case 'good':
        net = goodNow;
        break;
      case 'degrade': {
        // Throughput falls and RTT climbs towards 600 ms / 10% loss; RTT lags the throughput.
        const f = u * u;
        net = mix(segStart, DEGRADED, f);
        net.rtt = lerp(segStart.rtt, DEGRADED.rtt, Math.pow(u, 1.4)) * (1 + (rand() - 0.5) * 0.06);
        net.down *= 1 + (rand() - 0.5) * 0.1;
        break;
      }
      case 'outage':
        net = { down: 0, up: 0, rtt: 0, loss: 1 }; // same convention as the built-in demo trace
        break;
      case 'recover':
        // The radio is slow to come back: start weak, ease up to whatever "good" is right now.
        net = mix(WAKING, goodNow, 1 - Math.pow(1 - u, 2));
        break;
      case 'weak':
        net = {
          down: lerp(WEAK.down[0], WEAK.down[1], w1),
          up: lerp(WEAK.up[0], WEAK.up[1], w1),
          rtt: lerp(WEAK.rtt[0], WEAK.rtt[1], w2),
          loss: lerp(WEAK.loss[0], WEAK.loss[1], w3),
        };
        break;
    }
    last = net;

    const here = positionAt(spec.waypoints, t);
    const ahead = positionAt(spec.waypoints, Math.min(t + 1, spec.durationSec - 1));
    const behind = positionAt(spec.waypoints, Math.max(t - 1, 0));
    const [p, q] = t < spec.durationSec - 1 ? [here, ahead] : [behind, here];

    const sample: TraceSample = {
      t,
      lat: Math.round(here.lat * 1e6) / 1e6,
      lng: Math.round(here.lng * 1e6) / 1e6,
      speed: Math.round(distanceM(p, q) * 10) / 10,
      heading: Math.round(bearingDeg(p, q)),
      downKbps: Math.round(net.down),
      upKbps: Math.round(net.up),
      rttMs: Math.round(net.rtt),
      loss: Math.round(net.loss * 100) / 100,
      label: seg.label,
    };
    out.push(sample);
  }

  // The geometry must back up every zone claim.
  for (const seg of spec.segments) {
    if (!seg.zone) continue;
    for (let t = seg.from; t < seg.to; t++) {
      const cell = ngeohash.encode(out[t].lat, out[t].lng, 7);
      if (cell !== seg.zone) {
        throw new Error(`${spec.file}: t=${t} ("${seg.label}") is in ${cell}, expected ${seg.zone}. Adjust the waypoints.`);
      }
    }
  }
  return out;
}

function formatTrace(samples: readonly TraceSample[]): string {
  const line = (s: TraceSample): string =>
    '  { ' + Object.entries(s).map(([k, v]) => `"${k}": ${JSON.stringify(v)}`).join(', ') + ' }';
  return `[\n${samples.map(line).join(',\n')}\n]\n`;
}

// ---------------------------------------------------------------------------- the traces
/**
 * blr-basement-run (180 s): the demo story. Good 4G on the street, a ramp down into the car park
 * (RTT climbs to 600 ms, 10% loss), 35 s of full outage in Basement P2, recovery, then a short
 * weak stretch through the Metro underpass.
 */
export const BASEMENT_RUN: TraceSpec = {
  file: 'blr-basement-run.json',
  seed: 20240607,
  durationSec: 180,
  waypoints: [
    { t: 0, lat: 12.9343, lng: 77.6312 }, // street, east of the car park
    { t: 60, lat: 12.9343, lng: 77.6272 }, // top of the ramp (rider slows)
    { t: 69, lat: 12.9343, lng: 77.62667 }, // at the east edge of the P2 cell
    { t: 105, lat: 12.9345, lng: 77.62525 }, // just past the west edge: 35 s inside the cell
    { t: 139, lat: 12.93565, lng: 77.62392 }, // at the east edge of the Metro underpass cell
    { t: 161, lat: 12.9357, lng: 77.6225 }, // just past its west edge
    { t: 179, lat: 12.9359, lng: 77.6211 },
  ],
  segments: [
    { from: 0, to: 60, kind: 'good', label: 'Street' },
    { from: 60, to: 70, kind: 'degrade', label: 'Ramp to P2' },
    { from: 70, to: 105, kind: 'outage', label: 'Basement P2', zone: ZONE.basementP2 },
    { from: 105, to: 115, kind: 'recover', label: 'P2 exit ramp' },
    { from: 115, to: 140, kind: 'good', label: 'Street' },
    { from: 140, to: 160, kind: 'weak', label: 'Metro underpass', zone: ZONE.metroUnderpass },
    { from: 160, to: 166, kind: 'recover', label: 'Underpass exit' },
    { from: 166, to: 180, kind: 'good', label: 'Street' },
  ],
};

/**
 * blr-metro-commute (240 s): two outages. The Metro underpass, a long stretch of road, then the
 * Basement P2 car park, and a weak patch in the Lift lobby on the way out.
 */
export const METRO_COMMUTE: TraceSpec = {
  file: 'blr-metro-commute.json',
  seed: 20240608,
  durationSec: 240,
  waypoints: [
    { t: 0, lat: 12.93578, lng: 77.61935 }, // approaching the metro from the west
    { t: 57, lat: 12.93575, lng: 77.62248 }, // at the west edge of the underpass cell
    { t: 83, lat: 12.93575, lng: 77.62395 }, // just out of its east edge: 25 s inside
    { t: 120, lat: 12.9369, lng: 77.6256 }, // swing round the block
    { t: 157, lat: 12.93507, lng: 77.626 }, // at the north edge of the P2 cell
    { t: 188, lat: 12.93361, lng: 77.6261 }, // just out of its south edge: 30 s inside
    { t: 199, lat: 12.93352, lng: 77.6266 }, // at the west edge of the Lift lobby cell
    { t: 224, lat: 12.93262, lng: 77.62807 }, // just out of its east edge
    { t: 239, lat: 12.9324, lng: 77.6288 },
  ],
  segments: [
    { from: 0, to: 50, kind: 'good', label: 'Metro station road' },
    { from: 50, to: 58, kind: 'degrade', label: 'Underpass approach' },
    { from: 58, to: 83, kind: 'outage', label: 'Metro underpass', zone: ZONE.metroUnderpass },
    { from: 83, to: 93, kind: 'recover', label: 'Underpass exit' },
    { from: 93, to: 150, kind: 'good', label: 'Koramangala road' },
    { from: 150, to: 158, kind: 'degrade', label: 'Ramp to P2' },
    { from: 158, to: 188, kind: 'outage', label: 'Basement P2', zone: ZONE.basementP2 },
    { from: 188, to: 200, kind: 'recover', label: 'P2 exit ramp' },
    { from: 200, to: 224, kind: 'weak', label: 'Lift lobby', zone: ZONE.liftLobby },
    { from: 224, to: 230, kind: 'recover', label: 'Lobby exit' },
    { from: 230, to: 240, kind: 'good', label: 'Street' },
  ],
};

export const SPECS: readonly TraceSpec[] = [BASEMENT_RUN, METRO_COMMUTE];

function main(): void {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../traces');
  mkdirSync(dir, { recursive: true });
  for (const spec of SPECS) {
    const samples = generate(spec);
    writeFileSync(resolve(dir, spec.file), formatTrace(samples), 'utf8');
    const dead = samples.filter((s) => s.downKbps === 0).length;
    console.log(`traces/${spec.file}: ${samples.length} s, ${dead} s of outage`);
  }
}

// Run only when executed directly (the web tests import `generate`).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
