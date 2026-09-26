import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { DpapiProtector, type Protector } from '../src/secrets/protector.js';

/**
 * Start-up decrypts every secret in one PowerShell call (ledger 355). Each
 * DPAPI decrypt is its own PowerShell child, about 0.2 s here, and start-up
 * read six of them one after another with the gateway held.
 */
function batching(): Protector & { singles: number; batches: number } {
  const p = {
    singles: 0,
    batches: 0,
    protect: (plain: string) => `enc:${plain}`,
    unprotect: (cipher: string) => { p.singles += 1; return cipher.replace(/^enc:/, ''); },
    unprotectMany: (ciphers: string[]) => {
      p.batches += 1;
      return ciphers.map((c) => (c.startsWith('enc:') ? c.slice(4) : null));
    },
  };
  return p;
}

describe('warming the secrets at start', () => {
  it('decrypts them all in one call, and later reads decrypt nothing', () => {
    const store = Store.open(':memory:'); const protector = batching();
    const secrets = new SecretStore(store, protector);
    secrets.set('telegram.botToken', 'abc');
    secrets.set('channel.ownerId', '42');
    secrets.warm();
    expect(protector.batches).toBe(1);
    expect(secrets.get('telegram.botToken')).toBe('abc');
    expect(secrets.get('channel.ownerId')).toBe('42');
    expect(protector.singles).toBe(0);
  });

  it('leaves one it could not decrypt to be read, and fail, on its own', () => {
    const store = Store.open(':memory:'); const protector = batching();
    const secrets = new SecretStore(store, protector);
    secrets.set('telegram.botToken', 'abc');
    store.putSecretRow('channel.ownerId', 'not-ours');
    secrets.warm();
    expect(secrets.get('telegram.botToken')).toBe('abc');
    expect(protector.singles).toBe(0);
    secrets.get('channel.ownerId');
    expect(protector.singles).toBe(1);
  });

  it('does nothing, and throws nothing, with a protector that cannot batch or a failing batch', () => {
    const store = Store.open(':memory:');
    const plain: Protector = { protect: (s) => `enc:${s}`, unprotect: (c) => c.slice(4) };
    const a = new SecretStore(store, plain);
    a.set('telegram.botToken', 'abc');
    expect(() => a.warm()).not.toThrow();
    const broken: Protector = { ...plain, unprotectMany: () => { throw new Error('powershell is gone'); } };
    const b = new SecretStore(store, broken);
    expect(() => b.warm()).not.toThrow();
    expect(b.get('telegram.botToken')).toBe('abc');
  });
});

describe.skipIf(process.platform !== 'win32')('DPAPI in one call', () => {
  it('decrypts several values, newlines and all, and marks one it cannot', () => {
    const p = new DpapiProtector();
    const a = p.protect('first');
    const b = p.protect('two\r\nlines ✓');
    expect(p.unprotectMany([a, b, 'bm90IGRwYXBp'])).toEqual(['first', 'two\r\nlines ✓', null]);
  }, 30_000);
});
