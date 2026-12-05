import type { ZoneReport } from './recorder';
import { ensureLogin } from '../state/api';
import { API_BASE } from '../state/tvClient';
import { defaultSession } from '../state/store';

const CONCURRENCY = 4;

async function post(report: ZoneReport): Promise<boolean> {
  const send = (): Promise<Response> =>
    fetch(`${API_BASE}/api/zones/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${defaultSession.store.getState().token ?? ''}` },
      // Exactly the three anonymous fields: no coordinates, no time, no identity.
      body: JSON.stringify({ geohash7: report.geohash7, kbps: report.kbps, success: report.success }),
    });
  try {
    let res = await send();
    if (res.status === 401) {
      await ensureLogin(defaultSession, true);
      res = await send();
    }
    return res.ok;
  } catch {
    return false;
  }
}

/** Send reports a few at a time, calling `onProgress` as they finish. Returns the final counts. */
export async function sendReports(
  reports: readonly ZoneReport[],
  onProgress: (done: { sent: number; failed: number }) => void
): Promise<{ sent: number; failed: number }> {
  await ensureLogin(defaultSession);
  const count = { sent: 0, failed: 0 };
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < reports.length) {
      const ok = await post(reports[next++]);
      if (ok) count.sent++;
      else count.failed++;
      onProgress({ ...count });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, reports.length) }, worker));
  return count;
}
