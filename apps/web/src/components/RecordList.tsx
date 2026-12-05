import { formatKbps } from '../lib/format';
import type { Row } from '../lib/recorder';

const SHOWN = 30;

/** The newest samples first, each with its result written out (OK / FAILED / waiting), not just coloured. */
export function RecordList({ rows }: { rows: readonly Row[] }) {
  if (rows.length === 0) return <p className="text-sm text-paper/70">No samples yet. Tap Start recording.</p>;
  const latest = rows.slice(-SHOWN).reverse();
  return (
    <ul aria-label="Latest samples" className="divide-y divide-ink-600 rounded-2xl border border-ink-600 bg-ink-800">
      {latest.map((r) => (
        <li key={r.t} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-sm">
          <span className="num w-12 shrink-0 font-semibold">{r.t}s</span>
          <span className="num min-w-0 flex-1 text-paper/80">
            {r.fix ? `${r.fix.lat.toFixed(5)}, ${r.fix.lng.toFixed(5)}` : 'no GPS fix'}
          </span>
          {r.probe ? (
            <span className={`num font-semibold ${r.probe.ok ? 'text-teal' : 'text-amber'}`}>
              {r.probe.ok ? `✓ OK ${formatKbps(r.probe.kbps)} · ${Math.round(r.probe.rttMs)} ms` : '✕ FAILED'}
            </span>
          ) : (
            <span className="text-paper/70">… waiting</span>
          )}
          {r.label && <span className="rounded-full border border-paper/40 px-2 text-xs font-semibold">{r.label}</span>}
        </li>
      ))}
    </ul>
  );
}
