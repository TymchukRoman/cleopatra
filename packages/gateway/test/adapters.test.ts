import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { InMemoryProtector } from '../src/secrets/protector.js';
import { TelegramAdapter } from '../src/channels/telegram.js';
import { DiscordAdapter } from '../src/channels/discord.js';
import type { ChannelAdapter } from '../src/channels/adapter.js';

let secrets: SecretStore;
beforeEach(() => {
  secrets = new SecretStore(Store.open(':memory:'), new InMemoryProtector());
});

// Both adapters get the identical suite. If one drifts from the interface, this
// fails — which is the whole reason two channels ship together (D-10).
const adapters: [string, () => ChannelAdapter, string][] = [
  ['telegram', () => new TelegramAdapter(secrets), 'telegram.botToken'],
  ['discord', () => new DiscordAdapter(secrets), 'discord.botToken'],
];

describe.each(adapters)('%s adapter', (_name, make, secretName) => {
  it('reports unconfigured with no token, and does not throw', () => {
    const state = make().capability();
    expect(state.status).toBe('unconfigured');
    if (state.status === 'unconfigured') {
      /**
       * What it needs, by credential name — which is the part a screen can act
       * on. It used to also assert `setupHref` matched `/connections/…`, a
       * route that has never existed in a sixteen-destination hash router: the
       * test was checking the shape of a dead link rather than whether anyone
       * could follow it. The field is gone (D-55).
       */
      expect(state.needs).toContain(secretName);
      expect(state.needs.length).toBeGreaterThan(0);
    }
  });

  it('starting while unconfigured is a no-op, not an error (D-36)', async () => {
    const a = make();
    await expect(a.start(async () => {})).resolves.toBeUndefined();
    expect(a.isRunning()).toBe(false);
  });

  it('stopping while never started is safe', async () => {
    await expect(make().stop()).resolves.toBeUndefined();
  });

  it('moves off unconfigured once a token exists', () => {
    secrets.set(secretName as never, 'fake-token-value');
    expect(make().capability().status).not.toBe('unconfigured');
  });

  it('exposes an owner-facing label, never the internal id', () => {
    const a = make();
    expect(a.label[0]).toBe(a.label[0]?.toUpperCase());
    expect(a.label).not.toBe(a.id);
  });
});
