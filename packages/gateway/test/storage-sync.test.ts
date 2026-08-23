import { describe, it, expect, beforeEach } from 'vitest';
import { LocalOnly, resolveSync } from '../src/sync/storage-sync.js';
import { Store } from '../src/store/store.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { InMemoryProtector } from '../src/secrets/protector.js';

let secrets: SecretStore;
beforeEach(() => { secrets = new SecretStore(Store.open(':memory:'), new InMemoryProtector()); });

describe('LocalOnly (D-40 — a supported mode, not a stub)', () => {
  it('reports unconfigured, never failed', () => {
    const state = new LocalOnly().capability();
    expect(state.status).toBe('unconfigured');
  });

  it('accepts a push and reports it as a no-op rather than an error', async () => {
    const result = await new LocalOnly().push('nightly snapshot');
    expect(result.pushed).toBe(false);
    expect(result.reason).toMatch(/local/i);
  });

  it('says backups are off, never that they are broken', async () => {
    // Wording matters: "off" is a choice the owner made; "broken" is a lie.
    const { reason } = await new LocalOnly().push('x');
    expect(reason.toLowerCase()).not.toContain('error');
    expect(reason.toLowerCase()).not.toContain('fail');
  });
});

describe('resolveSync', () => {
  it('picks LocalOnly when no remote is configured — the default', () => {
    expect(resolveSync(secrets).kind).toBe('local');
  });

  it('picks GitMirror once a remote and key exist', () => {
    secrets.set('storage.gitRemote', 'git@github.com:me/state.git');
    secrets.set('storage.ageKey', 'AGE-SECRET-KEY-TEST');
    expect(resolveSync(secrets).kind).toBe('git');
  });

  it('refuses GitMirror with a remote but no encryption key', () => {
    // Pushing transcripts in the clear is worse than not backing them up.
    secrets.set('storage.gitRemote', 'git@github.com:me/state.git');
    const sync = resolveSync(secrets);
    expect(sync.kind).toBe('local');
    expect(sync.capability().status).toBe('degraded');
  });
});
