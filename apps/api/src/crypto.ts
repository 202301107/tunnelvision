import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** Hash a secret (password or OTP) as `salt:derivedKey`, both hex. */
export function hashSecret(plain: string): string {
  const salt = randomBytes(16);
  const dk = scryptSync(plain, salt, 32);
  return `${salt.toString('hex')}:${dk.toString('hex')}`;
}

/** Constant-time verification of a plain secret against a stored `salt:hash`. */
export function verifySecret(plain: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const dk = scryptSync(plain, Buffer.from(saltHex, 'hex'), expected.length);
  return dk.length === expected.length && timingSafeEqual(dk, expected);
}
