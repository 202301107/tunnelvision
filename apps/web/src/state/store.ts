import { create } from 'zustand';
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
  // ui
  toasts: Toast[];
}

export const INITIAL: RiderState = {
  ready: false,
  mode: 'live',
  traceSpeed: 2,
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

export const useRider = create<RiderState>(() => ({ ...INITIAL }));

// ---------------------------------------------------------------------------- toasts

let nextToastId = 1;
const TOAST_MS = 6500;

/** Show a toast. Toasts sharing a `key` replace each other (so a progress message updates in place). */
export function pushToast(text: string, tone: Toast['tone'] = 'info', key?: string): void {
  const id = nextToastId++;
  useRider.setState((s) => ({
    toasts: [...s.toasts.filter((t) => !key || t.key !== key), { id, key, text, tone }].slice(-3),
  }));
  setTimeout(() => dismissToast(id), TOAST_MS);
}

export function dismissToast(id: number): void {
  useRider.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

// ---------------------------------------------------------------------------- progress persistence

const PROGRESS_KEY = 'tv.progress';

/** Delivered/OTP/proof progress survives a reload, so a queued write is never shown as undone. */
export function loadProgress(): Record<string, OrderProgress> {
  try {
    return JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? '{}') as Record<string, OrderProgress>;
  } catch {
    return {};
  }
}

export function saveProgress(progress: Record<string, OrderProgress>): void {
  try {
    const slim = Object.fromEntries(
      Object.entries(progress).map(([id, p]) => [id, { ...p, proof: p.proof && { ...p.proof, previewUrl: undefined } }])
    );
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(slim));
  } catch {
    /* storage full or unavailable: progress is a convenience, not the source of truth */
  }
}

export function setProgress(orderId: string, patch: Partial<OrderProgress>): void {
  useRider.setState((s) => {
    const progress = { ...s.progress, [orderId]: { ...s.progress[orderId], ...patch } };
    saveProgress(progress);
    return { progress };
  });
}
