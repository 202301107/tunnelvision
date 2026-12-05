import { downscaleImage } from '@tunnelvision/sdk';
import { formatBytes } from '../lib/format';
import { ensureLogin, getJson } from './api';
import { loadTrace } from '../lib/traces';
import { buildDeclarations } from './declarations';
import {
  INITIAL,
  clearSavedProgress,
  loadProgress,
  pushToast,
  setProgress,
  type ClientMode,
  type Order,
  type Session,
} from './store';
import { getClock, getTv, startClient } from './tvClient';

// ---------------------------------------------------------------------------- queue + declarations

function undelivered(ses: Session, orders: Order[]): Order[] {
  const { progress } = ses.store.getState();
  return orders.filter((o) => !progress[o.id]?.delivered);
}

/** Tell the SDK what might be needed next, so it can pack it before the signal goes. */
function declareNeeds(ses: Session): void {
  const tv = getTv(ses);
  if (!tv) return;
  const { current, queue } = ses.store.getState();
  const next = queue.find((o) => o.id !== current?.id);
  const { items, groups } = buildDeclarations(current, next);
  tv.declare(items, { replace: true });
  ses.store.setState({ groups });
}

/** Order details through the SDK (critical): served from the prefetch cache when it was packed. */
async function fetchOrder(ses: Session, id: string, fallback?: Order): Promise<Order> {
  try {
    return await getJson<Order>(ses, `/api/orders/${id}`, { deadline: 'critical', value: 100 });
  } catch (err) {
    if (fallback) return fallback; // the list already carried everything we need to show
    throw err;
  }
}

export async function loadQueue(ses: Session): Promise<void> {
  const { orders } = await getJson<{ orders: Order[] }>(ses, '/api/orders', { deadline: 'critical', value: 100 });
  const queue = undelivered(ses, orders);
  const current = queue[0] ? await fetchOrder(ses, queue[0].id, queue[0]) : undefined;
  ses.store.setState({ queue, current });
  declareNeeds(ses);
}

// ---------------------------------------------------------------------------- boot / mode

/**
 * (Re)start the app in a mode. `fresh` also wipes caches and the outbox (a clean demo run).
 * `traceId` picks the trace for replay mode (default: the one already selected).
 */
