import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where `npm run seed` writes the plain OTPs (gitignored; the database only stores their hashes). */
export const CREDENTIALS_FILE =
  process.env.DEMO_CREDENTIALS_FILE ??
  resolve(dirname(fileURLToPath(import.meta.url)), '../../../DEMO_CREDENTIALS.local.md');

/** Parse the "Order OTPs" table of DEMO_CREDENTIALS.local.md into order id -> OTP. */
export function parseOtpTable(markdown: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^\|\s*(ord_\w+)\s*\|[^|]*\|\s*(\d{4})\s*\|\s*$/.exec(line);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

export function readSeededOtps(file = CREDENTIALS_FILE): Map<string, string> {
  return parseOtpTable(readFileSync(file, 'utf8'));
}
