import { budget as computeBudget } from '../budget/index.js';
import { createEmitter } from '../emitter.js';
import { schedule } from '../scheduler/index.js';
import type { BudgetItem, DeclaredItem, Forecast, Plan, PolicyState } from '../types.js';
import { adaptationFor, type Adaptation } from './adapt.js';
import { nextState, type Link } from './machine.js';

export interface PolicyDeps {
  /** Everything the app declared it may need. */
  getDeclared(): DeclaredItem[];
  /** Pending writes, as items, so the plan reserves budget for them. */
  getOutboxItems(): Promise<BudgetItem[]>;
  /** Already in the prefetch cache? Those need no more bytes, so they are not planned again. */
  isCached?(item: DeclaredItem): Promise<boolean>;
  /** Flush the outbox. `force` skips backoff (used on reconnect). */
  flushOutbox(force: boolean): Promise<unknown>;
  /** Download these into the prefetch cache, in order, stopping when `signal` aborts. */
  prefetch(items: DeclaredItem[], signal: AbortSignal): Promise<unknown>;
}

export interface StateChange {
  from: PolicyState;
  to: PolicyState;
  forecast: Forecast;
}

export type PolicyEvents = {
  state: StateChange;
  plan: Plan<BudgetItem>;
  error: { phase: string; error: unknown };
};

export interface Policy {
  /** Feed the latest forecast and link status. Returns the (possibly new) state synchronously. */
  update(forecast: Forecast, link: Link): PolicyState;
  /** Re-run the scheduler now (e.g. the app declared more items while in PREPARE). */
  replan(): void;
  getState(): PolicyState;
  getPlan(): Plan<BudgetItem> | undefined;
  /** Items held back: 'whenever' ones, and anything the scheduler could not fit. */
  getDeferred(): DeclaredItem[];
  getAdaptation(): Adaptation;
  on: ReturnType<typeof createEmitter<PolicyEvents>>['on'];
  /** Resolves when all side effects started so far have finished (tests, shutdown). */
  idle(): Promise<void>;
  destroy(): void;
}

async function filterAsync<T>(xs: readonly T[], keep: (x: T) => Promise<boolean>): Promise<T[]> {
  const flags = await Promise.all(xs.map(keep));
  return xs.filter((_, i) => flags[i]);
}

/**
 * Turns forecasts into actions.
 *
 * - **PREPARE**: budget the bytes, run the scheduler over declared items (plus the pending
 *   outbox, as critical uploads), flush the outbox, then prefetch the chosen items in
 *   earliest-deadline order. `whenever` items are deferred, and the adaptations switch on
 *   (gzip JSON, JPEG quality 0.6, tile zoom -1).
 * - **DARK**: abort any prefetch still running; reads come from cache, writes go to the
 *   outbox (that routing is done by `tv`, based on this state).
 * - **RECOVER**: flush the outbox (ignoring backoff), then resume the deferred items.
 * - **PREPARE -> NORMAL** (false alarm): resume the deferred items too.
 */
