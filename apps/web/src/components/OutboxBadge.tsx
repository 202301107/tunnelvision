import { waitingLabel } from '../lib/format';
import { useRider } from '../state/store';

export function OutboxBadge() {
  const pending = useRider((s) => s.pending);
  const state = useRider((s) => s.tvState);
  if (pending <= 0) return null;
  return (
    <div
      role="status"
      className="inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-amber px-4 text-sm font-semibold text-amber"
    >
      <span aria-hidden="true">⏳</span>
      <span className="num">{waitingLabel(pending)}</span>
      {state === 'RECOVER' && <span>· syncing</span>}
    </div>
  );
}
