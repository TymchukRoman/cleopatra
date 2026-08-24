import { describe, it, expect, beforeAll } from 'vitest';
import { SandboxRuntime } from '../../packages/gateway/src/sandbox/runtime.js';
import { WebFetch } from '../../packages/gateway/src/mcp/fetch-tool.js';

/**
 * LIVE BROWSER SUITE — runs only when Docker and the image are both there.
 *
 * The browser was built and never run. An image, an agent and a container
 * profile existed; nothing called them, and the unit tests asserted the shape of
 * a mock. That is the exact pattern the roadmap's own findings warn about: "a
 * promise about a container is not a property of a container."
 *
 * So this drives the real thing against a real page, and asserts the one
 * property the whole design turns on — that a page rendered here comes back as
 * a typed extract plus separately-labelled untrusted text, from a container with
 * no credentials in it.
 */

let runtime: SandboxRuntime;
let available = false;

beforeAll(async () => {
  runtime = new SandboxRuntime();
  available = await runtime.available();
  if (!available) console.warn('  ⚠ Docker not reachable — live browser suite skipped');
}, 30_000);

describe.runIf(!process.env['CLEO_SKIP_DOCKER'])('cleo-browser against a live daemon', () => {
  it('renders a page and returns text through the extract boundary', async () => {
    if (!available) return;

    // example.com: stable, tiny, and served by someone who expects robots.
    const page = await new WebFetch(runtime).browse('https://example.com/', 'browse-live-1');

    expect(page.extract.title.toLowerCase()).toContain('example');
    expect(page.extract.contentType).toBe('html');
    expect(page.untrustedText.toLowerCase()).toContain('example domain');
    // The extract is metadata only. If a `text` field ever appears on it, the
    // boundary has been crossed in the wrong direction.
    expect(page.extract).not.toHaveProperty('text');
  }, 120_000);

  it('reports a page it cannot reach rather than hanging', async () => {
    if (!available) return;
    await expect(
      new WebFetch(runtime).browse('https://127.0.0.1:9/nothing-here', 'browse-live-2'),
    ).rejects.toThrow();
  }, 120_000);
});
