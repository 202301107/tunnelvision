import { useEffect } from 'react';
import { BatchPanel } from '../lab/BatchPanel';
import { disposeLab, initLab } from '../lab/controller';
import { DeltaColumn } from '../lab/DeltaColumn';
import { useLab } from '../lab/labStore';
import { Scoreboard } from '../lab/Scoreboard';
import { SidePanel } from '../lab/SidePanel';
import { Timeline } from '../lab/Timeline';
import { TopBar } from '../lab/TopBar';

/** Trace Replay Lab: the same app twice, on one clock and one trace, with a scripted rider. */
export function LabPage() {
  const trace = useLab((s) => s.trace);
  const run = useLab((s) => s.run);
  const t = useLab((s) => s.t);
  const live = useLab((s) => s.live);
  const phase = useLab((s) => s.phase);
  const error = useLab((s) => s.error);
  const partial = phase === 'running' || phase === 'paused';

  useEffect(() => {
    void initLab();
    return () => void disposeLab();
  }, []);

  return (
    <div className="mx-auto flex max-w-[1800px] flex-col gap-4">
      <h1 className="font-display text-2xl font-bold">Trace Replay Lab</h1>
      <TopBar />
      {error && (
        <p role="alert" className="rounded-2xl border-2 border-amber p-3 text-sm font-semibold text-amber">
          {error}
        </p>
      )}
      {trace && <Timeline trace={trace} steps={run?.steps ?? []} t={t} />}

      {phase === 'batch' ? (
        <p className="rounded-2xl border border-ink-600 p-6 text-center text-paper/80">
          Running the batch headlessly on the virtual clock. The side-by-side view comes back when it is done.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(280px,340px)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-3">
            <SidePanel side="reactive" />
            <Scoreboard title="Reactive" m={live?.reactive} partial={partial} />
          </div>
          <div className="order-first xl:order-none">
            <DeltaColumn reactive={live?.reactive} predictive={live?.predictive} partial={partial} />
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <SidePanel side="predictive" />
            <Scoreboard title="Tunnelvision" m={live?.predictive} partial={partial} />
          </div>
        </div>
      )}
      <BatchPanel />
    </div>
  );
}
