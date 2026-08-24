import { describe, it, expect } from 'vitest';
import { PROFILES } from '../src/mcp/tools.js';
import { WebFetch } from '../src/mcp/fetch-tool.js';

/**
 * The browser (roadmap 5.10, D-24).
 *
 * `cleo-browser` was built — an image, an agent, a container profile — and
 * nothing ever ran it. No tool declared it, no profile granted it, and there was
 * no path from a chat turn to a rendered page. The audit reported zero unwired
 * features because it had no entry for the browser at all, which is the failure
 * mode that audit exists to catch.
 *
 * These are the two properties that matter and both are refusals: the browser
 * belongs to the profile that cannot act, and it is never authenticated.
 */

describe('browse_page belongs to the read-only tier', () => {
  it('is offered to web-research and to nothing that executes on the host', () => {
    // A whole Chromium rendering an attacker-authored page is the largest
    // untrusted surface in the product. Handing it to a profile with hostExec
    // is precisely the shape D-02 exists to forbid.
    expect(PROFILES['web-research'].tools).toContain('browse_page');

    for (const [name, profile] of Object.entries(PROFILES)) {
      if (!profile.tools.includes('browse_page')) continue;
      expect(profile.hostExec, `${name} both browses and executes on the host`).toBe(false);
    }
  });

  it('runs in the browser image, not the fetch one', async () => {
    const seen: { image?: string; env?: Record<string, string> } = {};
    const runtime = {
      run: async (opts: { image: string; env: Record<string, string> }) => {
        seen.image = opts.image;
        seen.env = opts.env;
        return {
          stdout: JSON.stringify({
            url: 'https://x.test/', title: 'X', wordCount: 2,
            fetchedAt: new Date().toISOString(), contentType: 'html', text: 'hello there',
          }),
          stderr: '', exitCode: 0,
        };
      },
    } as never;

    const page = await new WebFetch(runtime).browse('https://x.test/', 'task-1');
    expect(seen.image).toBe('cleo-browser');
    expect(page.untrustedText).toBe('hello there');
    // The same boundary as the cheap path: metadata is typed, the body is not.
    expect(page.extract.title).toBe('X');
  });

  it('carries no credentials into the container, ever (D-24)', async () => {
    const seen: { env?: Record<string, string> } = {};
    const runtime = {
      run: async (opts: { env: Record<string, string> }) => {
        seen.env = opts.env;
        return { stdout: JSON.stringify({ error: 'nope' }), stderr: '', exitCode: 1 };
      },
    } as never;

    await new WebFetch(runtime).browse('https://x.test/', 'task-1').catch(() => {});
    // The URL and nothing else. A cookie, a token or a storage state passed in
    // here would make the browser authenticated, which D-24 forbids outright.
    expect(Object.keys(seen.env ?? {})).toEqual(['CLEO_FETCH_URL']);
  });

  it('refuses a scheme it has no business opening', async () => {
    const runtime = { run: async () => { throw new Error('should not run'); } } as never;
    await expect(new WebFetch(runtime).browse('file:///etc/passwd', 't'))
      .rejects.toThrow(/not a scheme/i);
  });
});
