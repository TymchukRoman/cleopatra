import { describe, it, expect } from 'vitest';

import { classify } from '../src/runner/events.js';
import { consumeStream, createRunAccumulator, DEFAULT_CAPS } from '../src/runner/run.js';
import { scrubTranscript, type TranscriptEvent } from '../src/runner/transcript.js';

/**
 * What the run actually did (issue 5).
 *
 * The reported complaint: chat shows an answer where Claude Code shows work.
 * The cause was in the classifier — `toolsFromContent` kept tool *names* and
 * threw the inputs away, tool results were never classified at all, and thinking
 * blocks were dropped on the floor. A pane built on that can only ever say
 * "Using repo_read", which is why a forty-second turn read as a stall.
 *
 * The security half matters as much as the feature. A transcript carries tool
 * inputs and tool results, and those are the one place in this system where a
 * credential can travel as ordinary data — `host_exec` runs a command line, and
 * command lines contain tokens. Invariant 9 says secrets never enter logs; a
 * transcript that reaches the database and the browser is both. So it is
 * scrubbed on the way out, and this file asserts that before it asserts anything
 * about rendering.
 */

const line = (o: unknown): string => `${JSON.stringify(o)}\n`;

const assistantWith = (content: unknown[]): unknown => ({
  type: 'assistant',
  session_id: 's1',
  message: { content, usage: { input_tokens: 1, output_tokens: 1 } },
});

describe('classifying what a turn contained', () => {
  it('keeps a tool call’s input, not only its name', () => {
    const e = classify(assistantWith([
      { type: 'tool_use', id: 't1', name: 'repo_read', input: { repoId: 'r', path: 'src/a.ts' } },
    ]));

    expect(e.kind).toBe('assistant');
    if (e.kind !== 'assistant') return;
    expect(e.blocks).toEqual([
      { type: 'tool_use', id: 't1', name: 'repo_read', input: { repoId: 'r', path: 'src/a.ts' } },
    ]);
    // The old shape stays, because the step narration is built on it.
    expect(e.toolUses).toEqual(['repo_read']);
  });

  it('classifies the tool result that comes back', () => {
    // Results arrive as a `user` message, which was ignored entirely — so the
    // pane could say a tool was called and never what it answered.
    const e = classify({
      type: 'user',
      session_id: 's1',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 't1', content: 'export const a = 1;' }],
      },
    });

    expect(e.kind).toBe('tool_results');
    if (e.kind !== 'tool_results') return;
    expect(e.blocks).toEqual([
      { type: 'tool_result', id: 't1', content: 'export const a = 1;', isError: false },
    ]);
  });

  it('carries a failed tool result as a failure', () => {
    const e = classify({
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 't2', content: 'no such file', is_error: true }],
      },
    });
    if (e.kind !== 'tool_results') throw new Error('expected tool_results');
    expect(e.blocks[0]).toMatchObject({ isError: true });
  });

  it('flattens a tool result whose content arrived as blocks', () => {
    // The CLI sends either a string or an array of content blocks. A pane that
    // handled only the string case rendered "[object Object]".
    const e = classify({
      type: 'user',
      message: {
        content: [{
          type: 'tool_result', tool_use_id: 't3',
          content: [{ type: 'text', text: 'line one' }, { type: 'text', text: 'line two' }],
        }],
      },
    });
    if (e.kind !== 'tool_results') throw new Error('expected tool_results');
    expect(e.blocks[0]!.content).toBe('line one\nline two');
  });

  it('keeps thinking, so a long silence has something in it', () => {
    const e = classify(assistantWith([{ type: 'thinking', thinking: 'weighing two options' }]));
    if (e.kind !== 'assistant') throw new Error('expected assistant');
    expect(e.blocks).toEqual([{ type: 'thinking', text: 'weighing two options' }]);
  });

  it('keeps text and tool calls in the order they happened', () => {
    // Order is the whole point of a transcript. Grouping by type would put every
    // tool call after every sentence and misdescribe what the run did.
    const e = classify(assistantWith([
      { type: 'text', text: 'Let me look.' },
      { type: 'tool_use', id: 't1', name: 'repo_list', input: {} },
      { type: 'text', text: 'Found it.' },
    ]));
    if (e.kind !== 'assistant') throw new Error('expected assistant');
    expect(e.blocks.map((b) => b.type)).toEqual(['text', 'tool_use', 'text']);
  });

  it('ignores a redacted thinking block rather than inventing text for it', () => {
    const e = classify(assistantWith([{ type: 'redacted_thinking', data: 'opaque' }]));
    if (e.kind !== 'assistant') throw new Error('expected assistant');
    expect(e.blocks).toEqual([{ type: 'thinking', text: '', redacted: true }]);
  });
});

