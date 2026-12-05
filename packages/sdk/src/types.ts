/**
 * Shared SDK types. See SPEC.md for the modules that produce/consume them.
 */

/** One per-second sample of a recorded/synthetic trace (see traces/*.json). */
export interface TraceSample {
  /** Seconds since trace start. */
  t: number;
  lat: number;
  lng: number;
  /** Ground speed in metres per second. */
  speed: number;
  /** Compass heading in degrees (0 = north, 90 = east). */
  heading: number;
  /** Downlink throughput in kbps (1 kbps = 1 bit/ms). 0 means full outage. */
  downKbps: number;
  /** Uplink throughput in kbps. */
  upKbps: number;
  /** Round-trip time in ms. */
  rttMs: number;
  /** Packet-loss probability per request, 0..1. */
  loss: number;
  label?: string;
}

/** One probe result recorded by the monitor. */
export interface MonitorSample {
  /** Timeline seconds at which the probe started. */
  t: number;
  /** Time to first byte (response headers), ms. For failed probes: time until failure. */
  rttMs: number;
  /** Measured body throughput in kbps. 0 when the probe failed. */
  kbps: number;
  ok: boolean;
}

/** One cell of the crowd-sourced zone map (geohash precision 7, ~150 m). */
export interface ZoneCell {
  geohash: string;
  label: string;
  /** Fraction of samples in this cell that failed, 0..1. */
  outageRate: number;
  /** Mean throughput observed in this cell, kbps. */
  avgKbps: number;
}

/** Where the device is and where it is going. */
export interface Position {
  lat: number;
  lng: number;
  /** Ground speed, metres per second. */
  speedMps: number;
  /** Compass heading in degrees (0 = north, 90 = east). */
  headingDeg: number;
}

/** Forecaster output (see SPEC.md §forecaster). */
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
  /** Label of the dead zone ahead (or underfoot), when the map says there is one. */
  zoneLabel?: string | null;
}

export type Deadline = 'critical' | 'before-drop' | 'whenever';

/** A request the app wants to make, as seen by the scheduler (see SPEC.md §scheduler). */
export interface BudgetItem {
  id: string;
  kind: 'fetch' | 'upload';
  bytes: number;
  /** Importance, 1..100. */
  value: number;
  deadline: Deadline;
  neededBySec?: number;
}

/** A BudgetItem the app registered with `tv.declare()`: it knows what to fetch. */
export interface DeclaredItem extends BudgetItem {
  /** Absolute, or relative to `apiBase`. */
  url: string;
}

/** Scheduler output. */
export interface Plan<T extends BudgetItem = BudgetItem> {
  /** Items to move before dark, in the order they should be sent (earliest deadline first). */
  chosen: T[];
  /** Everything that did not make the cut, in input order. */
  deferred: T[];
  budgetBytes: number;
  usedBytes: number;
  expectedFinishSec: number;
}

/** Policy state machine (see SPEC.md §policy). */
export type PolicyState = 'NORMAL' | 'PREPARE' | 'DARK' | 'RECOVER';

/**
 * Minimal time source shared by the emulator clock and the monitor, so both can
 * run on the same (possibly sped-up / paused) timeline.
 */
export interface TimeSource {
  /** Current timeline position in seconds. */
  now(): number;
  /** Resolve after `ms` of timeline time; reject with the signal's reason on abort. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}
