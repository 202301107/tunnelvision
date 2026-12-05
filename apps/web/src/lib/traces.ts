import type { TraceSample } from '@tunnelvision/sdk';
import { buildDemoTrace } from './demoTrace';

/** The route built into the app (it crosses the three seeded zones). Always available. */
export const BUILTIN_TRACE_ID = 'builtin';

/**
 * Every trace in the repo's traces/ folder, as lazy chunks (only the one you pick is loaded).
 * Drop a recorded file in traces/ and it appears in the picker after a rebuild / dev-server restart.
 */
const FILES = import.meta.glob<TraceSample[]>('../../../../traces/*.json', { import: 'default' });

const baseName = (path: string): string => path.replace(/^.*\//, '').replace(/\.json$/, '');

export interface TraceOption {
  id: string;
  label: string;
}

export const TRACE_OPTIONS: readonly TraceOption[] = [
  { id: BUILTIN_TRACE_ID, label: 'Built-in demo route' },
  ...Object.keys(FILES)
    .sort()
    .map((path) => ({ id: baseName(path), label: baseName(path) })),
];

/** Only the files in traces/ (no built-in route): what the Lab offers. */
export const FILE_TRACE_OPTIONS: readonly TraceOption[] = TRACE_OPTIONS.filter((o) => o.id !== BUILTIN_TRACE_ID);

const NUMERIC = ['t', 'lat', 'lng', 'speed', 'heading', 'downKbps', 'upKbps', 'rttMs', 'loss'] as const;

/** Shape check for a trace file: a non-empty array of samples with increasing `t`. Returns an error message, or null. */
export function traceProblem(data: unknown): string | null {
  if (!Array.isArray(data) || data.length === 0) return 'not a non-empty array';
  let prev = -Infinity;
  for (let i = 0; i < data.length; i++) {
    const s = data[i] as Record<string, unknown> | null;
    if (!s || typeof s !== 'object') return `sample ${i} is not an object`;
    for (const key of NUMERIC) {
      if (typeof s[key] !== 'number' || !Number.isFinite(s[key])) return `sample ${i} has no numeric "${key}"`;
    }
    if ((s.t as number) <= prev) return `sample ${i}: "t" must increase`;
    prev = s.t as number;
  }
  return null;
}

/** Load a trace by id. Throws with a readable message when the file is missing or malformed. */
export async function loadTrace(id: string): Promise<TraceSample[]> {
  if (id === BUILTIN_TRACE_ID) return buildDemoTrace();
  const entry = Object.entries(FILES).find(([path]) => baseName(path) === id);
  if (!entry) throw new Error(`No trace called "${id}" in traces/`);
  const data = await entry[1]();
  const problem = traceProblem(data);
  if (problem) throw new Error(`traces/${id}.json is not a valid trace: ${problem}`);
  return data;
}
