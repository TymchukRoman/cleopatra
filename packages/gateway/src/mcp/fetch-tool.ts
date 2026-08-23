import { crossBoundary, PageExtract, type PageExtractShape } from './extract.js';

/**
 * The gateway side of `fetch_page` (Blueprint §5).
 *
 * The container is *contained*, not *trusted*. Its output is re-validated here
 * against PageExtract, so a compromised fetch agent returning extra fields — the
 * obvious smuggling path once someone owns that container — is refused at the
 * boundary rather than believed.
 */

export class FetchFailed extends Error {
  constructor(reason: string) {
    super(`Fetch failed: ${reason}`);
    this.name = 'FetchFailed';
  }
}

export function parseFetchOutput(stdout: string): PageExtractShape {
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

  return crossBoundary(PageExtract, raw);
}
