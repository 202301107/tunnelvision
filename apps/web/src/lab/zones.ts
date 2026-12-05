import type { TraceSample } from '@tunnelvision/sdk';

export interface Span {
  from: number;
  /** Exclusive end: the first second after the span. */
  to: number;
  kind: 'outage' | 'weak';
  label?: string;
}

/** A second counts as weak when it is slow, laggy or lossy, but not gone. */
const isWeak = (s: TraceSample): boolean => s.downKbps > 0 && (s.downKbps < 1000 || s.rttMs > 250 || s.loss >= 0.05);

/** Stretches of the trace with no signal (down 0) or a weak one, for the timeline. */
export function zoneSpans(trace: readonly TraceSample[]): Span[] {
  const spans: Span[] = [];
  let open: Span | undefined;
  for (const s of trace) {
    const kind = s.downKbps <= 0 ? 'outage' : isWeak(s) ? 'weak' : undefined;
    if (open && open.kind === kind) {
      open.to = s.t + 1;
      open.label ??= s.label;
      continue;
    }
    open = kind ? { from: s.t, to: s.t + 1, kind, label: s.label } : undefined;
    if (open) spans.push(open);
  }
  return spans;
}
