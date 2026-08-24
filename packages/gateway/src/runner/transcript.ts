import { REDACT_PATHS, scrubMessage } from '../logging/logger.js';

/**
 * What a run actually did, block by block (issue 5).
 *
 * The complaint was that chat shows an answer where Claude Code shows work. The
 * cause was upstream of the UI: the classifier kept tool *names* and discarded
 * their inputs, tool results were never classified at all, and thinking was
 * dropped. A pane built on that can only say "Using repo_read", which is why a
 * forty-second turn read as a stall rather than as progress.
 *
 * A transcript is **ordered**. Grouping blocks by type would put every tool call
 * after every sentence and misdescribe what the run did — the interleaving is
 * the information.
 *
 * ## Why this file also scrubs
 *
 * This is the one structure in the system that carries tool inputs and tool
 * results out of a run and into two places a credential must never reach: the
 * database and the browser (Invariant 9, Concerns §10).
 *
 * `host_exec` and `repo_exec` take a command line, and a command line is exactly
 * where a token gets typed. Pino's `redact` protects the log and nothing else —
 * it is configured on the logger, and this path does not go through the logger.
 * So the same two layers are applied here, deliberately reusing the logger's own
 * rules rather than restating them: a second list of secret shapes is a list that
 * will disagree with the first one within a month.
 */

export type TranscriptEvent =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string; redacted?: boolean }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; content: string; isError: boolean; truncated?: boolean };

/**
 * How much of a tool result is worth keeping.
 *
 * A `repo_read` of a large file would otherwise be written to the database and
 * sent to the browser in full, once per run. The head of it is what makes the
 * transcript readable; the rest is already on disk where it came from.
 */
export const MAX_RESULT_CHARS = 12_000;

/** Field names that are credentials wherever they appear, from the logger. */
const SECRET_KEYS = new Set(
  REDACT_PATHS
    .map((path) => path.split('.').pop() ?? path)
    .filter((key) => key !== '*')
    .map((key) => key.toLowerCase()),
);

/**
 * Walks a tool input, redacting by key and scrubbing by shape.
 *
 * Both are needed and they fail differently: a `{ token: "..." }` field is caught
 * by name, while a token interpolated into a command string is only ever caught
 * by its shape.
 */
function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[deep]';
  if (typeof value === 'string') return scrubMessage(value);
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1));

  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEYS.has(key.toLowerCase()) ? '[REDACTED]' : scrubValue(inner, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * The only way a transcript should leave a run.
 *
 * Called before it is persisted and before it is sent, rather than at each of
 * those call sites — one chokepoint, so a later surface that forgets is not
 * possible.
 */
export function scrubTranscript(events: TranscriptEvent[]): TranscriptEvent[] {
  return events.map((event) => {
    switch (event.type) {
      case 'text':
        return { ...event, text: scrubMessage(event.text) };
      case 'thinking':
        return { ...event, text: scrubMessage(event.text) };
      case 'tool_use':
        return { ...event, input: scrubValue(event.input) };
      case 'tool_result': {
        const scrubbed = scrubMessage(event.content);
        return scrubbed.length > MAX_RESULT_CHARS
          ? { ...event, content: scrubbed.slice(0, MAX_RESULT_CHARS), truncated: true }
          : { ...event, content: scrubbed };
      }
    }
  });
}
