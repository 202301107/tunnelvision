import { useRef } from 'react';
import { budget } from '@tunnelvision/sdk';
import { formatBytes } from '../lib/format';
import { useRider } from '../state/store';
import { groupViews, PlanList } from './PlanList';

const RADIUS = 56;
const CIRC = 2 * Math.PI * RADIUS;

/**
 * "Network fuel": the bytes the connection can still carry before it goes dark. It drains as the
 * clock runs down to the drop (and as the measured speed falls), so it is recomputed from every
 * forecast. The ring is relative to the most fuel seen in this episode.
 */
export function FuelGauge() {
  const forecast = useRider((s) => s.forecast);
  const state = useRider((s) => s.tvState);
  const plan = useRider((s) => s.plan);
  const groups = useRider((s) => s.groups);
  const prefetched = useRider((s) => s.prefetched);
  const peak = useRef(1);

  const dark = state === 'DARK';
  const left = dark || !forecast ? 0 : budget(forecast);
  if (state === 'NORMAL') peak.current = Math.max(left, 1);
  else peak.current = Math.max(peak.current, left);
  const frac = dark ? 0 : Math.min(1, left / peak.current);

  const runway = forecast?.etaDarkSec ?? null;
  const low = !dark && runway !== null && frac < 0.35;
  const stroke = dark ? '#F3F1EA' : state === 'PREPARE' || low ? '#F2B33D' : '#3CC6B4';
  const sub = dark ? 'offline' : runway === null ? 'of runway, no drop predicted' : 'left before dark';
  const views = groupViews(groups, plan, prefetched);
  const showList = views.length > 0 && (state !== 'NORMAL' || prefetched.length > 0 || !!plan);

  return (
    <section aria-labelledby="fuel-h" className="rounded-3xl border border-ink-600 bg-ink-800 p-4">
      <h2 id="fuel-h" className="font-display text-sm font-medium uppercase tracking-widest text-paper/70">
        Network fuel gauge
      </h2>

      <div className="mt-3 flex items-center gap-4">
        <div className="relative h-36 w-36 shrink-0" role="img" aria-label={`${formatBytes(left)} ${sub}`}>
          <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
            <circle cx="70" cy="70" r={RADIUS} fill="none" stroke="#2A3B55" strokeWidth="12" />
            <circle
              cx="70"
              cy="70"
              r={RADIUS}
              fill="none"
              stroke={stroke}
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={`${frac * CIRC} ${CIRC}`}
              style={{ transition: 'stroke-dasharray 0.6s ease, stroke 0.3s ease' }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="num text-2xl font-bold leading-none">{formatBytes(left)}</span>
            <span className="mt-1 px-3 text-center text-[11px] leading-tight text-paper/70">{sub}</span>
          </div>
        </div>

        <div className="min-w-0 flex-1 text-sm text-paper/70">
          {plan ? (
            <p>
              Plan uses <span className="num font-semibold text-paper">{formatBytes(plan.usedBytes)}</span> of{' '}
              <span className="num font-semibold text-paper">{formatBytes(plan.budgetBytes)}</span>
              {Number.isFinite(plan.expectedFinishSec) && plan.chosen.length > 0 && (
                <>
                  , done in <span className="num font-semibold text-paper">{plan.expectedFinishSec.toFixed(1)}s</span>
                </>
              )}
              .
            </p>
          ) : (
            <p>{state === 'NORMAL' ? 'Nothing to pack. The signal is steady.' : 'Working out what to pack…'}</p>
          )}
        </div>
      </div>

      {showList && <PlanList views={views} />}
    </section>
  );
}
