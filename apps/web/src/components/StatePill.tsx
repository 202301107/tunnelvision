import type { PolicyState } from '@tunnelvision/sdk';

/**
 * The state is always written out in words, and each state has its own shape and fill, so it is
 * readable without relying on colour (amber vs teal) alone.
 */
export const STATE_META: Record<PolicyState, { word: string; note: string; icon: string; cls: string }> = {
  NORMAL: { word: 'NORMAL', note: 'Online', icon: '●', cls: 'border-teal text-teal' },
  PREPARE: { word: 'PREPARE', note: 'Packing for a drop', icon: '▲', cls: 'border-amber bg-amber text-ink' },
  DARK: { word: 'DARK', note: 'Offline, using cache', icon: '■', cls: 'border-paper bg-paper text-ink' },
  RECOVER: { word: 'RECOVER', note: 'Back, syncing', icon: '◆', cls: 'border-teal bg-teal/15 text-teal' },
};

export function StatePill({ state }: { state: PolicyState }) {
  const m = STATE_META[state];
  return (
    <div
      role="status"
      aria-label={`Connection state: ${m.word}, ${m.note}`}
      className={`inline-flex min-h-11 items-center gap-2 rounded-full border-2 px-4 ${m.cls}`}
    >
      <span aria-hidden="true" className="text-sm">
        {m.icon}
      </span>
      <span className="font-display text-base font-bold tracking-wider">{m.word}</span>
      <span className="text-sm font-medium">{m.note}</span>
    </div>
  );
}
