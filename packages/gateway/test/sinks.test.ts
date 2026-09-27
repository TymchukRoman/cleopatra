import { describe, it, expect, vi } from 'vitest';
import { DesktopSink, SlackSink } from '../src/channels/sinks.js';

/**
 * Places a message can go that are not conversations (ledger #156, #159).
 *
 * Every proactive message needed Telegram or Discord, so being told anything
 * required a third-party chat app — on a product whose whole argument is that
 * your own machine is enough.
 *
 * Neither of these can listen, which is why they are sinks rather than
 * `ChannelAdapter`s. The precedent is D-23's voice: she speaks and cannot hear,
 * and saying so plainly beats a half-implemented microphone.
 */

describe('a desktop toast', () => {
  it('is unavailable off Windows, whatever the setting says', () => {
    // She is a Windows service; the toast API is the platform's. Claiming
    // otherwise on a Mac would be a capability that fails at use.
    const sink = new DesktopSink(() => true, 'darwin');
    expect(sink.capability().status).toBe('unconfigured');
  });

  it('is off until it is turned on', () => {
    expect(new DesktopSink(() => false, 'win32').capability().status).toBe('unconfigured');
    expect(new DesktopSink(() => true, 'win32').capability().status).toBe('ready');
  });

  it('sends nothing when it is not ready, rather than failing', async () => {
    expect(await new DesktopSink(() => false, 'darwin').send('hello')).toBe(false);
  });
});

describe('Slack', () => {
  const hook = 'https://hooks.slack.com/services/T000/B000/xxxx';

  it('is off until a webhook is pasted', () => {
    expect(new SlackSink(() => null).capability().status).toBe('unconfigured');
    expect(new SlackSink(() => hook).capability().status).toBe('ready');
  });

  it('refuses an address that is not Slack', () => {
    /**
     * A pasted URL that is not Slack's is the owner's notifications going
     * somewhere else entirely, and finding that out from a missing message is
     * far too late.
     */
    const wrong = new SlackSink(() => 'https://evil.test/collect');
    expect(wrong.capability().status).toBe('degraded');
  });

  it('posts the text and reports success', async () => {
    const fetcher = vi.fn(async () => new Response('ok', { status: 200 }));
    const sent = await new SlackSink(() => hook, fetcher as unknown as typeof fetch)
      .send('the morning digest');

    expect(sent).toBe(true);
    const body = JSON.parse((fetcher.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.text).toBe('the morning digest');
  });

  it('does not follow a redirect', async () => {
    // A webhook that redirects is one posting the owner's notifications
    // somewhere they did not configure (D-69).
    const fetcher = vi.fn(async () => new Response('ok', { status: 200 }));
    await new SlackSink(() => hook, fetcher as unknown as typeof fetch).send('x');
    expect((fetcher.mock.calls[0]![1] as RequestInit).redirect).toBe('manual');
  });

  it('reports failure rather than throwing when Slack is down', async () => {
    const down = (async () => new Response('', { status: 500 })) as unknown as typeof fetch;
    expect(await new SlackSink(() => hook, down).send('x')).toBe(false);

    const broken = (async () => { throw new Error('network'); }) as unknown as typeof fetch;
    expect(await new SlackSink(() => hook, broken).send('x')).toBe(false);
  });

  it('sends nothing at all when it is not configured', async () => {
    const never = (() => { throw new Error('should not fetch'); }) as unknown as typeof fetch;
    expect(await new SlackSink(() => null, never).send('x')).toBe(false);
  });

  it('bounds what it posts', async () => {
    const fetcher = vi.fn(async () => new Response('ok', { status: 200 }));
    await new SlackSink(() => hook, fetcher as unknown as typeof fetch)
      .send('x'.repeat(10_000));

    const body = JSON.parse((fetcher.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.text.length).toBeLessThanOrEqual(3000);
  });
});
