import { METRICS, deltaFor, type SideMetrics } from './metrics';

const VERDICT_WORD = { better: 'Better', worse: 'Worse', same: 'Same' } as const;
/** A shape per verdict, so it reads without colour. */
const VERDICT_ICON = { better: '▲', worse: '▼', same: '■' } as const;
const VERDICT_CLASS = {
  better: 'border-teal text-teal',
  worse: 'border-amber text-amber',
  same: 'border-ink-600 text-paper/70',
} as const;

/** The centre column: Tunnelvision against the baseline, one line per metric, in words. */
export function DeltaColumn({ reactive, predictive, partial }: { reactive?: SideMetrics; predictive?: SideMetrics; partial: boolean }) {
  return (
    <section aria-label="Tunnelvision compared with reactive" className="rounded-2xl border border-ink-600 bg-ink-800 p-4">
      <h2 className="font-display text-sm font-medium uppercase tracking-widest text-paper/70">
        Tunnelvision vs reactive{partial ? ' (so far)' : ''}
      </h2>
      <ul className="mt-3 flex flex-col gap-3">
        {METRICS.map((def) => {
          const d = reactive && predictive ? deltaFor(def, reactive[def.key] as number, predictive[def.key] as number) : undefined;
          return (
            <li key={def.key} className="border-b border-ink-600/60 pb-3 last:border-0">
              <p className="text-xs uppercase tracking-wider text-paper/60">{def.label}</p>
              {d ? (
                <>
                  <p className="num mt-0.5 text-xl font-bold leading-tight">{d.words}</p>
                  <p className={`mt-1 inline-flex items-center gap-1.5 rounded-full border-2 px-2.5 py-0.5 text-sm font-semibold ${VERDICT_CLASS[d.verdict]}`}>
                    <span aria-hidden="true">{VERDICT_ICON[d.verdict]}</span>
                    {VERDICT_WORD[d.verdict]}
                  </p>
                </>
              ) : (
                <p className="mt-0.5 text-xl text-paper/50">—</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
