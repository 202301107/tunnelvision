import { formatKbps } from '../lib/format';
import { useRider } from '../state/store';
import { StatePill } from './StatePill';

/**
 * What the baseline app can tell the rider: whether its last request worked. There is no forecast
 * to show, because a standard offline PWA only finds out the signal is gone when a request fails.
 */
export function ReactiveStrip() {
  const state = useRider((s) => s.tvState);
  const kbps = useRider((s) => s.simDownKbps);
  return (
    <section aria-labelledby="reactive-h" className="rounded-3xl border border-ink-600 bg-ink-800 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="reactive-h" className="font-display text-sm font-medium uppercase tracking-widest text-paper/70">
          Connection
        </h2>
        <StatePill state={state} />
      </div>
      <p className="mt-3 font-display text-2xl font-bold leading-tight">{state === 'DARK' ? 'Offline' : 'Online'}</p>
      <p className="mt-1 text-sm text-paper/70">
        No forecast: it finds out the signal is gone when a request fails, then serves what it already loaded.
      </p>
      <p className="mt-2 text-sm">
        <span className="text-paper/70">Link now:</span> <span className="num font-semibold">{kbps === undefined ? '—' : formatKbps(kbps)}</span>
      </p>
    </section>
  );
}
