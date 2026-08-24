import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { api, agenda, links, tools, repos, projects, conversations, activities } from '../src/api.js';

/**
 * How the dashboard forms a request (reported: delete buttons do nothing).
 *
 * Every state-changing call in the product was failing with
 * `FST_ERR_CTP_EMPTY_JSON_BODY` — "Body cannot be empty when content-type is set
 * to 'application/json'". The `json()` helper set that header on *every*
 * request, including the dozen that legitimately have no body, and Fastify
 * refuses a JSON content-type with nothing after it.
 *
 * Thirteen calls were broken: every delete button in the product, plus Run now,
 * Backup now and Sign out. It had been worked around twice, per call, by sending
 * `body: JSON.stringify({})` — which is why approvals kept working and made the
 * rest look like unrelated bugs.
 *
 * The rule this file holds: **a request with no body does not claim to have a
 * JSON one.** Asserted over the real exported callers rather than over `json()`
 * directly, because the helper was never the thing that was wrong to use — the
 * callers are what a future one will be copied from.
 */

let seen: { url: string; init: RequestInit }[] = [];

beforeEach(() => {
  seen = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    seen.push({ url, init });
    return {
      ok: true, status: 200,
      json: async () => ({}),
    } as unknown as Response;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The header, however it was supplied. */
function contentType(init: RequestInit): string | undefined {
  const headers = (init.headers ?? {}) as Record<string, string>;
  return Object.entries(headers)
    .find(([key]) => key.toLowerCase() === 'content-type')?.[1];
}

/**
 * Every mutation the dashboard makes without a body.
 *
 * Listed rather than discovered, so adding a fourteenth means adding it here and
 * being told whether it works.
 */
const NO_BODY: [string, () => Promise<unknown>][] = [
  ['sign out', () => api.signOut()],
  ['run a job now', () => agenda.runJob('digest')],
  ['drop a tracker', () => agenda.dropTracker('t1')],
  ['remove a link', () => links.remove('l1')],
  ['remove a tool', () => tools.remove('csv_strip_empty')],
  ['remove a repo', () => repos.remove('r1')],
  ['remove a project', () => projects.remove('p1')],
  ['unlink a repo from a project', () => projects.detachRepo('p1', 'r1')],
  ['forget a fact', () => projects.forget('p1', 'f1')],
  ['delete a conversation', () => conversations.remove('c1')],
  ['back up now', () => activities.backupNow()],
];

describe('a request with no body does not claim to have a JSON one', () => {
  for (const [what, call] of NO_BODY) {
    it(`sends no content-type when it ${what}`, async () => {
      await call();
      const request = seen.at(-1);
      expect(request).toBeDefined();
      expect(request!.init.body).toBeUndefined();
      // The exact condition Fastify refuses.
      expect(contentType(request!.init)).toBeUndefined();
    });
  }
});

describe('a request that does have a body still declares it', () => {
  it('sets the header when there is JSON to parse', async () => {
    await conversations.rename('c1', 'A better name');
    const request = seen.at(-1)!;
    expect(request.init.body).toBeTypeOf('string');
    expect(contentType(request.init)).toBe('application/json');
  });

  it('does the same for a POST that carries one', async () => {
    await tools.create('strip empty rows from a CSV');
    const request = seen.at(-1)!;
    expect(contentType(request.init)).toBe('application/json');
  });

  it('leaves an approval decision working, which it always was', async () => {
    // It sends `{}` explicitly — the per-call workaround that hid the bug by
    // making two features work while eleven did not.
    await api.decideApproval('a1', 'approve');
    const request = seen.at(-1)!;
    expect(contentType(request.init)).toBe('application/json');
  });
});
