import { dismissToast, useRider, useSession, type Toast } from '../state/store';

const TONE: Record<Toast['tone'], string> = {
  info: 'border-ink-600 bg-ink-700',
  safe: 'border-teal bg-ink-700',
  warn: 'border-amber bg-ink-700',
};
const ICON: Record<Toast['tone'], string> = { info: 'ℹ', safe: '✓', warn: '▲' };

/** `contained` pins the toasts to the nearest positioned ancestor (a Lab panel) instead of the window. */
export function Toasts({ contained = false }: { contained?: boolean }) {
  const ses = useSession();
  const toasts = useRider((s) => s.toasts);
  return (
    <div
      aria-live="polite"
      role="region"
      aria-label="Notifications"
      className={`pointer-events-none ${contained ? 'absolute' : 'fixed'} inset-x-0 bottom-0 z-[1000] mx-auto flex max-w-md flex-col gap-2 p-3`}
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-3 rounded-2xl border-2 p-3 shadow-lg ${TONE[t.tone]}`}
        >
          <span aria-hidden="true" className="mt-0.5">
            {ICON[t.tone]}
          </span>
          <p className="flex-1 text-sm">{t.text}</p>
          <button
            type="button"
            onClick={() => dismissToast(ses, t.id)}
            aria-label="Dismiss notification"
            className="-m-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
