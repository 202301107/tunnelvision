import type { Plan } from '@tunnelvision/sdk';
import type { PlanGroup } from '../state/store';

export type GroupStatus = 'done' | 'queued' | 'deferred';

export interface GroupView {
  group: PlanGroup;
  status: GroupStatus;
  packed: number;
  total: number;
}

/**
 * Where each line of the plan stands:
 *  done     every item is already on the device
 *  queued   the scheduler chose it and it is still downloading
 *  deferred it did not make the cut (or is background work) and waits for a better signal
 */
export function groupViews(groups: readonly PlanGroup[], plan: Plan | undefined, prefetched: readonly string[]): GroupView[] {
  const have = new Set(prefetched);
  const chosen = new Set((plan?.chosen ?? []).map((i) => i.id));
  return groups.map((group) => {
    const packed = group.ids.filter((id) => have.has(id)).length;
    const waiting = group.ids.some((id) => chosen.has(id) && !have.has(id));
    const status: GroupStatus = packed === group.ids.length ? 'done' : waiting ? 'queued' : 'deferred';
    return { group, status, packed, total: group.ids.length };
  });
}

const LABEL: Record<GroupStatus, { icon: string; word: string; cls: string }> = {
  done: { icon: '✓', word: 'Prefetched', cls: 'text-teal' },
  queued: { icon: '⏳', word: 'Queued', cls: 'text-amber' },
  deferred: { icon: '⏸', word: 'Deferred', cls: 'text-paper/70' },
};

export function PlanList({ views }: { views: readonly GroupView[] }) {
  return (
    <ul className="mt-3 divide-y divide-ink-600" aria-label="Items packed for the drop">
      {views.map(({ group, status, packed, total }) => {
        const l = LABEL[status];
        return (
          <li key={group.id} className="flex min-h-12 items-center justify-between gap-3 py-2">
            <span className="min-w-0 text-sm">{group.label}</span>
            <span className={`flex shrink-0 items-center gap-1.5 text-sm font-semibold ${l.cls}`}>
              <span aria-hidden="true">{l.icon}</span>
              {l.word}
              {total > 1 && status !== 'done' && (
                <span className="num text-xs font-normal">
                  {packed}/{total}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
