import { useMemo } from 'react';
import { Area, AreaChart, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import type { Forecast, PolicyState } from '@tunnelvision/sdk';
import { countdownSec, formatKbps } from '../lib/format';
import { useRider } from '../state/store';
import { StatePill } from './StatePill';

/** The big line of the strip: "Dark in 14s · Basement P2". Pure, so it is easy to test. */
export function headline(state: PolicyState, f?: Forecast): { main: string; sub: string } {
  if (state === 'DARK') return { main: 'Offline', sub: 'Everything you need was packed' };
  if (state === 'RECOVER') return { main: 'Back online', sub: 'Syncing your saved actions' };
  if (!f) return { main: 'Reading the network', sub: 'First forecast in a moment' };
  if (f.etaDarkSec !== null) {
    const where = f.zoneLabel ? ` · ${f.zoneLabel}` : '';
    return { main: `Dark in ${countdownSec(f.etaDarkSec)}s${where}`, sub: f.reasons[0] ?? '' };
  }
  return { main: 'Signal steady', sub: 'No drop predicted' };
}

export function ForecastStrip() {
  const forecast = useRider((s) => s.forecast);
  const state = useRider((s) => s.tvState);
  const data = useMemo(
    () => (forecast?.kbpsSeries ?? Array.from({ length: 30 }, () => 0)).map((kbps, t) => ({ t, kbps })),
    [forecast]
  );
  const { main, sub } = headline(state, forecast);
  const eta = forecast?.etaDarkSec ?? null;
  const risk = Math.round((forecast?.pDrop15s ?? 0) * 100);
  const summary =
    eta !== null
      ? `Predicted throughput for the next 30 seconds. It drops to zero in ${countdownSec(eta)} seconds.`
      : 'Predicted throughput for the next 30 seconds. No drop predicted.';

  return (
    <section aria-labelledby="forecast-h" className="rounded-3xl border border-ink-600 bg-ink-800 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="forecast-h" className="font-display text-sm font-medium uppercase tracking-widest text-paper/70">
          Connectivity forecast
        </h2>
        <StatePill state={state} />
      </div>

      <p className="mt-3 font-display text-3xl font-bold leading-tight" aria-live="polite">
        <span className={eta !== null && state !== 'DARK' ? 'text-amber' : 'text-paper'}>{main}</span>
      </p>
      <p className="mt-1 min-h-5 text-sm text-paper/70">{sub}</p>

      <div role="img" aria-label={summary} className="mt-3 h-24">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
            <defs>
              <linearGradient id="kbpsFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#3CC6B4" stopOpacity={0.55} />
                <stop offset="100%" stopColor="#3CC6B4" stopOpacity={0.05} />
              </linearGradient>
            </defs>
            <XAxis dataKey="t" type="number" domain={[0, 29]} ticks={[0, 10, 20, 29]} tickFormatter={(t: number) => `${t}s`} tick={{ fill: '#F3F1EA', fontSize: 11, opacity: 0.7 }} tickLine={false} axisLine={false} />
            <YAxis hide domain={[0, (max: number) => Math.max(200, max)]} />
            <Area type="monotone" dataKey="kbps" stroke="#3CC6B4" strokeWidth={2} fill="url(#kbpsFill)" isAnimationActive={false} />
            {eta !== null && eta <= 29 && (
              <ReferenceLine x={Math.min(29, Math.max(0, eta))} stroke="#F2B33D" strokeWidth={2} strokeDasharray="4 3" />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <dl className="mt-2 flex justify-between text-sm">
        <div>
          <dt className="text-paper/70">Speed now</dt>
          <dd className="num font-semibold">{forecast ? formatKbps(forecast.kbpsNow) : '—'}</dd>
        </div>
        <div className="text-right">
          <dt className="text-paper/70">Drop risk, next 15s</dt>
          <dd className="num font-semibold">{forecast ? `${risk}%` : '—'}</dd>
        </div>
      </dl>
    </section>
  );
}
