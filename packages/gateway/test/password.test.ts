import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from '../src/http/password.js';

describe('password hashing', () => {
  it('round-trips a correct password', () => {
    const stored = hashPassword('correct horse battery');
    expect(verifyPassword('correct horse battery', stored)).toBe(true);
  });

  it('rejects a wrong password', () => {
    expect(verifyPassword('wrong', hashPassword('correct horse battery'))).toBe(false);
  });

  it('salts — the same password hashes differently every time', () => {
    expect(hashPassword('correct horse battery')).not.toBe(hashPassword('correct horse battery'));
  });

  it('refuses a short password rather than storing a weak one', () => {
    expect(() => hashPassword('short')).toThrow(new RegExp(String(MIN_PASSWORD_LENGTH)));
  });

  it('never stores the plaintext', () => {
    expect(hashPassword('correct horse battery')).not.toContain('correct horse battery');
  });

  it('rejects a malformed stored value instead of throwing', () => {
    expect(verifyPassword('x', 'garbage')).toBe(false);
    expect(verifyPassword('x', '')).toBe(false);
    expect(verifyPassword('x', 'argon2$whatever')).toBe(false);
  });

  it('tags the algorithm, so a future change stays backward compatible', () => {
    expect(hashPassword('correct horse battery').startsWith('scrypt$')).toBe(true);
  });
});
