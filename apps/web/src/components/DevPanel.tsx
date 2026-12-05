import { TRACE_OPTIONS } from '../lib/traces';
import { boot, restartTrace } from '../state/actions';
import { useRider, useSession } from '../state/store';
import { traceControls } from '../state/tvClient';

const SPEEDS = [1, 2, 4];
const chip = (on: boolean) =>
  `min-h-11 rounded-full border-2 px-4 text-sm font-semibold ${on ? 'border-teal bg-teal text-ink' : 'border-ink-600'}`;

/** Developer tools: drive the app from a recorded trace instead of the real network. */
export function DevPanel() {
  const s = useRider();
  const ses = useSession();
  const trace = s.mode === 'trace';
  return (
    <details className="rounded-3xl border border-ink-600 bg-ink-800 p-4">
      <summary className="min-h-11 cursor-pointer py-2 font-display text-sm font-medium uppercase tracking-widest text-paper/70">
        Developer tools
      </summary>
      <div className="mt-2 flex flex-col gap-3">
        <div className="flex gap-2" role="group" aria-label="Network source">
          <button type="button" className={chip(!trace)} aria-pressed={!trace} onClick={() => void boot(ses, 'live')}>
            Live network
          </button>
          <button type="button" className={chip(trace)} aria-pressed={trace} onClick={() => void restartTrace(ses)}>
            Trace replay
          </button>
        </div>

        {trace ? (
          <>
            <label className="text-sm text-paper/70">
              Trace
              <select
                value={s.traceId}
                onChange={(e) => void restartTrace(ses, e.target.value)}
                className="mt-1 block min-h-11 w-full rounded-xl border-2 border-ink-600 bg-ink px-3 text-base text-paper"
              >
                {TRACE_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            {s.error && (
              <p role="alert" className="text-sm font-semibold text-amber">
                {s.error}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={chip(false)} onClick={() => (s.tracePlaying ? traceControls.pause(ses) : traceControls.play(ses))}>
                {s.tracePlaying ? 'Pause' : 'Play'}
              </button>
              {SPEEDS.map((v) => (
                <button key={v} type="button" className={chip(s.traceSpeed === v)} aria-pressed={s.traceSpeed === v} onClick={() => traceControls.setSpeed(ses, v)}>
                  {v}×
                </button>
              ))}
              <button type="button" className={chip(false)} onClick={() => void restartTrace(ses)}>
                Restart run
              </button>
            </div>
            <label className="text-sm text-paper/70">
              Position in trace
              <input
                type="range"
                min={0}
                max={Math.max(1, s.traceLength - 1)}
                value={Math.min(s.traceT, Math.max(1, s.traceLength - 1))}
                onChange={(e) => traceControls.seek(ses, Number(e.target.value))}
                className="mt-1 h-11 w-full accent-teal"
              />
            </label>
            <p className="num text-sm">
              t={Math.round(s.traceT)}s · {s.traceLabel ?? 'open road'} · {Math.round(s.simDownKbps ?? 0)} kbps
            </p>
            <p className="text-xs text-paper/60">While paused, the simulated network is frozen, so requests wait until you press Play.</p>
          </>
        ) : (
          <p className="text-sm text-paper/70">Using the real network{s.gpsError ? `. ${s.gpsError}` : ' and your device GPS.'}</p>
        )}
      </div>
    </details>
  );
}
