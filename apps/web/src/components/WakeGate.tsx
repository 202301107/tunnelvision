import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { markAwake, recentlyAwake, wakeApi } from '../lib/apiWake';
import { API_BASE } from '../state/tvClient';

/** The loading screen only appears if the server has not answered after this long. */
const SHOW_AFTER_MS = 1200;

type Phase = 'checking' | 'ready' | 'gave-up';

const realDeps = {
  fetchFn: (url: string, init: { signal: AbortSignal }) => fetch(url, { signal: init.signal, cache: 'no-store' }),
  sleep: (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => (clearTimeout(t), reject(signal.reason)), { once: true });
    }),
  now: () => Date.now(),
};

/**
 * Holds the page back while a sleeping API host (Render free tier) boots, so the first screen is a
 * clear "waking up" message instead of failed requests. It never traps anyone:
 *  - not in `vite dev` (the API is local), and not when the browser is offline (this is an
 *    offline-first app: it must open with no network at all);
 *  - invisible if the server answers within a moment, or was awake in the last 10 minutes;
 *  - "Continue anyway" is always there.
 */
export function WakeGate({ skip = false, children }: { skip?: boolean; children: ReactNode }) {
  const bypass = skip || !import.meta.env.PROD || !navigator.onLine || recentlyAwake(Date.now());
  const [phase, setPhase] = useState<Phase>('checking');
  const [visible, setVisible] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [run, setRun] = useState(0);
  const startedAt = useRef(Date.now());

  useEffect(() => {
    if (phase !== 'checking' || bypass) return;
    const ctrl = new AbortController();
    startedAt.current = Date.now();
    setElapsed(0);
    setAttempts(0);
    const showTimer = setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    const tick = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 1000);

    void wakeApi({ ...realDeps, onAttempt: setAttempts }, { base: API_BASE, signal: ctrl.signal }).then((result) => {
      if (result === 'awake') {
        markAwake(Date.now());
        setPhase('ready');
      } else if (result === 'gave-up') setPhase('gave-up');
    });

    return () => {
      ctrl.abort();
      clearTimeout(showTimer);
      clearInterval(tick);
    };
    // `run` restarts the check from the Retry button.
  }, [phase, run, bypass]);

  const proceed = useCallback(() => setPhase('ready'), []);
  const retry = useCallback(() => {
    setVisible(true);
    setPhase('checking');
    setRun((n) => n + 1);
  }, []);

  if (phase === 'ready' || bypass) return <>{children}</>;
  if (phase === 'checking' && !visible) return null;

  const failed = phase === 'gave-up';
  return (
    <section
      className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-16 text-center"
      role="status"
      aria-live="polite"
      aria-busy={!failed}
    >
      {!failed && (
        <span
          aria-hidden="true"
          className="h-10 w-10 animate-spin rounded-full border-4 border-ink-600 border-t-teal motion-reduce:animate-none"
        />
      )}
      <h1 className="font-display text-xl font-semibold">{failed ? 'The server is not answering' : 'Waking the server up'}</h1>
      <p className="text-paper/70">
        {failed
          ? 'It has been more than two minutes. The server may be down, or your connection may be weak.'
          : 'The demo server sleeps when nobody is using it. The first visit after a break takes up to a minute while it starts.'}
      </p>
      {!failed && (
        <p className="num text-sm text-paper/70">
          {elapsed} s{attempts > 0 ? ` · checked ${attempts} ${attempts === 1 ? 'time' : 'times'}` : ''}
        </p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        {failed && (
          <button type="button" onClick={retry} className="min-h-11 rounded-full border-2 border-teal bg-teal px-5 text-sm font-semibold text-ink">
            Try again
          </button>
        )}
        <button type="button" onClick={proceed} className="min-h-11 rounded-full border-2 border-ink-600 px-5 text-sm font-semibold">
          Continue anyway
        </button>
      </div>
    </section>
  );
}
