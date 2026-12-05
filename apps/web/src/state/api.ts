import type { Deadline } from '@tunnelvision/sdk';
import { API_BASE, getTv } from './tvClient';
import { useRider } from './store';

const TOKEN_KEY = 'tv.token';

export const DEMO_LOGIN = { username: 'rider1', password: 'demo123' };

/**
 * Sign in as the demo rider. This is the one request that does not go through the SDK: it has to
 * happen before the SDK has a token to attach, and a login that is "queued for later" is
 * meaningless. A stored token is reused, so a reload while offline still works.
 */
export async function ensureLogin(force = false): Promise<void> {
  if (!force) {
    const stored = localStorage.getItem(TOKEN_KEY);
    if (stored) {
      useRider.setState({ token: stored });
      return;
    }
  }
  const res = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(DEMO_LOGIN),
  });
  if (!res.ok) throw new Error(`Sign-in failed (HTTP ${res.status})`);
  const body = (await res.json()) as { token: string; rider: { name: string } };
  localStorage.setItem(TOKEN_KEY, body.token);
  useRider.setState({ token: body.token, riderName: body.rider.name });
}

/** GET JSON through the SDK. Re-signs in once if the token was rejected. */
export async function getJson<T>(url: string, opts: { deadline: Deadline; value: number }): Promise<T> {
  const tv = getTv();
  if (!tv) throw new Error('Not ready');
  let res = await tv.fetch(url, opts);
  if (res.status === 401) {
    localStorage.removeItem(TOKEN_KEY);
    await ensureLogin(true);
    res = await tv.fetch(url, opts);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return (await res.json()) as T;
}
