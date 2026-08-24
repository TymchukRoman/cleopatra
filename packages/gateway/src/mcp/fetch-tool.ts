import { crossBoundary, PageExtract, SearchExtract, type PageExtractShape, type SearchExtractShape } from './extract.js';
import type { SandboxRuntime } from '../sandbox/runtime.js';

/**
 * The gateway side of `fetch_page` and `web_search` (Blueprint §5).
 *
 * The container is *contained*, not *trusted*. Its metadata is re-validated here
 * against PageExtract, so a compromised fetch agent returning extra fields — the
 * obvious smuggling path once someone owns that container — is refused at the
 * boundary rather than believed.
 *
 * The page **text** is handled separately and deliberately, because it is the one
 * thing that is not an extract. Concerns §2 draws the line in exactly this place:
 * the run that reads untrusted content may see the raw article, because that run
 * has no host execution bound to it at all; anything consequential happens in a
 * *second* invocation that gets the owner's own words plus the typed extract. So
 * this module returns both, clearly separated, and the caller — never this file —
 * decides which half a given profile is allowed to see.
 */

export class FetchFailed extends Error {
  constructor(reason: string) {
    super(`Fetch failed: ${reason}`);
    this.name = 'FetchFailed';
  }
}

/**
 * A fetched page, split along the trust line.
 *
 * Naming matters here: calling the second field `content` or `summary` would
 * invite exactly the mistake `extract.ts` exists to prevent. It is untrusted, it
 * says so, and every use site has to read that word to get at it.
 */
export interface FetchedPage {
  extract: PageExtractShape;
  untrustedText: string;
}

function parseJson(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim();
  if (!trimmed) throw new FetchFailed('the fetch agent produced no output');

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    throw new FetchFailed('the fetch agent produced output that was not JSON');
  }

  if (raw && typeof raw === 'object' && 'error' in raw) {
    throw new FetchFailed(String((raw as { error: unknown }).error));
  }
  return raw as Record<string, unknown>;
}

export function parseFetchOutput(stdout: string): FetchedPage {
  const raw = parseJson(stdout);
  // Split before validating: `text` is not a declared extract field, and
  // crossBoundary is strict, so leaving it in would (correctly) be a refusal.
  const { text, ...rest } = raw;

  return {
    extract: crossBoundary(PageExtract, rest),
    untrustedText: typeof text === 'string' ? text : '',
  };
}

export function parseSearchOutput(stdout: string): SearchExtractShape {
  return crossBoundary(SearchExtract, parseJson(stdout));
}

/** Runs the fetch and browse agents in their containers, and validates what comes back. */
export class WebFetch {
  constructor(private readonly runtime: SandboxRuntime) {}

  /**
   * Parsed rather than pattern-matched.
   *
   * `javascript:` and `file:` are not URLs these tools have any business
   * opening, and a regex over the string would miss the encodings that make
   * that interesting.
   */
  private static openable(url: string): URL {
    let parsed: URL;
    try { parsed = new URL(url); } catch { throw new FetchFailed(`not a URL: ${url}`); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new FetchFailed(`${parsed.protocol} is not a scheme Cleopatra will open`);
    }
    return parsed;
  }

  async page(url: string, taskId: string): Promise<FetchedPage> {
    const result = await this.runtime.run({
      image: 'cleo-fetch',
      taskId,
      env: { CLEO_FETCH_URL: WebFetch.openable(url).toString() },
      timeoutMs: 45_000,
    });
    return parseFetchOutput(result.stdout);
  }

  /**
   * The same page, with its JavaScript run (roadmap 5.10, D-24).
   *
   * A separate method rather than a flag on `page`, because it is a different
   * container with a different threat profile — a whole Chromium against a
   * hostile page — and a boolean parameter is how that distinction gets lost.
   *
   * The environment carries the URL and nothing else. There is no path by which
   * a credential, a cookie or a storage state reaches this container: the
   * browser is never authenticated, and that is a property of what is passed in
   * rather than a promise made about what the agent does with it.
   */
  async browse(url: string, taskId: string): Promise<FetchedPage> {
    const result = await this.runtime.run({
      image: 'cleo-browser',
      taskId,
      env: { CLEO_FETCH_URL: WebFetch.openable(url).toString() },
      // A browser start plus a render is slower than an HTTP GET by enough that
      // the fetch timeout would cut off pages that were about to succeed.
      timeoutMs: 90_000,
    });
    return parseFetchOutput(result.stdout);
  }

  async search(query: string, taskId: string): Promise<SearchExtractShape> {
    const result = await this.runtime.run({
      image: 'cleo-fetch',
      taskId,
      env: { CLEO_SEARCH_QUERY: query.slice(0, 400) },
      timeoutMs: 45_000,
    });
    return parseSearchOutput(result.stdout);
  }
}
