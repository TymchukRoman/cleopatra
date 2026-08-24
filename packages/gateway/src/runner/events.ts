/**
 * Classification of `claude --output-format stream-json` output.
 *
 * Two deliberate choices here:
 *
 * 1. Nothing throws. This parser sits between an untrusted-ish subprocess and the
 *    gateway's control flow; a malformed line must degrade to `ignore`, never take
 *    down a run. The CLI is a pinned dependency (Concerns §14) but its output shape
 *    is still an external contract that can move under us on upgrade.
 *
 * 2. Events are identified by structure, not by trusting a `type` tag. The final
 *    result object in particular is recognised by carrying `num_turns` — verified
 *    against claude 2.1.241, where it arrives without a leading discriminator we
 *    can rely on.
 */

import type { TranscriptEvent } from './transcript.js';

export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
}

export interface RateLimitInfo {
  /** e.g. "allowed" | "rejected" */
  status: string;
  /** Unix seconds at which the current window resets. */
  resetsAt: number | null;
  /** e.g. "five_hour". The window the quota governor budgets against (D-09). */
  rateLimitType: string;
  isUsingOverage: boolean;
}

export type StreamEvent =
  | { kind: 'init'; sessionId: string | null; tools: string[] }
  | { kind: 'text_delta'; text: string }
  | {
      kind: 'assistant';
      sessionId: string | null;
      text: string;
      usage: RunUsage | null;
      /** Tools this turn called, in order. The only honest source of "what is it doing". */
      toolUses: string[];
      /**
       * Everything the turn contained, in the order it happened (issue 5).
       *
       * Kept alongside `text` and `toolUses` rather than replacing them: the
       * ceilings, the step narration and every fixture-based test are built on
       * those two, and rewriting them to derive from this would move behaviour
       * the transcript was only supposed to add to.
       */
      blocks: TranscriptEvent[];
    }
  | {
      /**
       * What the tools answered.
       *
       * These arrive as a `user` message and were ignored outright, so a pane
       * could say a tool had been called and never what came back.
       */
      kind: 'tool_results';
      sessionId: string | null;
      blocks: Extract<TranscriptEvent, { type: 'tool_result' }>[];
    }
  | { kind: 'rate_limit'; info: RateLimitInfo }
  | {
      kind: 'result';
      sessionId: string | null;
      numTurns: number;
      isError: boolean;
      usage: RunUsage | null;
      /**
       * Imputed under subscription auth — the CLI reports it, but nothing is billed
       * per call. Record and display it; never gate on it (D-08).
       */
      costUsdEstimate: number | null;
      durationApiMs: number | null;
    }
  | { kind: 'ignore' };

const IGNORE: StreamEvent = { kind: 'ignore' };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function parseUsage(v: unknown): RunUsage | null {
  if (!isRecord(v)) return null;
  return {
    inputTokens: num(v['input_tokens']) ?? 0,
    outputTokens: num(v['output_tokens']) ?? 0,
    cacheCreationInputTokens: num(v['cache_creation_input_tokens']) ?? 0,
    cacheReadInputTokens: num(v['cache_read_input_tokens']) ?? 0,
  };
}

/** Tool names in an assistant turn's content blocks, for live progress. */
function toolsFromContent(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const block of v) {
    if (isRecord(block) && block['type'] === 'tool_use') {
      const name = str(block['name']);
      if (name) out.push(name);
    }
  }
  return out;
}

/**
 * A tool result's payload, which arrives as either a string or content blocks.
 *
 * Both shapes are real. Handling only the string one rendered "[object Object]"
 * in the pane, which looks like a bug in the UI and is a bug in the parser.
 */
function resultContent(v: unknown): string {
  if (typeof v === 'string') return v;
  if (!Array.isArray(v)) return v === undefined || v === null ? '' : JSON.stringify(v);

  return v
    .map((block) => (isRecord(block) && block['type'] === 'text' ? str(block['text']) ?? '' : ''))
    .filter(Boolean)
    .join('\n');
}

/**
 * An assistant turn, block by block, in order.
 *
 * Order is the information — a transcript that grouped tool calls after prose
 * would misdescribe what the run did.
 */
