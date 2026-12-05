import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deriveOtp, parseOtpTable, readSeededOtps, SEEDED_ORDER_IDS } from './labOtps.js';

describe('parseOtpTable', () => {
  it('reads order ids and 4-digit OTPs, ignoring the rest of the file', () => {
    const md = [
      '# Demo credentials',
      '- username: `rider1`',
      '| Order | Customer | OTP |',
      '| --- | --- | --- |',
      '| ord_001 | Ananya Rao | 7306 |',
      '| ord_002 | Rohit Menon | 4969 |',
      '',
    ].join('\r\n');
    expect([...parseOtpTable(md)]).toEqual([
      ['ord_001', '7306'],
      ['ord_002', '4969'],
    ]);
  });

  it('returns nothing for a file without the table', () => {
    expect(parseOtpTable('nothing here').size).toBe(0);
  });
});

describe('deriveOtp', () => {
  it('is stable, 4 digits, and depends on both the secret and the order', () => {
    expect(deriveOtp('s3cret', 'ord_001')).toBe(deriveOtp('s3cret', 'ord_001'));
    expect(deriveOtp('s3cret', 'ord_001')).toMatch(/^[1-9]\d{3}$/);
    expect(deriveOtp('other', 'ord_001')).not.toBe(deriveOtp('s3cret', 'ord_001'));
    const all = new Set(SEEDED_ORDER_IDS.map((id) => deriveOtp('s3cret', id)));
    expect(all.size).toBeGreaterThan(1);
  });
});

describe('readSeededOtps', () => {
  const missing = join(mkdtempSync(join(tmpdir(), 'tv-otps-')), 'nope.md');

  it('derives the OTPs when the credentials file is missing and a secret is given', () => {
    const otps = readSeededOtps(missing, 's3cret');
    expect(otps.get('ord_001')).toBe(deriveOtp('s3cret', 'ord_001'));
    expect(otps.size).toBe(SEEDED_ORDER_IDS.length);
  });

  it('still throws when there is no file and no secret', () => {
    expect(() => readSeededOtps(missing)).toThrow();
  });
});
