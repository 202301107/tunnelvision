import { useEffect, useRef } from 'react';
import { RiderView } from '../components/RiderView';
import { SessionContext } from '../state/store';
import { formatKbps } from '../lib/format';
import { useRider } from '../state/store';
import { useLab } from './labStore';
import type { Side } from './labApi';
import { STEP_IDS, STEP_LABELS, type Progress, type StepResult } from './scenario';

const TITLES: Record<Side, { title: string; sub: string }> = {
  reactive: { title: 'Reactive (standard PWA)', sub: 'Retries, offline cache, outbox. No forecast, no prefetch.' },
  predictive: { title: 'Tunnelvision (predictive)', sub: 'Forecasts the drop, packs ahead, flushes early.' },
};

const OUTCOME_WORDS: Record<StepResult['outcome'], string> = { done: 'Done', 'gave-up': 'Gave up', blocked: 'Blocked' };

function Spinner() {
  return (
    <span aria-hidden="true" className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-paper/30 border-t-amber" />
  );
}

/** What the scripted rider is doing on this side right now, and how each step went. */
function StepStatus({ progress, now }: { progress: Progress; now: number }) {
  const cur = progress.current;
  const doneIds = new Map(progress.steps.map((s) => [s.id, s]));
  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-800 p-3">
      <p role="status" className="flex min-h-7 items-center gap-2 text-sm font-semibold" aria-live="polite">
        {cur ? (
          <>
            <Spinner />
            <span>
              Waiting: {STEP_LABELS[cur.id]}
              <span className="num font-normal text-paper/70">
                {' '}
                · attempt {cur.attempt} · {(now - cur.attemptStartedAt).toFixed(1)} s on the spinner
              </span>
            </span>
          </>
        ) : progress.finished ? (
          <span>Rider finished the script</span>
        ) : (
          <span className="text-paper/80">Rider is not tapping right now</span>
        )}
      </p>
      <ol className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        {STEP_IDS.map((id, i) => {
          const r = doneIds.get(id);
          const active = cur?.id === id;
          return (
            <li key={id} className="flex items-baseline justify-between gap-2">
              <span className={active ? 'font-semibold' : 'text-paper/80'}>
                {i + 1}. {STEP_LABELS[id].replace(/ \(.*\)/, '').replace('Upload the 300 KB proof photo', 'Upload proof photo')}
              </span>
              <span className="num text-xs text-paper/70">
                {r ? `${OUTCOME_WORDS[r.outcome]} · ${r.stallSec.toFixed(1)} s` : active ? 'In progress' : 'Waiting'}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function LinkNow() {
  const kbps = useRider((s) => s.simDownKbps);
  const label = useRider((s) => s.traceLabel);
  return (
    <p className="num text-sm">
      <span className="text-paper/70">Trace link now:</span>{' '}
      <span className="font-semibold">{kbps === undefined ? '—' : kbps <= 0 ? 'no signal' : formatKbps(kbps)}</span>
      {label ? <span className="text-paper/70"> · {label}</span> : null}
    </p>
  );
}

/** One side: the real Rider app (read-only), with the scripted rider's progress above it. */
export function SidePanel({ side }: { side: Side }) {
  const run = useLab((s) => s.run);
  useLab((s) => s.live); // repaint on every frame
  const t = useLab((s) => s.t);
  const rt = run?.sides[side];
  const frame = useRef<HTMLDivElement>(null);
  const { title, sub } = TITLES[side];

  // The app is a display here: the scripted rider does the tapping, so keep real taps out.
  useEffect(() => {
    frame.current?.setAttribute('inert', '');
  }, [rt]);

  return (
    <section aria-labelledby={`${side}-h`} className="flex min-w-0 flex-col gap-3">
      <header>
        <h2 id={`${side}-h`} className="font-display text-xl font-bold">
          {title}
        </h2>
        <p className="text-sm text-paper/70">{sub}</p>
      </header>
      {rt ? (
        <>
          <StepStatus progress={rt.progress} now={t} />
          <SessionContext.Provider value={rt.ses}>
            <LinkNow />
            <div ref={frame} className="relative flex flex-col gap-4 overflow-hidden rounded-3xl border border-ink-600 p-3" aria-label={`${title} app, read-only`}>
              <RiderView contained />
            </div>
          </SessionContext.Provider>
        </>
      ) : (
        <p className="rounded-2xl border border-ink-600 p-6 text-center text-paper/70">Preparing a clean run…</p>
      )}
    </section>
  );
}
