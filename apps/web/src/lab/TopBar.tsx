import { FILE_TRACE_OPTIONS } from '../lib/traces';
import { pause, play, reset, runBatch, selectTrace, setSeed, setSpeed } from './controller';
import { saveBoth } from './download';
import { useLab } from './labStore';

const BTN = 'min-h-11 rounded-full border-2 px-4 text-sm font-semibold disabled:opacity-40';
const chip = (on: boolean): string => `${BTN} ${on ? 'border-teal bg-teal text-ink' : 'border-ink-600'}`;

const PHASE_WORDS: Record<string, string> = {
  loading: 'Preparing a clean run…',
  ready: 'Ready at t = 0',
  running: 'Running',
  paused: 'Paused',
  finished: 'Finished',
  batch: 'Running the batch',
  error: 'Something went wrong',
};

export function TopBar() {
  const phase = useLab((s) => s.phase);
  const traceId = useLab((s) => s.traceId);
  const speed = useLab((s) => s.speed);
  const seed = useLab((s) => s.seed);
  const result = useLab((s) => s.batch?.result);
  const busy = phase === 'loading' || phase === 'batch';
  const playing = phase === 'running';

  async function onPlay(): Promise<void> {
    if (playing) return pause();
    if (phase === 'finished') await reset();
    play();
  }

  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3 rounded-2xl border border-ink-600 bg-ink-800 p-3" role="toolbar" aria-label="Lab controls">
      <label className="flex flex-col text-xs text-paper/70">
        Trace
        <select
          value={traceId}
          disabled={busy || playing}
          onChange={(e) => void selectTrace(e.target.value)}
          className="mt-1 min-h-11 min-w-56 rounded-xl border-2 border-ink-600 bg-ink px-3 text-base text-paper disabled:opacity-40"
        >
          {FILE_TRACE_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </label>

      <button type="button" className={`${BTN} min-w-28 border-teal bg-teal text-ink`} disabled={busy || phase === 'error'} onClick={() => void onPlay()}>
        {playing ? 'Pause' : phase === 'paused' ? 'Resume' : phase === 'finished' ? 'Play again' : 'Play'}
      </button>

      <div className="flex gap-2" role="group" aria-label="Playback speed">
        {[1, 2, 4].map((v) => (
          <button key={v} type="button" className={chip(speed === v)} aria-pressed={speed === v} onClick={() => setSpeed(v)}>
            {v}×
          </button>
        ))}
      </div>

      <button type="button" className={`${BTN} border-ink-600`} disabled={phase === 'loading' || phase === 'batch'} onClick={() => void reset()}>
        Reset
      </button>

      <label className="flex flex-col text-xs text-paper/70">
        Seed
        <input
          type="number"
          min={1}
          value={seed}
          disabled={busy || playing || phase === 'paused'}
          onChange={(e) => setSeed(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
          onBlur={() => void reset()}
          className="num mt-1 min-h-11 w-20 rounded-xl border-2 border-ink-600 bg-ink px-3 text-base text-paper disabled:opacity-40"
        />
      </label>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <span role="status" className="text-sm text-paper/80">
          {PHASE_WORDS[phase]}
        </span>
        <button type="button" className={`${BTN} border-amber text-amber`} disabled={busy || playing || phase === 'paused' || phase === 'error'} onClick={() => void runBatch()}>
          Run 5×
        </button>
        <button type="button" className={`${BTN} border-paper/40`} disabled={!result} onClick={() => result && saveBoth(result)}>
          Export results
        </button>
      </div>
    </div>
  );
}