export function createPolicy(deps: PolicyDeps): Policy {
  const events = createEmitter<PolicyEvents>();
  let state: PolicyState = 'NORMAL';
  let lastForecast: Forecast | undefined;
  let plan: Plan<BudgetItem> | undefined;
  let deferred: DeclaredItem[] = [];
  let abort = new AbortController();
  let recoveryDone = false;
  /** Budget the current plan was made for; undefined while (re)planning. */
  let plannedBudget: number | undefined;
  const running = new Set<Promise<unknown>>();

  /** Run a side effect in the background; failures are reported, never thrown into update(). */
  function spawn(phase: string, fn: () => Promise<unknown>): Promise<unknown> {
    const p = fn()
      .catch((error: unknown) => events.emit('error', { phase, error }))
      .finally(() => running.delete(p));
    running.add(p);
    return p;
  }

  async function prepare(forecast: Forecast, signal: AbortSignal): Promise<void> {
    const all = deps.getDeclared();
    const fresh = deps.isCached ? await filterAsync(all, async (i) => !(await deps.isCached!(i))) : all;
    const declared = fresh;
    const urgent = declared.filter((i) => i.deadline !== 'whenever');
    const held = declared.filter((i) => i.deadline === 'whenever');

    const outbox = await deps.getOutboxItems();
    const candidates: BudgetItem[] = [...outbox, ...urgent];
    const bytes = computeBudget(forecast);
    const p = schedule(candidates, forecast, bytes);
    if (signal.aborted) return;
    plannedBudget = bytes;

    const byId = new Map(urgent.map((i) => [i.id, i]));
    const toFetch = p.chosen.flatMap((i) => (i.kind === 'fetch' && byId.has(i.id) ? [byId.get(i.id)!] : []));
    deferred = [...held, ...p.deferred.flatMap((i) => (byId.has(i.id) ? [byId.get(i.id)!] : []))];
    plan = p;
    events.emit('plan', p);

    // Writes first (they are the critical, irreplaceable ones), then reads in EDF order.
    await deps.flushOutbox(false);
    if (signal.aborted) return;
    await deps.prefetch(toFetch, signal);
  }

  async function resumeDeferred(signal: AbortSignal): Promise<void> {
    const items = deferred;
    deferred = [];
    if (items.length > 0 && !signal.aborted) await deps.prefetch(items, signal);
  }

  async function recover(signal: AbortSignal): Promise<void> {
    await deps.flushOutbox(true);
    if (signal.aborted) return;
    await resumeDeferred(signal);
    if (signal.aborted) return;
    recoveryDone = true;
    if (lastForecast) policy.update(lastForecast, 'up');
  }

  function enter(from: PolicyState, to: PolicyState, forecast: Forecast): void {
    // Anything started for the previous state is stale now.
    abort.abort();
    abort = new AbortController();
    const signal = abort.signal;

    plannedBudget = undefined;
    if (to === 'PREPARE') {
      plan = undefined;
      spawn('prepare', () => prepare(forecast, signal));
    } else if (to === 'RECOVER') {
      recoveryDone = false;
      spawn('recover', () => recover(signal));
    } else if (to === 'NORMAL' && from === 'PREPARE') {
      plan = undefined;
      spawn('resume', () => resumeDeferred(signal));
    }
    // DARK: nothing to start. The abort above already stopped in-flight prefetching.
  }

  /**
   * The forecast firms up while we wait: the first PREPARE can fire before a single probe has
   * come back (budget 0), and the ETA keeps shrinking. Re-plan when the budget has moved by more
   * than 25% (or 16 KB). Already-cached items are skipped, so a re-plan only fetches the delta.
   */
  function refreshPlan(forecast: Forecast): void {
    if (plannedBudget === undefined) return; // a plan is already being made
    const b = computeBudget(forecast);
    if (Math.abs(b - plannedBudget) <= Math.max(plannedBudget * 0.25, 16 * 1024)) return;
    plannedBudget = undefined;
    abort.abort();
    abort = new AbortController();
    spawn('prepare', () => prepare(forecast, abort.signal));
  }

  const policy: Policy = {
    update(forecast, link) {
      lastForecast = forecast;
      const to = nextState(state, { forecast, link, recoveryDone });
      if (to !== state) {
        const from = state;
        state = to;
        enter(from, to, forecast);
        events.emit('state', { from, to, forecast });
      } else if (state === 'PREPARE') {
        refreshPlan(forecast);
      }
      return state;
    },

    replan() {
      if (state === 'PREPARE' && lastForecast) {
        plannedBudget = undefined;
        abort.abort();
        abort = new AbortController();
        spawn('prepare', () => prepare(lastForecast!, abort.signal));
      }
    },

    getState: () => state,
    getPlan: () => plan,
    getDeferred: () => [...deferred],
    getAdaptation: () => adaptationFor(state),
    on: events.on,

    async idle() {
      while (running.size > 0) await Promise.all([...running]);
    },

    destroy() {
      abort.abort();
    },
  };

  return policy;
}
