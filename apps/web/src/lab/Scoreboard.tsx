import { EXTRA_METRICS, METRICS, formatValue, type SideMetrics } from './metrics';

/** The metrics of one side, as numbers with units. */
export function Scoreboard({ title, m, partial }: { title: string; m?: SideMetrics; partial: boolean }) {
  return (
    <section aria-label={`${title} scoreboard`} className="rounded-2xl border border-ink-600 bg-ink-800 p-4">
      <h3 className="font-display text-sm font-medium uppercase tracking-widest text-paper/70">
        Scoreboard{partial ? ' (so far)' : ''}
      </h3>
      <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
        {[...METRICS, ...EXTRA_METRICS].map((def) => {
          const v = m ? (m[def.key] as number | boolean | null) : null;
          const text = typeof v === 'number' || v === null ? formatValue(v, def.unit) : String(v);
          return (
            <div key={def.key} className="col-span-2 grid grid-cols-subgrid items-baseline border-b border-ink-600/60 py-1 last:border-0">
              <dt className="text-sm text-paper/80" title={def.help}>
                {def.label}
              </dt>
              <dd className="num text-right text-lg font-bold">{m ? text : '—'}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
