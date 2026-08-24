import { describe, it, expect } from 'vitest';
import { OmniRoute } from '../src/engines/omniroute.js';

/**
 * OmniRoute health.
 *
 * These cases are not hypothetical — each one was observed on this machine while
 * validating the idea, which is why `degraded` exists at all.
 */

const fakeFetch = (body: unknown, ok = true): typeof fetch =>
  (async () => ({ ok, json: async () => body }) as Response) as unknown as typeof fetch;

const dead: typeof fetch = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;

describe('OmniRoute capability', () => {
  it('is unconfigured when no base url is set', async () => {
    const om = new OmniRoute({ baseUrl: null, token: null });
    expect((await om.capability()).status).toBe('unconfigured');
  });

  it('is degraded when configured but the server is down', async () => {
    // Its default state: `omniroute serve` is not running.
    const om = new OmniRoute({ baseUrl: 'http://127.0.0.1:20128', token: null, fetchImpl: dead });
    const state = await om.capability();

    expect(state.status).toBe('degraded');
    expect(state.status === 'degraded' && state.reason).toMatch(/omniroute serve/);
  });

  it('is degraded when only routing pools come back', async () => {
    /**
     * The measured state: 115 models listed, and every one usable is an `auto/*`
     * pool logging "matched no connected models". Reporting that as ready would
     * be a router that lists a hundred models, reaches none, and looks healthy.
     */
    const om = new OmniRoute({
      baseUrl: 'http://127.0.0.1:20128',
      token: null,
      fetchImpl: fakeFetch({ data: [{ id: 'auto/best-coding' }, { id: 'auto/pro-chat' }] }),
    });
    const state = await om.capability();

    expect(state.status).toBe('degraded');
    expect(state.status === 'degraded' && state.reason).toMatch(/no provider is connected/);
  });

  it('is ready once a concrete model is listed', async () => {
    const om = new OmniRoute({
      baseUrl: 'http://127.0.0.1:20128',
      token: null,
      fetchImpl: fakeFetch({ data: [{ id: 'auto/best-chat' }, { id: 'ddgw/claude-haiku-4-5' }] }),
    });
    expect((await om.capability()).status).toBe('ready');
  });

  it('never throws when the server misbehaves', async () => {
    // D-36: absence is a state, not an exception, and that has to hold for a
    // half-broken third party as much as for a missing credential.
    const om = new OmniRoute({ baseUrl: 'http://x', token: null, fetchImpl: fakeFetch('not json', false) });
    await expect(om.capability()).resolves.toBeTruthy();
  });

  it('answers synchronously from cache for the registry', () => {
    const om = new OmniRoute({ baseUrl: 'http://x', token: null, fetchImpl: dead });
    expect(om.lastKnown().status).toBeDefined();
  });
});
