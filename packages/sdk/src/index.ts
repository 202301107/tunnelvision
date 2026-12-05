/**
 * @tunnelvision/sdk — predictive, network-aware request scheduling.
 *
 * See SPEC.md for the full design. Modules land incrementally; implemented so far:
 * shared types, emulator, monitor, forecaster, budget, scheduler, outbox, cache, policy, tv.
 */

export const SDK_VERSION = '0.0.0';

export * from './types.js';
export * from './emulator/index.js';
export * from './monitor/index.js';
export * from './forecaster/index.js';
export * from './budget/index.js';
export * from './scheduler/index.js';
export * from './outbox/index.js';
export * from './cache/index.js';
export * from './policy/index.js';
export { createTunnelvision } from './tv.js';
export type { TrackIo } from './io.js';
export type * from './tv-types.js';

/** Placeholder greeting so the minimal build has something runnable. */
export function hello(): string {
  return `@tunnelvision/sdk v${SDK_VERSION}`;
}
