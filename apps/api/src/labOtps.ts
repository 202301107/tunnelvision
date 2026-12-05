import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where `npm run seed` writes the plain OTPs (gitignored; the database only stores their hashes). */
export const CREDENTIALS_FILE =
  process.env.DEMO_CREDENTIALS_FILE ??
  resolve(dirname(fileURLToPath(import.meta.url)), '../../../DEMO_CREDENTIALS.local.md');

/** Every seeded order id (apps/api/scripts/seed.ts). */
export const SEEDED_ORDER_IDS = ['ord_001', 'ord_002', 'ord_003', 'ord_004', 'ord_005', 'ord_006'] as const;

/**
 * A 4-digit OTP that is a pure function of a secret and the order id. A hosted deploy seeds with
 * these (SEED_DERIVED_OTPS=true) because the machine that seeds is not the machine that serves, so
 * the credentials file does not travel: the server re-derives the same OTPs from JWT_SECRET.
 */
export function deriveOtp(secret: string, orderId: string): string {
  const digest = createHmac('sha256', secret).update(`otp:${orderId}`).digest();
  return String(1000 + (digest.readUInt32BE(0) % 9000));
}

/** Parse the "Order OTPs" table of DEMO_CREDENTIALS.local.md into order id -> OTP. */
export function parseOtpTable(markdown: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^\|\s*(ord_\w+)\s*\|[^|]*\|\s*(\d{4})\s*\|\s*$/.exec(line);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

/**
 * The plain OTPs of the seeded orders: from the credentials file when there is one, otherwise (a
 * hosted deploy) derived from `fallbackSecret`. Callers must still check them against the stored
 * hashes; a wrong guess just shows up as a mismatch.
 */
export function readSeededOtps(file = CREDENTIALS_FILE, fallbackSecret?: string): Map<string, string> {
  try {
    return parseOtpTable(readFileSync(file, 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || !fallbackSecret) throw err;
    return new Map(SEEDED_ORDER_IDS.map((id) => [id, deriveOtp(fallbackSecret, id)]));
  }
}
