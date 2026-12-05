/**
 * The scripted rider. At fixed trace times it opens the order, views the map, enters the OTP,
 * uploads a 300 KB proof photo, marks the order delivered and takes the next one (whose map opens
 * with it). Both sides run exactly this script; only the SDK mode underneath differs.
 *
 * Rules the script follows, identical for both sides:
 *  - A step starts at its scheduled time, or right after the previous step if that one ran late.
 *  - A step is tried until it works. After a failed attempt the rider waits RETRY_GAP_SEC and taps
 *    again, like a person would, and gives up on the step after GIVE_UP_SEC.
 *  - "Stall" is the time the rider spent looking at a spinner: the sum of attempt durations. The
 *    wait between attempts is not stall (an error is on screen), but it is part of completion time.
 */

export type StepId = 'open' | 'map' | 'otp' | 'photo' | 'deliver' | 'next';

export interface StepDef {
  id: StepId;
  label: string;
  /** Trace time (seconds) the rider starts this step. */
  at: number;
}

export const STEP_LABELS: Record<StepId, string> = {
  open: 'Open the order',
  map: 'View the map',
  otp: 'Enter the OTP',
  photo: 'Upload the 300 KB proof photo',
  deliver: 'Mark delivered',
  next: 'Take the next order (and its map)',
};

export const STEP_IDS: readonly StepId[] = ['open', 'map', 'otp', 'photo', 'deliver', 'next'];

export const RETRY_GAP_SEC = 2;
export const GIVE_UP_SEC = 60;

/**
 * Step times per trace. blr-basement-run: the rider is at the customer's door in Basement P2 (signal
 * ramps down at 60 s, outage 70-105 s): OTP just before the drop, photo and delivery in the dark,
 * next order still in the dark. blr-metro-commute: first delivery across the underpass outage
 * (58-83 s), the next order inside the second outage (158-188 s).
 */
const TIMES: Record<string, Record<StepId, number>> = {
  'blr-basement-run': { open: 3, map: 8, otp: 62, photo: 72, deliver: 84, next: 92 },
  'blr-metro-commute': { open: 3, map: 8, otp: 48, photo: 64, deliver: 74, next: 165 },
};

/** Any other trace: the same story, spread proportionally over its length. */
const FRACTIONS: Record<StepId, number> = { open: 0.02, map: 0.05, otp: 0.34, photo: 0.4, deliver: 0.46, next: 0.52 };

export function stepsFor(traceId: string, durationSec: number): StepDef[] {
  const fixed = TIMES[traceId];
  return STEP_IDS.map((id) => ({
    id,
    label: STEP_LABELS[id],
    at: fixed ? fixed[id] : Math.max(1, Math.round(durationSec * FRACTIONS[id])),
  }));
}

// ---------------------------------------------------------------------------- the rider

/** Thrown by an action that cannot be tried yet (e.g. "mark delivered" before the OTP). Not retried. */
export class BlockedError extends Error {}

/** What the scripted rider can do on one side. Each action throws if it did not work. */
export interface Rider {
  now(): number;
  sleep(sec: number): Promise<void>;
  do(step: StepId): Promise<void>;
}

export interface StepResult {
  id: StepId;
  label: string;
  scheduledAt: number;
  startedAt: number;
  endedAt: number;
  attempts: number;
  failedAttempts: number;
  /** Seconds of spinner. */
  stallSec: number;
  outcome: 'done' | 'gave-up' | 'blocked';
  /** The last error, when there was one. */
  note?: string;
}

/** Live view of one side's run, for the scoreboard. Mutated in place; `onChange` fires after each change. */
export interface Progress {
  steps: StepResult[];
  /** The step on screen right now, if any. */
  current?: { id: StepId; label: string; startedAt: number; attemptStartedAt: number; attempt: number };
  finished: boolean;
}

export const newProgress = (): Progress => ({ steps: [], finished: false });

export async function runScenario(
  rider: Rider,
  steps: readonly StepDef[],
  progress: Progress = newProgress(),
  onChange: () => void = () => undefined
): Promise<StepResult[]> {
  for (const def of steps) {
    const wait = def.at - rider.now();
    if (wait > 0) await rider.sleep(wait);

    const startedAt = rider.now();
    const result: StepResult = {
      id: def.id,
      label: def.label,
      scheduledAt: def.at,
      startedAt,
      endedAt: startedAt,
      attempts: 0,
      failedAttempts: 0,
      stallSec: 0,
      outcome: 'done',
    };

    for (;;) {
      result.attempts++;
      const attemptStartedAt = rider.now();
      progress.current = { id: def.id, label: def.label, startedAt, attemptStartedAt, attempt: result.attempts };
      onChange();
      try {
        await rider.do(def.id);
        result.stallSec += rider.now() - attemptStartedAt;
        break;
      } catch (err) {
        result.stallSec += rider.now() - attemptStartedAt;
        result.note = err instanceof Error ? err.message : String(err);
        if (err instanceof BlockedError) {
          result.outcome = 'blocked';
          break;
        }
        result.failedAttempts++;
        if (rider.now() - startedAt >= GIVE_UP_SEC) {
          result.outcome = 'gave-up';
          break;
        }
        progress.current = undefined;
        onChange();
        await rider.sleep(RETRY_GAP_SEC);
      }
    }

    result.endedAt = rider.now();
    progress.current = undefined;
    progress.steps.push(result);
    onChange();
  }
  progress.finished = true;
  onChange();
  return progress.steps;
}