function blocksFromContent(v: unknown): TranscriptEvent[] {
  if (!Array.isArray(v)) return [];
  const out: TranscriptEvent[] = [];

  for (const block of v) {
    if (!isRecord(block)) continue;

    switch (block['type']) {
      case 'text': {
        const text = str(block['text']);
        if (text) out.push({ type: 'text', text });
        break;
      }
      case 'thinking': {
        out.push({ type: 'thinking', text: str(block['thinking']) ?? '' });
        break;
      }
      case 'redacted_thinking': {
        // Encrypted by the API and unreadable by anyone. Marked rather than
        // dropped, so the gap in the transcript is explained rather than blank.
        out.push({ type: 'thinking', text: '', redacted: true });
        break;
      }
      case 'tool_use': {
        const name = str(block['name']);
        if (name) {
          out.push({
            type: 'tool_use',
            id: str(block['id']) ?? '',
            name,
            input: block['input'] ?? {},
          });
        }
        break;
      }
      default:
        break;
    }
  }
  return out;
}

/** The tool results carried by a `user` message. */
function resultsFromContent(v: unknown): Extract<TranscriptEvent, { type: 'tool_result' }>[] {
  if (!Array.isArray(v)) return [];
  const out: Extract<TranscriptEvent, { type: 'tool_result' }>[] = [];

  for (const block of v) {
    if (!isRecord(block) || block['type'] !== 'tool_result') continue;
    out.push({
      type: 'tool_result',
      id: str(block['tool_use_id']) ?? '',
      content: resultContent(block['content']),
      isError: block['is_error'] === true,
    });
  }
  return out;
}

function textFromContent(v: unknown): string {
  if (!Array.isArray(v)) return '';
  let out = '';
  for (const block of v) {
    if (isRecord(block) && block['type'] === 'text') out += str(block['text']) ?? '';
  }
  return out;
}

export function classify(raw: unknown): StreamEvent {
  if (!isRecord(raw)) return IGNORE;

  // The final result object carries num_turns and no dependable type tag.
  const numTurns = num(raw['num_turns']);
  if (numTurns !== null) {
    return {
      kind: 'result',
      sessionId: str(raw['session_id']),
      numTurns,
      isError: raw['is_error'] === true,
      usage: parseUsage(raw['usage']),
      costUsdEstimate: num(raw['total_cost_usd']),
      durationApiMs: num(raw['duration_api_ms']),
    };
  }

  switch (raw['type']) {
    case 'system': {
      // Host hook chatter leaks into our runs when the machine has SessionStart
      // hooks configured. It is not ours and must not reach the gateway.
      if (raw['subtype'] === 'init') {
        const tools = raw['tools'];
        return {
          kind: 'init',
          sessionId: str(raw['session_id']),
          tools: Array.isArray(tools) ? tools.filter((t): t is string => typeof t === 'string') : [],
        };
      }
      return IGNORE;
    }

    case 'stream_event': {
      const event = raw['event'];
      if (!isRecord(event)) return IGNORE;
      if (event['type'] !== 'content_block_delta') return IGNORE;
      const delta = event['delta'];
      if (!isRecord(delta) || delta['type'] !== 'text_delta') return IGNORE;
      const text = str(delta['text']);
      return text === null ? IGNORE : { kind: 'text_delta', text };
    }

    case 'assistant': {
      const message = raw['message'];
      if (!isRecord(message)) return IGNORE;
      return {
        kind: 'assistant',
        sessionId: str(raw['session_id']),
        text: textFromContent(message['content']),
        usage: parseUsage(message['usage']),
        toolUses: toolsFromContent(message['content']),
        blocks: blocksFromContent(message['content']),
      };
    }

    case 'user': {
      // Not a turn and not usage — only what the tools said. Counting it as a
      // turn would move every ceiling in the system.
      const message = raw['message'];
      if (!isRecord(message)) return IGNORE;
      const blocks = resultsFromContent(message['content']);
      return blocks.length === 0
        ? IGNORE
        : { kind: 'tool_results', sessionId: str(raw['session_id']), blocks };
    }

    case 'rate_limit_event': {
      const info = raw['rate_limit_info'];
      if (!isRecord(info)) return IGNORE;
      return {
        kind: 'rate_limit',
        info: {
          status: str(info['status']) ?? 'unknown',
          resetsAt: num(info['resetsAt']),
          rateLimitType: str(info['rateLimitType']) ?? 'unknown',
          isUsingOverage: info['isUsingOverage'] === true,
        },
      };
    }

    default:
      return IGNORE;
  }
}

/** Parses one NDJSON line into a StreamEvent. Malformed JSON becomes `ignore`. */
export function classifyLine(line: string): StreamEvent {
  try {
    return classify(JSON.parse(line));
  } catch {
    return IGNORE;
  }
}
