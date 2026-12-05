import { describe, expect, it } from 'vitest';
import { BlockedError, GIVE_UP_SEC, RETRY_GAP_SEC, runScenario, stepsFor, STEP_IDS, type Rider, type StepId } from './scenario';

/** A rider on a fake timeline where each action costs a fixed time. */
function fakeRider(cost: (step: StepId, attempt: number) => { sec: number; fail?: Error }): Rider & { t: number } {
  const attempts = new Map<StepId, number>();
  const rider = {
    t: 0,
    now: () => rider.t,
    sleep: async (sec: number) => void (rider.t += sec),
    async do(step: StepId) {
      const n = (attempts.get(step) ?? 0) + 1;
      attempts.set(step, n);
      const { sec, fail } = cost(step, n);
      rider.t += sec;
      if (fail) throw fail;
    },
  };
  return rider;
}

const steps = stepsFor('blr-basement-run', 180);

describe('stepsFor', () => {
  it('has the six steps in order, at increasing times', () => {
    expect(steps.map((s) => s.id)).toEqual([...STEP_IDS]);
    expect(steps.map((s) => s.at)).toEqual([...steps.map((s) => s.at)].sort((a, b) => a - b));
  });

  it('spreads an unknown trace over its length', () => {
    const s = stepsFor('something-else', 100);
    expect(s[0].at).toBe(2);
    expect(s[5].at).toBe(52);
  });
});

describe('runScenario', () => {
  it('starts each step at its time and counts attempt time as stall', async () => {
    const rider = fakeRider(() => ({ sec: 0.5 }));
    const out = await runScenario(rider, steps);
    expect(out.map((r) => r.startedAt)).toEqual(steps.map((s) => s.at));
    expect(out.every((r) => r.outcome === 'done' && r.attempts === 1 && r.stallSec === 0.5)).toBe(true);
  });

  it('starts the next step right away when the previous one ran late', async () => {
    const rider = fakeRider((step) => ({ sec: step === 'photo' ? 30 : 0.1 }));
    const out = await runScenario(rider, steps);
    const photo = out.find((r) => r.id === 'photo')!;
    const deliver = out.find((r) => r.id === 'deliver')!;
    expect(photo.endedAt).toBeCloseTo(102);
    expect(deliver.startedAt).toBeCloseTo(102);
  });

  it('retries after a gap, counting failed attempts and spinner time but not the gap', async () => {
    const rider = fakeRider((step, n) => (step === 'otp' && n < 3 ? { sec: 4, fail: new Error('offline') } : { sec: 1 }));
    const out = await runScenario(rider, steps);
    const otp = out.find((r) => r.id === 'otp')!;
    expect(otp.attempts).toBe(3);
    expect(otp.failedAttempts).toBe(2);
    expect(otp.stallSec).toBe(4 + 4 + 1);
    expect(otp.endedAt - otp.startedAt).toBe(4 + RETRY_GAP_SEC + 4 + RETRY_GAP_SEC + 1);
    expect(otp.outcome).toBe('done');
  });

  it('gives up on a step that never works, and carries on', async () => {
    const rider = fakeRider((step) => (step === 'map' ? { sec: 14, fail: new Error('no tiles') } : { sec: 0.2 }));
    const out = await runScenario(rider, steps);
    const map = out.find((r) => r.id === 'map')!;
    expect(map.outcome).toBe('gave-up');
    expect(map.endedAt - map.startedAt).toBeGreaterThanOrEqual(GIVE_UP_SEC);
    expect(out).toHaveLength(6);
    expect(out[5].outcome).toBe('done');
  });

  it('does not retry a blocked step', async () => {
    const rider = fakeRider((step) => (step === 'deliver' ? { sec: 0, fail: new BlockedError('no OTP yet') } : { sec: 0.1 }));
    const out = await runScenario(rider, steps);
    const deliver = out.find((r) => r.id === 'deliver')!;
    expect(deliver.outcome).toBe('blocked');
    expect(deliver.attempts).toBe(1);
    expect(deliver.failedAttempts).toBe(0);
  });

  it('reports progress as it goes', async () => {
    const seen: string[] = [];
    const rider = fakeRider(() => ({ sec: 0.1 }));
    const progress = { steps: [], finished: false } as Parameters<typeof runScenario>[2];
    await runScenario(rider, steps, progress, () => seen.push(progress!.current?.id ?? (progress!.finished ? 'end' : '-')));
    expect(seen).toContain('open');
    expect(seen.at(-1)).toBe('end');
    expect(progress!.steps).toHaveLength(6);
  });
});
