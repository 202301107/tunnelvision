import { downscaleImage } from '@tunnelvision/sdk';
import { formatBytes } from '../lib/format';
import { ensureLogin, getJson } from './api';
import { buildDeclarations } from './declarations';
import {
  INITIAL,
  loadProgress,
  pushToast,
  setProgress,
  useRider,
  type ClientMode,
  type Order,
} from './store';
import { getClock, getTv, startClient } from './tvClient';

// ---------------------------------------------------------------------------- queue + declarations

function undelivered(orders: Order[]): Order[] {
  const { progress } = useRider.getState();
  return orders.filter((o) => !progress[o.id]?.delivered);
}

/** Tell the SDK what might be needed next, so it can pack it before the signal goes. */
function declareNeeds(): void {
  const tv = getTv();
  if (!tv) return;
  const { current, queue } = useRider.getState();
  const next = queue.find((o) => o.id !== current?.id);
  const { items, groups } = buildDeclarations(current, next);
  tv.declare(items, { replace: true });
  useRider.setState({ groups });
}

/** Order details through the SDK (critical): served from the prefetch cache when it was packed. */
async function fetchOrder(id: string, fallback?: Order): Promise<Order> {
  try {
    return await getJson<Order>(`/api/orders/${id}`, { deadline: 'critical', value: 100 });
  } catch (err) {
    if (fallback) return fallback; // the list already carried everything we need to show
    throw err;
  }
}

export async function loadQueue(): Promise<void> {
  const { orders } = await getJson<{ orders: Order[] }>('/api/orders', { deadline: 'critical', value: 100 });
  const queue = undelivered(orders);
  const current = queue[0] ? await fetchOrder(queue[0].id, queue[0]) : undefined;
  useRider.setState({ queue, current });
  declareNeeds();
}

// ---------------------------------------------------------------------------- boot / mode

/** (Re)start the app in a mode. `fresh` also wipes caches and the outbox (a clean demo run). */
export async function boot(mode: ClientMode, opts: { fresh?: boolean } = {}): Promise<void> {
  const prev = useRider.getState();
  useRider.setState({
    ...INITIAL,
    mode,
    traceSpeed: prev.traceSpeed,
    token: prev.token,
    progress: opts.fresh ? {} : loadProgress(),
  });
  if (opts.fresh) localStorage.removeItem('tv.progress');

  const { tv } = startClient(mode, useRider.getState().traceSpeed);
  try {
    if (opts.fresh) await tv.reset();
    await ensureLogin();
    await tv.loadZones().catch(() => 0); // keep the built-in demo zones if the API is unreachable
    await loadQueue();
    useRider.setState({ ready: true });
  } catch (err) {
    useRider.setState({
      ready: true,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function restartTrace(): Promise<void> {
  return boot('trace', { fresh: true });
}

// ---------------------------------------------------------------------------- the rider's actions

const uuid = (): string => crypto.randomUUID();

async function withBusy<T>(label: string, run: () => Promise<T>): Promise<T> {
  useRider.setState({ busy: label });
  try {
    return await run();
  } finally {
    useRider.setState({ busy: undefined });
  }
}

export type OtpResult = 'verified' | 'queued' | 'wrong' | 'error';

/**
 * Verify the delivery OTP. Critical. The idempotency key is passed as an option (header) AND put in
 * the body, because the API reads it from the body. Offline, it is queued and verified on sync.
 */
export async function submitOtp(order: Order, otp: string): Promise<OtpResult> {
  const tv = getTv();
  if (!tv) return 'error';
  return withBusy('otp', async () => {
    const key = uuid();
    const res = await tv.upload(
      `/api/orders/${order.id}/otp`,
      { otp, idempotencyKey: key },
      { idempotencyKey: key, deadline: 'critical', value: 100 }
    );
    if (res.status === 'queued') {
      setProgress(order.id, { otp: 'queued' });
      pushToast('OTP saved. It will be checked when you are back online.', 'info', 'otp');
      return 'queued';
    }
    if (res.response?.ok) {
      setProgress(order.id, { otp: 'verified' });
      return 'verified';
    }
    return res.response?.status === 400 ? 'wrong' : 'error';
  });
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Upload the proof photo (before-drop). When a drop is near the SDK asks for a smaller JPEG. */
export async function submitProof(order: Order, file: File): Promise<void> {
  const tv = getTv();
  if (!tv) return;
  await withBusy('proof', async () => {
    const quality = tv.getAdaptation().imageQuality;
    const photo = quality ? await downscaleImage(file, quality) : file;
    const key = uuid();
    const res = await tv.upload(
      `/api/orders/${order.id}/proof`,
      { photoBase64: await toBase64(photo), contentType: photo.type || 'image/jpeg', idempotencyKey: key },
      { idempotencyKey: key, deadline: 'before-drop', value: 60 }
    );
    setProgress(order.id, {
      proof: { status: res.status, bytes: photo.size, previewUrl: URL.createObjectURL(photo) },
    });
    if (photo.size < file.size) {
      pushToast(`Photo shrunk ${formatBytes(file.size)} → ${formatBytes(photo.size)} to fit the signal.`, 'info', 'photo');
    }
    if (res.status === 'queued') pushToast('Photo saved. It will upload when you are back online.', 'info', 'photo');
  });
}

export async function markDelivered(order: Order): Promise<void> {
  const tv = getTv();
  if (!tv) return;
  await withBusy('deliver', async () => {
    const key = uuid();
    const res = await tv.upload(
      `/api/orders/${order.id}/deliver`,
      { idempotencyKey: key },
      { idempotencyKey: key, deadline: 'critical', value: 100 }
    );
    setProgress(order.id, { delivered: res.status });
    if (res.status === 'queued') pushToast('Delivery saved. It will sync when you are back online.', 'info', 'deliver');
  });
}

/** Move to the next order. Its details were packed before the drop, so this works offline. */
export async function nextOrder(): Promise<void> {
  const { queue, current } = useRider.getState();
  const rest = queue.filter((o) => o.id !== current?.id);
  const upcoming = rest[0];
  useRider.setState({ queue: rest, current: undefined });
  if (upcoming) {
    const order = await withBusy('next', () => fetchOrder(upcoming.id, upcoming));
    useRider.setState({ current: order });
  }
  declareNeeds();
}

/** Whether the trace clock is the thing that is paused (so requests will hang until it resumes). */
export const isTracePaused = (): boolean => !!getClock() && !useRider.getState().tracePlaying;
