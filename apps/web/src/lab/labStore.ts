import { create } from 'zustand';
import type { TraceSample } from '@tunnelvision/sdk';
import type { LabRun } from './engine';
import type { Side } from './labApi';
import type { BatchResult, RunMetrics, SideMetrics } from './metrics';

export type Phase = 'loading' | 'ready' | 'running' | 'paused' | 'finished' | 'batch' | 'error';

export interface BatchProgress {
  total: number;
  /** Runs finished so far. */
  done: number;
  /** Seed of the run in progress. */
  seed: number;
  runs: RunMetrics[];
  startedAtMs: number;
  /** Wall seconds so far, updated while it runs. */
  elapsedSec: number;
  status: 'running' | 'done' | 'error';
  error?: string;
  result?: BatchResult;
}

export interface LabState {
  traceId: string;
  trace?: TraceSample[];
  seed: number;
  speed: number;
  phase: Phase;
  error?: string;
  run?: LabRun;
  /** Trace seconds on the shared clock. */
  t: number;
  live?: Record<Side, SideMetrics>;
  /** The finished visible run. */
  result?: RunMetrics;
  batch?: BatchProgress;
}

export const useLab = create<LabState>(() => ({
  traceId: '',
  seed: 1,
  speed: 2,
  phase: 'loading',
  t: 0,
}));
