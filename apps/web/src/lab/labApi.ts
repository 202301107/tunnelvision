import { ensureLogin } from '../state/api';
import { API_BASE } from '../state/tvClient';
import { defaultSession } from '../state/store';

export type Side = 'reactive' | 'predictive';
export const SIDES: readonly Side[] = ['reactive', 'predictive'];

export interface LabOrder {
  id: string;
  otp: string;
}

export interface LabSideSetup {
  token: string;
  orders: LabOrder[];
}

async function authed(path: string, init: RequestInit = {}): Promise<Response> {
  await ensureLogin(defaultSession);
  const call = (): Promise<Response> =>
    fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${defaultSession.store.getState().token ?? ''}` },
    });
  let res = await call();
  if (res.status === 401) {
    await ensureLogin(defaultSession, true);
    res = await call();
  }
  return res;
}

/**
 * Give each side a fresh rider and fresh copies of the scenario's orders (and throw away the last
 * run's). Returns a token per side and the plain OTPs from the seeded database.
 */
export async function resetLabDb(): Promise<Record<Side, LabSideSetup>> {
  const res = await authed('/api/lab/reset', { method: 'POST' });
  if (res.status === 404) throw new Error('The API has the Lab helpers switched off (LAB_ENABLED=false).');
  const body = (await res.json().catch(() => ({}))) as { sides?: Record<Side, LabSideSetup>; error?: string };
  if (!res.ok || !body.sides) throw new Error(body.error ?? `Lab reset failed (HTTP ${res.status})`);
  return body.sides;
}

export interface ServerEvent {
  orderId: string;
  type: string;
  count: number;
}

/** What the server recorded for a side's orders. */
export async function fetchServerEvents(side: Side): Promise<ServerEvent[]> {
  const res = await authed(`/api/lab/events?side=${side}`);
  if (!res.ok) throw new Error(`Could not read server events (HTTP ${res.status})`);
  return ((await res.json()) as { events: ServerEvent[] }).events;
}