describe('the accumulator builds a transcript', () => {
  it('collects blocks across turns, in order', () => {
    const acc = createRunAccumulator(DEFAULT_CAPS);
    acc.push(line(assistantWith([
      { type: 'text', text: 'Looking.' },
      { type: 'tool_use', id: 't1', name: 'repo_read', input: { path: 'a.ts' } },
    ])));
    acc.push(line({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    }));
    acc.push(line(assistantWith([{ type: 'text', text: 'Done.' }])));

    const result = acc.finish();
    expect(result.transcript.map((e) => e.type)).toEqual([
      'text', 'tool_use', 'tool_result', 'text',
    ]);
  });

  it('reports each block as it arrives, for a pane that cannot wait', () => {
    const seen: TranscriptEvent[] = [];
    const acc = createRunAccumulator(DEFAULT_CAPS, { onTranscript: (e) => seen.push(e) });
    acc.push(line(assistantWith([
      { type: 'tool_use', id: 't1', name: 'repo_exec', input: { command: 'npm test' } },
    ])));

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ type: 'tool_use', name: 'repo_exec' });
  });

  it('leaves the existing fixtures classified exactly as before', () => {
    // The transcript is additive. A fixture that parsed to one answer before must
    // parse to the same answer now, or every ceiling built on this moved.
    const ndjson = [
      line(assistantWith([{ type: 'text', text: 'hello' }])),
      line({ num_turns: 1, is_error: false, session_id: 's1', usage: { input_tokens: 5, output_tokens: 2 } }),
    ].join('');

    const result = consumeStream(ndjson);
    expect(result.text).toBe('hello');
    expect(result.numTurns).toBe(1);
    expect(result.stoppedBy).toBe('end');
  });
});

describe('a transcript never carries a credential (Invariant 9)', () => {
  it('scrubs a token out of a tool call’s input', () => {
    /**
     * The realistic leak. `host_exec` takes a command line, and a command line
     * is exactly where a token gets typed — so the input block is the one part
     * of a run most likely to hold a live credential, and it is the part this
     * change newly sends to the browser and writes to the database.
     */
    const scrubbed = scrubTranscript([{
      type: 'tool_use', id: 't1', name: 'host_exec',
      input: { command: 'curl -H "Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz012345"' },
    }]);

    expect(JSON.stringify(scrubbed)).not.toContain('sk-abcdefghijklmnopqrstuvwxyz012345');
    expect(JSON.stringify(scrubbed)).toContain('[REDACTED]');
  });

  it('scrubs a secret out of a tool result', () => {
    const scrubbed = scrubTranscript([{
      type: 'tool_result', id: 't1', isError: false,
      content: 'TELEGRAM_TOKEN=123456789:AAHfaKeToKeNvAlUeThatIsLongEnough12345',
    }]);
    expect(JSON.stringify(scrubbed)).not.toContain('AAHfaKeToKeNvAlUeThatIsLongEnough12345');
  });

  it('redacts a field named like a credential wherever it sits', () => {
    const scrubbed = scrubTranscript([{
      type: 'tool_use', id: 't1', name: 'anything',
      input: { nested: { apiKey: 'plain-looking-value', keep: 'visible' } },
    }]);
    const json = JSON.stringify(scrubbed);
    expect(json).not.toContain('plain-looking-value');
    expect(json).toContain('visible');
  });

  it('bounds a huge tool result rather than storing all of it', () => {
    // A `repo_read` of a large file would otherwise land in the database and be
    // sent to the browser in full, once per run.
    const scrubbed = scrubTranscript([{
      type: 'tool_result', id: 't1', isError: false, content: 'x'.repeat(200_000),
    }]);
    const block = scrubbed[0];
    if (block?.type !== 'tool_result') throw new Error('expected tool_result');
    expect(block.content.length).toBeLessThan(20_000);
    expect(block.truncated).toBe(true);
  });
});
