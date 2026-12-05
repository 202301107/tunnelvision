import { createContext, useContext } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';
import type { Tunnelvision } from '@tunnelvision/sdk';
import type { Clock, Emulator } from '@tunnelvision/sdk';
import type { Forecast, Plan, PolicyState, TvStats } from '@tunnelvision/sdk';
import type { LatLng } from '../lib/geo';

export type ClientMode = 'live' | 'trace';

export interface OrderItem {
  name: string;
  qty: number;
}

export interface Order {
  id: string;
  status: string;
  customer_name: string;
  address: string;
  lat: number;
  lng: number;
  items: OrderItem[];
}

export interface OrderProgress {
  otp?: 'verified' | 'queued';
  proof?: { status: 'sent' | 'queued'; bytes: number; previewUrl?: string };
  delivered?: 'sent' | 'queued';
}

/** A row in the "what is being packed" list: one or more declared items shown as one line. */
export interface PlanGroup {
  id: string;
  label: string;
  /** Short noun used in toasts: "next order", "map". */
  short: string;
  ids: string[];
}

export interface Toast {
  id: number;
  key?: string;
  text: string;
  tone: 'info' | 'safe' | 'warn';
}

export interface Position extends LatLng {
  speedMps: number;
  headingDeg: number;
}

export interface RiderState {
  // session
  ready: boolean;
  error?: string;
  token?: string;
  riderName?: string;
  mode: ClientMode;
  // dev trace replay
  traceSpeed: number;
  /** Which trace the replay uses: BUILTIN_TRACE_ID or a file name from traces/. */
  traceId: string;
  tracePlaying: boolean;
  traceT: number;
  traceLength: number;
  traceLabel?: string;
  simDownKbps?: number;
  // sdk view
  tvState: PolicyState;
  forecast?: Forecast;
  plan?: Plan;
  prefetched: string[];
  groups: PlanGroup[];
  stats?: TvStats;
  pending: number;
  position?: Position;
  gpsError?: string;
  // orders
  queue: Order[];
  current?: Order;
  progress: Record<string, OrderProgress>;
  busy?: string;
  /** Lab: how many of the map's tiles have loaded. */
  mapTiles?: { loaded: number; total: number };
  // ui
  toasts: Toast[];
}

export const INITIAL: RiderState = {
  ready: false,
  mode: 'live',
  traceSpeed: 2,
  traceId: 'builtin',
  tracePlaying: false,
  traceT: 0,
  traceLength: 0,
  tvState: 'NORMAL',
  prefetched: [],
  groups: [],
  pending: 0,
  queue: [],
  progress: {},
  toasts: [],
};

// ---------------------------------------------------------------------------- sessions

/** What the app keeps for one running client: the SDK instance and its emulator, if any. */
export interface Client {
  tv: Tunnelvision;
  clock?: Clock;
  emulator?: Emulator;
  dispose(): void;
}

/**
 * One running copy of the Rider app: its own store, SDK client and storage. The real app uses the
 * default session; the Lab creates one per side so the two never share state.
 */
export interface Session {
  readonly id: string;
  readonly store: StoreApi<RiderState>;
  /** Keep the token and delivery progress in localStorage (the real app). The Lab keeps them in memory. */
  readonly persist: boolean;
  /** Lab: wrap real async work (image/file reads) so a virtual clock can wait for it. */
  readonly track: <T>(op: Promise<T>) => Promise<T>;
  /** Lab: the scenario requests map tiles itself, so the map component draws no tile layer. */
  readonly scriptedMap: boolean;
  /** Which SDK mode this copy of the app runs. */
  readonly sdkMode: 'predictive' | 'reactive';
  client?: Client;
  bootSeq: number;
  nextToastId: number;
}

export interface SessionOptions {
  id: string;
  persist?: boolean;
  track?: Session['track'];
  scriptedMap?: boolean;
  sdkMode?: 'predictive' | 'reactive';
}

export function createSession(opts: SessionOptions): Session {
  return {
    id: opts.id,
    store: createStore<RiderState>(() => ({ ...INITIAL })),
    persist: opts.persist ?? true,
    track: opts.track ?? (<T,>(op: Promise<T>): Promise<T> => op),
    scriptedMap: opts.scriptedMap ?? false,
    sdkMode: opts.sdkMode ?? 'predictive',
    bootSeq: 0,
    nextToastId: 1,
  };
}

/** The Rider app at "/" runs on this one. */
export const defaultSession: Session = createSession({ id: 'default' });

export const SessionContext = createContext<Session>(defaultSession);
export const useSession = (): Session => useContext(SessionContext);

const identity = (s: RiderState): RiderState => s;

/** Read this session's state (the one provided by the nearest SessionContext). */
export function useRider(): RiderState;
export function useRider<T>(selector: (s: RiderState) => T): T;
export function useRider<T>(selector?: (s: RiderState) => T): T | RiderState {
  const { store } = useSession();
  return useStore(store, (selector ?? identity) as (s: RiderState) => T | RiderState);
}

// ---------------------------------------------------------------------------- toasts

const TOAST_MS = 6500;

/** Show a toast. Toasts sharing a `key` replace each other (so a progress message updates in place). */
export function pushToast(ses: Session, text: string, tone: Toast['tone'] = 'info', key?: string): void {
  const id = ses.nextToastId++;
  ses.store.setState((s) => ({
    toasts: [...s.toasts.filter((t) => !key || t.key !== key), { id, key, text, tone }].slice(-3),
  }));
  setTimeout(() => dismissToast(ses, id), TOAST_MS);
}

export function dismissToast(ses: Session, id: number): void {
  ses.store.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

// ---------------------------------------------------------------------------- progress persistence

const PROGRESS_KEY = 'tv.progress';

/** Delivered/OTP/proof progress survives a reload, so a queued write is never shown as undone. */
export function loadProgress(ses: Session): Record<string, OrderProgress> {
  if (!ses.persist) return {};
  try {
    return JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? '{}') as Record<string, OrderProgress>;
  } catch {
    return {};
  }
}

export function saveProgress(ses: Session, progress: Record<string, OrderProgress>): void {
  if (!ses.persist) return;
  try {
    const slim = Object.fromEntries(
      Object.entries(progress).map(([id, p]) => [id, { ...p, proof: p.proof && { ...p.proof, previewUrl: undefined } }])
    );
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(slim));
  } catch {
    /* storage full or unavailable: progress is a convenience, not the source of truth */
  }
}

export function clearSavedProgress(ses: Session): void {
  if (ses.persist) localStorage.removeItem(PROGRESS_KEY);
}

export function setProgress(ses: Session, orderId: string, patch: Partial<OrderProgress>): void {
  ses.store.setState((s) => {
    const progress = { ...s.progress, [orderId]: { ...s.progress[orderId], ...patch } };
    saveProgress(ses, progress);
    return { progress };
  });
}
