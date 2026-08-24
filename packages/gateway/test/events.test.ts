import { describe, it, expect } from 'vitest';
import { classify } from '../src/runner/events.js';

describe('classify', () => {
  it('identifies the final result by num_turns, not by a type tag', () => {
    const e = classify({
      is_error: false, num_turns: 3, session_id: 's1', total_cost_usd: 0.18,
      usage: { input_tokens: 2, output_tokens: 4 },
    });
    expect(e.kind).toBe('result');
    if (e.kind === 'result') {
      expect(e.numTurns).toBe(3);
      expect(e.sessionId).toBe('s1');
      expect(e.costUsdEstimate).toBeCloseTo(0.18);
      expect(e.isError).toBe(false);
    }
  });

  it('extracts rate limit window state', () => {
    const e = classify({
      type: 'rate_limit_event', session_id: 's1',
      rate_limit_info: {
        status: 'allowed', resetsAt: 1787500200,
        rateLimitType: 'five_hour', isUsingOverage: false,
      },
    });
    expect(e.kind).toBe('rate_limit');
    if (e.kind === 'rate_limit') {
      expect(e.info.rateLimitType).toBe('five_hour');
      expect(e.info.resetsAt).toBe(1787500200);
      expect(e.info.status).toBe('allowed');
    }
  });

  it('extracts the effective tool allowlist from system init', () => {
    const e = classify({ type: 'system', subtype: 'init', session_id: 's1', tools: ['Bash', 'Read'] });
    expect(e.kind).toBe('init');
    if (e.kind === 'init') expect(e.tools).toEqual(['Bash', 'Read']);
  });

  it('extracts text deltas for streaming', () => {
    const e = classify({
      type: 'stream_event', session_id: 's1',
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } },
    });
    expect(e.kind).toBe('text_delta');
    if (e.kind === 'text_delta') expect(e.text).toBe('hi');
  });

  it('counts a completed assistant message as a turn and carries usage', () => {
    const e = classify({
      type: 'assistant', session_id: 's1',
      message: {
        role: 'assistant', content: [{ type: 'text', text: 'ready' }],
        usage: { input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 13440 },
      },
    });
    expect(e.kind).toBe('assistant');
    if (e.kind === 'assistant') {
      expect(e.usage?.outputTokens).toBe(4);
      expect(e.usage?.cacheReadInputTokens).toBe(13440);
    }
  });

  it('classifies host hook noise as ignorable', () => {
    expect(classify({ type: 'system', subtype: 'hook_started', hook_name: 'SessionStart:startup' }).kind).toBe('ignore');
    expect(classify({ type: 'system', subtype: 'hook_response', hook_name: 'SessionStart:startup' }).kind).toBe('ignore');
  });

  it('never throws on malformed input', () => {
    expect(classify(null).kind).toBe('ignore');
    expect(classify(undefined).kind).toBe('ignore');
    expect(classify('not an object').kind).toBe('ignore');
    expect(classify({ type: 'nonsense' }).kind).toBe('ignore');
    expect(classify({ type: 'stream_event' }).kind).toBe('ignore');
    expect(classify({ num_turns: 'not a number' }).kind).toBe('ignore');
  });
});

/**
 * Tool use, surfaced (issue 7).
 *
 * "Every action should have a visible response" starts here: the stream already
 * says which tool is being called, and the gateway was throwing that away and
 * showing an empty pane instead. A run that spends forty seconds reading three
 * pages looked identical to one that had crashed.
 */
describe('tool activity', () => {
  it('names the tools an assistant turn calls', () => {
    const e = classify({
      type: 'assistant',
      session_id: 's1',
      message: {
        content: [
          { type: 'text', text: 'Let me look.' },
          { type: 'tool_use', id: 'tu_1', name: 'mcp__cleo__fetch_page', input: { url: 'https://x' } },
        ],
      },
    });

    expect(e.kind).toBe('assistant');
    if (e.kind === 'assistant') {
      expect(e.toolUses).toEqual(['mcp__cleo__fetch_page']);
      // The text still arrives; naming the tool must not cost the prose.
      expect(e.text).toBe('Let me look.');
    }
  });

  it('reports no tools for an ordinary answer, rather than an empty-string entry', () => {
    const e = classify({
      type: 'assistant', session_id: 's1',
      message: { content: [{ type: 'text', text: 'hello' }] },
    });
    if (e.kind === 'assistant') expect(e.toolUses).toEqual([]);
  });
});
