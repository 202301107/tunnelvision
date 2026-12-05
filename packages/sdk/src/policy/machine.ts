import type { Forecast, PolicyState } from '../types.js';

export type Link = 'up' | 'down';

export interface MachineInput {
  forecast: Pick<Forecast, 'pDrop15s' | 'etaDarkSec'>;
  /** Is the network reachable right now (as measured by probes)? */
  link: Link;
  /** RECOVER only: the outbox has been flushed and deferred items resumed. */
  recoveryDone: boolean;
}

/** Enter PREPARE: a drop is likely within 15 s, or the map says we reach a dead zone within 30 s. */
export function shouldPrepare(f: MachineInput['forecast']): boolean {
  return f.pDrop15s > 0.5 || (f.etaDarkSec !== null && f.etaDarkSec < 30);
}

/**
 * Leave PREPARE for NORMAL (false alarm). Deliberately stricter than the entry test, so the
 * state does not flap when the forecast hovers around a threshold.
 */
export function shouldRelax(f: MachineInput['forecast']): boolean {
  return f.pDrop15s < 0.3 && (f.etaDarkSec === null || f.etaDarkSec >= 40);
}

/**
 * NORMAL -> PREPARE (pDrop15s > 0.5 or etaDarkSec < 30) -> DARK (offline) -> RECOVER -> NORMAL.
 *
 * Extra edges that real networks need: a drop nobody predicted goes straight to DARK from
 * NORMAL; PREPARE falls back to NORMAL when the alarm clears; and losing the link again
 * during RECOVER returns to DARK.
 */
export function nextState(state: PolicyState, input: MachineInput): PolicyState {
  if (input.link === 'down') return 'DARK';

  switch (state) {
    case 'DARK':
      return 'RECOVER';
    case 'RECOVER':
      return input.recoveryDone ? 'NORMAL' : 'RECOVER';
    case 'PREPARE':
      return shouldRelax(input.forecast) ? 'NORMAL' : 'PREPARE';
    case 'NORMAL':
      return shouldPrepare(input.forecast) ? 'PREPARE' : 'NORMAL';
  }
}
