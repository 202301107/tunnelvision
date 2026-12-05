import type { BudgetItem, Deadline, Forecast, Plan } from '../types.js';

/** DP granularity. Capacity and item sizes are rounded to 4 KB units. */
export const UNIT_BYTES = 4096;

const DEADLINE_RANK: Record<Deadline, number> = { critical: 0, 'before-drop': 1, whenever: 2 };

type ForecastInput = Pick<Forecast, 'kbpsSeries' | 'etaDarkSec'>;

/**
 * # Deadline-aware knapsack scheduler
 *
 * Video players already pick a bitrate from *predicted* throughput. This does the
 * same for **every request a web app makes**: given how many bytes the network can
 * still carry before it goes dark (`budgetBytes`, from `budget()`), decide which
 * requests are worth spending them on, and in what order.
 *
 * It is a pure function: same input, same plan, no clocks, no I/O.
 *
 * ## The problem
 * Each item has a size (`bytes`), a benefit (`value`, 1..100) and a deadline class
 * (`critical` | `before-drop` | `whenever`, plus an optional `neededBySec`). Bytes are
 * scarce and time is scarce, so there are two constraints:
 *
 *  1. **Capacity** - the chosen items must fit in the byte budget.
 *  2. **Time** - they are sent one after another down one pipe, so each must also
 *     *finish* before the link dies (`etaDarkSec`) and before its own `neededBySec`.
 *
 * ## The algorithm (four steps)
 *
 * **1. Critical first.** `critical` items are things the app cannot work without. They
 * are admitted before anything else, earliest `neededBySec` first, as long as each still
 * fits in the budget. They never compete on value; only a critical item that does not fit
 * in the remaining bytes is left out.
 *
 * **2. 0/1 knapsack on what is left.** The remaining capacity is spent on the other items
 * with dynamic programming: `dp[c]` = best total value achievable with `c` units of 4 KB.
 * Sizes are rounded *up* to whole units (so the plan never overshoots the budget), and
 * capacity is clamped to the total size of the candidates, so the table stays small
 * (items x capacity, typically a few thousand cells). This is what makes value-density
 * win over raw size: one 90 KB item worth 40 loses to two 40 KB items worth 30 each.
 *
 * **3. Earliest-deadline-first ordering.** The chosen set is ordered critical, then
 * before-drop, then whenever; within a class by `neededBySec` (soonest first), then by
 * value. Sending in this order means that if the link dies early, the most urgent things
 * have already arrived.
 *
 * **4. Time-feasibility pass.** Walking that order, the finish time of each item is the
 * moment the cumulative bytes have been drained from the *per-second forecast*
 * (`kbpsSeries`), which is more accurate than dividing by one average rate when the link
 * is ramping down. If an item would finish at or after `etaDarkSec` (or its own
 * `neededBySec`), the lowest value-density **non-critical** item at or before it is dropped
 * and the order is re-checked, until the plan is feasible. A byte budget alone cannot catch
 * this: 60 KB can fit the byte budget and still not make it through the pipe in time.
 *
 * Critical items are never dropped by step 4: if they cannot make it in time either, the
 * app still wants them tried first, and `expectedFinishSec` will show the overrun.
 *
 * ## Complexity
 * O(n x C) for the DP (n items, C capacity units) plus O(n^2 log n) worst case for step 4,
 * which is trivial for the tens of items an app declares. 40 items run well under 5 ms.
 *
 * @param items        Everything the app would like to do.
 * @param forecast     Needs `kbpsSeries` (per-second kbps) and `etaDarkSec` (null = no drop predicted).
 * @param budgetBytes  Bytes available before dark, normally `budget(forecast)`.
 * @returns A `Plan`: `chosen` in send order, `deferred` in input order, bytes used, and when
 *          the last chosen byte is expected to land (seconds from now; Infinity if never).
 */
export function schedule<T extends BudgetItem>(
  items: readonly T[],
  forecast: ForecastInput,
  budgetBytes: number
): Plan<T> {
  const budget = Number.isFinite(budgetBytes) ? Math.max(0, Math.floor(budgetBytes)) : 0;
  if (budget === 0 || items.length === 0) return buildPlan(items, [], budget, forecast);

  // 1. Critical items first, in the order they are needed, while they fit.
  const critical = items
    .filter((i) => i.deadline === 'critical')
    .sort((a, b) => (a.neededBySec ?? Infinity) - (b.neededBySec ?? Infinity) || b.value - a.value);
  const picked: T[] = [];
  let remaining = budget;
  for (const item of critical) {
    if (item.bytes <= remaining) {
      picked.push(item);
      remaining -= item.bytes;
    }
  }

  // 2. Knapsack over the rest, in 4 KB units.
  const rest = items.filter((i) => i.deadline !== 'critical');
  picked.push(...knapsack(rest, remaining));

  // 3 + 4. Order by deadline, then drop until the pipe can actually deliver it in time.
  const ordered = makeFeasible(edfOrder(picked), forecast);
  return buildPlan(items, ordered, budget, forecast);
}

