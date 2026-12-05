import { describe, expect, it } from 'vitest';
import { parseOtpTable } from './labOtps.js';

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
