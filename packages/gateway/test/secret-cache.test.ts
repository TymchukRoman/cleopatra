import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import type { Protector } from '../src/secrets/protector.js';

/**
 * Reading a secret must not start PowerShell every time (gateway audit A6).
 * DPAPI ran in a blocking child process on every get: every notification,
 * every button press, every login held the whole gateway for up to a second.
 */
function counting(): Protector & { unprotects: number } {
  const p = {
    unprotects: 0,
    protect: (plain: string) => `enc:${plain}`,
    unprotect: (cipher: string) => { p.unprotects += 1; return cipher.replace(/^enc:/, ''); },
  };
  return p;
}

describe('secrets are decrypted once per value', () => {
  it('a second read of the same value does not decrypt again', () => {
    const store = Store.open(':memory:'); const protector = counting();
    const secrets = new SecretStore(store, protector);
    secrets.set('telegram.botToken', 'abc');
    expect(secrets.get('telegram.botToken')).toBe('abc');
    expect(secrets.get('telegram.botToken')).toBe('abc');
    expect(protector.unprotects).toBe(1);
  });

  it('a value changed by another process (cleo secret set) is read fresh, and a deleted one is gone', () => {
    const store = Store.open(':memory:'); const protector = counting();
    const secrets = new SecretStore(store, protector);
    secrets.set('telegram.botToken', 'abc');
    secrets.get('telegram.botToken');
    store.putSecretRow('telegram.botToken', 'enc:xyz');
    expect(secrets.get('telegram.botToken')).toBe('xyz');
    store.deleteSecretRow('telegram.botToken');
    expect(secrets.get('telegram.botToken')).toBeNull();
  });
});
