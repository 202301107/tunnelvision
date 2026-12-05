/** 0 B, 812 B, 412 KB, 3.1 MB. Binary units (1 KB = 1024 B), one decimal only where it helps. */
export function formatBytes(bytes: number): string {
  const n = Math.max(0, Math.round(bytes));
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  const mb = n / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export function formatKbps(kbps: number): string {
  const k = Math.max(0, Math.round(kbps));
  return k >= 1000 ? `${(k / 1000).toFixed(1)} Mbps` : `${k} kbps`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}

/** "1 action waiting to sync" / "2 actions waiting to sync". */
export function waitingLabel(pending: number): string {
  return `${pending} ${plural(pending, 'action')} waiting to sync`;
}

/** Whole seconds to show in a countdown: never shows 0 while there is still time left. */
export function countdownSec(etaDarkSec: number): number {
  return Math.max(0, Math.ceil(etaDarkSec));
}