export async function boot(ses: Session, mode: ClientMode, opts: { fresh?: boolean; traceId?: string } = {}): Promise<void> {
  const seq = ++ses.bootSeq;
  const prev = ses.store.getState();
  const traceId = opts.traceId ?? prev.traceId;

  let samples;
  if (mode === 'trace') {
    try {
      samples = await loadTrace(traceId);
    } catch (err) {
      ses.store.setState({ traceId, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    if (seq !== ses.bootSeq) return; // a newer boot superseded this one while the trace loaded
  }

  ses.store.setState({
    ...INITIAL,
    mode,
    traceId,
    traceSpeed: prev.traceSpeed,
    token: prev.token,
    progress: opts.fresh ? {} : loadProgress(ses),
  });
  if (opts.fresh) clearSavedProgress(ses);

  const { tv } = startClient(ses, mode, ses.store.getState().traceSpeed, samples);
  try {
    if (opts.fresh) await tv.reset();
    await ensureLogin(ses);
    await tv.loadZones().catch(() => 0); // keep the built-in demo zones if the API is unreachable
    await loadQueue(ses);
    if (seq === ses.bootSeq) ses.store.setState({ ready: true });
  } catch (err) {
    if (seq === ses.bootSeq) {
      ses.store.setState({
        ready: true,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

/** Start the selected trace again from t=0 with clean caches and outbox. */
export function restartTrace(ses: Session, traceId?: string): Promise<void> {
  return boot(ses, 'trace', { fresh: true, traceId });
}

// ---------------------------------------------------------------------------- the rider's actions

const uuid = (): string => crypto.randomUUID();

async function withBusy<T>(ses: Session, label: string, run: () => Promise<T>): Promise<T> {
  ses.store.setState({ busy: label });
  try {
    return await run();
  } finally {
    ses.store.setState({ busy: undefined });
  }
}

export type OtpResult = 'verified' | 'queued' | 'wrong' | 'error';

/**
 * Verify the delivery OTP. Critical. The idempotency key is passed as an option (header) AND put in
 * the body, because the API reads it from the body. Offline, it is queued and verified on sync.
 */
export async function submitOtp(ses: Session, order: Order, otp: string): Promise<OtpResult> {
  const tv = getTv(ses);
  if (!tv) return 'error';
  return withBusy(ses, 'otp', async () => {
    const key = uuid();
    const res = await tv.upload(
      `/api/orders/${order.id}/otp`,
      { otp, idempotencyKey: key },
      { idempotencyKey: key, deadline: 'critical', value: 100 }
    );
    if (res.status === 'queued') {
      setProgress(ses, order.id, { otp: 'queued' });
      pushToast(ses, 'OTP saved. It will be checked when you are back online.', 'info', 'otp');
      return 'queued';
    }
    if (res.response?.ok) {
      setProgress(ses, order.id, { otp: 'verified' });
      return 'verified';
    }
    return res.response?.status === 400 ? 'wrong' : 'error';
  });
}

async function toBase64(ses: Session, blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await ses.track(blob.arrayBuffer()));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Upload the proof photo (before-drop). When a drop is near the SDK asks for a smaller JPEG. */
export async function submitProof(ses: Session, order: Order, file: File): Promise<void> {
  const tv = getTv(ses);
  if (!tv) return;
  await withBusy(ses, 'proof', async () => {
    const quality = tv.getAdaptation().imageQuality;
    const photo = quality ? await ses.track(downscaleImage(file, quality)) : file;
    const key = uuid();
    const res = await tv.upload(
      `/api/orders/${order.id}/proof`,
      { photoBase64: await toBase64(ses, photo), contentType: photo.type || 'image/jpeg', idempotencyKey: key },
      { idempotencyKey: key, deadline: 'before-drop', value: 60 }
    );
    setProgress(ses, order.id, {
      proof: { status: res.status, bytes: photo.size, previewUrl: URL.createObjectURL(photo) },
    });
    if (photo.size < file.size) {
      pushToast(ses, `Photo shrunk ${formatBytes(file.size)} → ${formatBytes(photo.size)} to fit the signal.`, 'info', 'photo');
    }
    if (res.status === 'queued') pushToast(ses, 'Photo saved. It will upload when you are back online.', 'info', 'photo');
  });
}

export async function markDelivered(ses: Session, order: Order): Promise<void> {
  const tv = getTv(ses);
  if (!tv) return;
  await withBusy(ses, 'deliver', async () => {
    const key = uuid();
    const res = await tv.upload(
      `/api/orders/${order.id}/deliver`,
      { idempotencyKey: key },
      { idempotencyKey: key, deadline: 'critical', value: 100 }
    );
    setProgress(ses, order.id, { delivered: res.status });
    if (res.status === 'queued') pushToast(ses, 'Delivery saved. It will sync when you are back online.', 'info', 'deliver');
  });
}

/** Move to the next order. Its details were packed before the drop, so this works offline. */
export async function nextOrder(ses: Session): Promise<void> {
  const { queue, current } = ses.store.getState();
  const rest = queue.filter((o) => o.id !== current?.id);
  const upcoming = rest[0];
  ses.store.setState({ queue: rest, current: undefined });
  if (upcoming) {
    const order = await withBusy(ses, 'next', () => fetchOrder(ses, upcoming.id, upcoming));
    ses.store.setState({ current: order });
  }
  declareNeeds(ses);
}

/** Whether the trace clock is the thing that is paused (so requests will hang until it resumes). */
export const isTracePaused = (ses: Session): boolean => !!getClock(ses) && !ses.store.getState().tracePlaying;
