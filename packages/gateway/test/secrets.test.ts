import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { InMemoryProtector } from '../src/secrets/protector.js';

let store: Store;
let secrets: SecretStore;
beforeEach(() => {
  store = Store.open(':memory:');
  secrets = new SecretStore(store, new InMemoryProtector());
});

describe('SecretStore', () => {
  it('starts empty on a fresh install — D-36 requires this to be normal', () => {
    expect(secrets.list()).toEqual([]);
    expect(secrets.has('telegram.botToken')).toBe(false);
  });

  it('returns null rather than throwing for a missing secret', () => {
    // The whole of D-36 rests on this: absence is a value, not an exception.
    expect(secrets.get('telegram.botToken')).toBeNull();
  });

  it('round-trips a secret', () => {
    secrets.set('telegram.botToken', '123:ABC');
    expect(secrets.get('telegram.botToken')).toBe('123:ABC');
    expect(secrets.has('telegram.botToken')).toBe(true);
  });

  it('never stores plaintext', () => {
    secrets.set('telegram.botToken', 'SUPER-SECRET-VALUE');
    const raw = JSON.stringify(store.listSecretRows());
    expect(raw).not.toContain('SUPER-SECRET-VALUE');
  });

  it('lists names and metadata but never values', () => {
    secrets.set('telegram.botToken', 'SUPER-SECRET-VALUE');
    const listed = secrets.list();
    expect(listed[0]?.name).toBe('telegram.botToken');
    expect(JSON.stringify(listed)).not.toContain('SUPER-SECRET-VALUE');
  });

  it('replaces a secret in place', () => {
    secrets.set('telegram.botToken', 'old');
    secrets.set('telegram.botToken', 'new');
    expect(secrets.get('telegram.botToken')).toBe('new');
    expect(secrets.list()).toHaveLength(1);
  });

  it('deletes', () => {
    secrets.set('telegram.botToken', 'x');
    secrets.delete('telegram.botToken');
    expect(secrets.has('telegram.botToken')).toBe(false);
  });

  it('rejects an unknown secret name, so typos cannot create ghost entries', () => {
    expect(() => secrets.set('telgram.botToken' as never, 'x')).toThrow(/unknown secret/i);
  });

  it('audits writes without recording the value', () => {
    secrets.set('telegram.botToken', 'SUPER-SECRET-VALUE');
    const audit = store.readAudit();
    expect(audit[0]?.action).toBe('secret.set');
    expect(JSON.stringify(audit)).not.toContain('SUPER-SECRET-VALUE');
  });
});