/** Classic 0/1 knapsack, capacity and weights in 4 KB units, returns the chosen subset. */
function knapsack<T extends BudgetItem>(candidates: readonly T[], capacityBytes: number): T[] {
  const weights = candidates.map((i) => Math.ceil(Math.max(0, i.bytes) / UNIT_BYTES));
  const totalUnits = weights.reduce((a, b) => a + b, 0);
  const cap = Math.min(Math.floor(capacityBytes / UNIT_BYTES), totalUnits);
  if (cap < 0 || candidates.length === 0) return [];

  const width = cap + 1;
  const dp = new Int32Array(width);
  const took = new Uint8Array(candidates.length * width);

  for (let i = 0; i < candidates.length; i++) {
    const w = weights[i];
    const v = Math.max(0, candidates[i].value);
    if (w > cap) continue;
    for (let c = cap; c >= w; c--) {
      const withItem = dp[c - w] + v;
      if (withItem > dp[c]) {
        dp[c] = withItem;
        took[i * width + c] = 1;
      }
    }
  }

  // Walk the table backwards to recover which items made the best total.
  const chosen: T[] = [];
  let c = cap;
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (took[i * width + c] === 1) {
      chosen.push(candidates[i]);
      c -= weights[i];
    }
  }
  return chosen.reverse();
}

/** Critical, then before-drop, then whenever; then soonest `neededBySec`; then highest value. */
function edfOrder<T extends BudgetItem>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      DEADLINE_RANK[a.deadline] - DEADLINE_RANK[b.deadline] ||
      (a.neededBySec ?? Infinity) - (b.neededBySec ?? Infinity) ||
      b.value - a.value ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/**
 * Seconds until `bytes` have been delivered, draining the per-second forecast
 * (1 kbps = 125 B/s). Infinity if the series runs out first.
 */
export function finishTimeSec(bytes: number, kbpsSeries: readonly number[]): number {
  if (bytes <= 0) return 0;
  let left = bytes;
  for (let t = 0; t < kbpsSeries.length; t++) {
    const perSec = Math.max(0, kbpsSeries[t]) * 125;
    if (left <= perSec) return t + left / perSec;
    left -= perSec;
  }
  return Infinity;
}

/** Drop the lowest value-density non-critical item, repeatedly, until every item finishes in time. */
function makeFeasible<T extends BudgetItem>(ordered: T[], forecast: ForecastInput): T[] {
  const dark = forecast.etaDarkSec ?? Infinity;
  let order = ordered;

  for (;;) {
    const victim = pickVictim(order, forecast.kbpsSeries, dark);
    if (!victim) return order;
    order = order.filter((i) => i !== victim);
  }
}

function pickVictim<T extends BudgetItem>(
  order: readonly T[],
  series: readonly number[],
  dark: number
): T | undefined {
  let cumulative = 0;
  for (let idx = 0; idx < order.length; idx++) {
    cumulative += order[idx].bytes;
    const limit = Math.min(dark, order[idx].neededBySec ?? Infinity);
    if (finishTimeSec(cumulative, series) < limit) continue;

    // Late. Only items sent at or before this one delay it, and only non-critical ones may go.
    let victim: T | undefined;
    for (let j = 0; j <= idx; j++) {
      const cand = order[j];
      if (cand.deadline === 'critical') continue;
      if (!victim || density(cand) < density(victim)) victim = cand;
    }
    if (victim) return victim;
    // Only critical items before this point: nothing we may drop; check later items.
  }
  return undefined;
}

const density = (i: BudgetItem): number => i.value / Math.max(i.bytes, 1);

function buildPlan<T extends BudgetItem>(
  all: readonly T[],
  chosen: readonly T[],
  budgetBytes: number,
  forecast: ForecastInput
): Plan<T> {
  const chosenSet = new Set(chosen);
  const usedBytes = chosen.reduce((sum, i) => sum + i.bytes, 0);
  return {
    chosen: [...chosen],
    deferred: all.filter((i) => !chosenSet.has(i)),
    budgetBytes,
    usedBytes,
    expectedFinishSec: finishTimeSec(usedBytes, forecast.kbpsSeries),
  };
}
