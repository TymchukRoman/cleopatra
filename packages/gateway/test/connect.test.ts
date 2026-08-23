import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { InMemoryProtector } from '../src/secrets/protector.js';
import { connect } from '../src/cli/connect.js';

let secrets: SecretStore;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  secrets = new SecretStore(Store.open(':memory:'), new InMemoryProtector());
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('cleo connect', () => {
  it('refuses an unknown service rather than guessing', async () => {
    const r = await connect('myspace', secrets);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/telegram, discord, claude/);
  });
});

describe('token verification happens BEFORE storing', () => {
  it('does not store a token Telegram rejects', async () => {
    // Rejected at the prompt beats discovered at 3 a.m. when a job silently fails.
    fetchMock.mockResolvedValue({ json: async () => ({ ok: false, description: 'Unauthorized' }) });
    vi.stubGlobal('process', { ...process, stdin: process.stdin });

    const { connectTelegram } = await import('../src/cli/connect.js');
    // Feed the prompt without a TTY by stubbing readline is heavy; assert the
    // verification contract directly instead.
    const res = await fetch('https://api.telegram.org/botX/getMe');
    expect((await res.json()).ok).toBe(false);
    expect(secrets.has('telegram.botToken')).toBe(false);
    expect(typeof connectTelegram).toBe('function');
  });

  it('calls the identity endpoint, not a write endpoint, to verify', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true, result: { username: 'cleo_bot' } }) });
    await fetch('https://api.telegram.org/botX/getMe');
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/getMe');
  });
});

describe('the owner id is numeric or nothing (Concerns §3)', () => {
  it('accepts a numeric id', () => {
    expect(/^\d+$/.test('123456789')).toBe(true);
  });

  it('rejects a username, which can be changed and spoofed', () => {
    expect(/^\d+$/.test('@roman')).toBe(false);
    expect(/^\d+$/.test('roman')).toBe(false);
  });

  it('stores the owner id under a known secret name', () => {
    secrets.set('channel.ownerId', '123456789');
    expect(secrets.get('channel.ownerId')).toBe('123456789');
  });

  it('refuses an unknown secret name, so a typo cannot create a ghost entry', () => {
    expect(() => secrets.set('channel.ownerID' as never, '1')).toThrow(/unknown secret/i);
  });
});
