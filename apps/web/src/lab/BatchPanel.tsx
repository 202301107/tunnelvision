import { useState } from 'react';
import { BATCH_SEEDS } from './controller';
import { saveJson, saveMarkdown } from './download';
import { aggregate, EXTRA_METRICS, METRICS, formatValue, toMarkdown, type Stat, type Unit } from './metrics';
import { useLab } from './labStore';

const pm = (s: Stat, unit: Unit): string => `${formatValue(s.mean, unit)} ± ${formatValue(s.std, unit)}`;

/** Run 5×: progress while it runs, then the table (mean ± std) and the export buttons. */
export function BatchPanel() {
  const batch = useLab((s) => s.batch);
  const [copied, setCopied] = useState(false);
  if (!batch) return null;

  const result = batch.result;
  const rows = result ? aggregate(result.runs, [...METRICS, ...EXTRA_METRICS]) : [];
  const markdown = result ? toMarkdown(result) : '';

  return (
    <section aria-labelledby="batch-h" className="rounded-2xl border border-ink-600 bg-ink-800 p-4">
      <h2 id="batch-h" className="font-display text-lg font-bold">
        Run {batch.total}×{result ? `: ${result.traceId}` : ''}
      </h2>

      {batch.status === 'running' && (
        <p role="status" className="mt-2 flex items-center gap-2 text-sm">
          <span aria-hidden="true" className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-paper/30 border-t-amber" />
          Run {Math.min(batch.done + 1, batch.total)} of {batch.total} (seed {batch.seed}) · {batch.done} finished · {batch.elapsedSec.toFixed(0)} s elapsed
        </p>
      )}
      {batch.status === 'error' && (
        <p role="alert" className="mt-2 text-sm font-semibold text-amber">
          The batch stopped after {batch.done} of {batch.total} runs: {batch.error}
        </p>
      )}

      {result && (
        <>
          <p className="mt-1 text-sm text-paper/70">
            Seeds {result.seeds.join(', ')} · {result.runs.every((r) => r.cleanStart) ? 'every run started clean' : 'WARNING: a run did not start clean'} · took{' '}
            {result.wallSeconds} s on this machine
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <caption className="sr-only">Mean and standard deviation per metric over {result.runs.length} runs</caption>
              <thead>
                <tr className="border-b-2 border-ink-600">
                  <th scope="col" className="py-2 pr-3">Metric</th>
                  <th scope="col" className="py-2 pr-3">Reactive</th>
                  <th scope="col" className="py-2 pr-3">Tunnelvision</th>
                  <th scope="col" className="py-2">Change</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.def.key} className="border-b border-ink-600/60">
                    <th scope="row" className="py-2 pr-3 font-medium">{r.def.label}</th>
                    <td className="num py-2 pr-3">{pm(r.reactive, r.def.unit)}</td>
                    <td className="num py-2 pr-3">{pm(r.predictive, r.def.unit)}</td>
                    <td className="num py-2 font-semibold">
                      {r.delta.words} <span className="font-normal text-paper/70">({r.delta.verdict})</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-paper/60">Mean ± sample standard deviation (n−1) over {result.runs.length} runs.</p>

          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="min-h-11 rounded-full border-2 border-paper/40 px-4 text-sm font-semibold" onClick={() => saveMarkdown(result)}>
              Download Markdown
            </button>
            <button type="button" className="min-h-11 rounded-full border-2 border-paper/40 px-4 text-sm font-semibold" onClick={() => saveJson(result)}>
              Download JSON
            </button>
            <button
              type="button"
              className="min-h-11 rounded-full border-2 border-teal px-4 text-sm font-semibold text-teal"
              onClick={() => void navigator.clipboard.writeText(markdown).then(() => setCopied(true), () => setCopied(false))}
            >
              {copied ? 'Copied ✓' : 'Copy Markdown'}
            </button>
          </div>
          <label className="mt-3 block text-xs text-paper/70">
            Markdown for slides
            <textarea
              readOnly
              value={markdown}
              rows={Math.min(24, markdown.split('\n').length)}
              data-testid="lab-markdown"
              className="num mt-1 w-full rounded-xl border-2 border-ink-600 bg-ink p-3 text-xs text-paper"
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
        </>
      )}
      <p className="mt-2 text-xs text-paper/50">Seeds used: {BATCH_SEEDS.join(', ')}.</p>
    </section>
  );
}
