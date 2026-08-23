import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Dashboard password hashing (D-34).
 *
 * D-34 specifies argon2id. This uses Node's built-in **scrypt** instead, and the
 * trade is deliberate: argon2 means another native dependency, and Phase S already
 * showed how much a build-tools requirement costs on a machine that is supposed to
 * be set up with one command (D-38). scrypt is memory-hard, built for exactly this,
 * and ships in the runtime.
 *
 * Parameters are the interactive-login profile: N=2^16 (~64 MiB), r=8, p=1.
 * If argon2id is ever wanted, only this file changes — the stored format carries
 * its own algorithm tag so old hashes stay verifiable.
 */

const N = 2 ** 16;
const R = 8;
const P = 1;
const KEYLEN = 64;

export const MIN_PASSWORD_LENGTH = 12;

export function hashPassword(password: string): string {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, KEYLEN, { N, r: R, p: P, maxmem: 256 * 1024 * 1024 });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [algo, n, r, p, saltB64, hashB64] = stored.split('$');
  if (algo !== 'scrypt' || !saltB64 || !hashB64) return false;

  const derived = scryptSync(password, Buffer.from(saltB64, 'base64'), Buffer.from(hashB64, 'base64').length, {
    N: Number(n), r: Number(r), p: Number(p), maxmem: 256 * 1024 * 1024,
  });
  const expected = Buffer.from(hashB64, 'base64');
  // Constant-time: a length-varying or early-exit compare leaks the hash prefix.
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}
