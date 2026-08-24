import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  LocalModel, LocalModelUnavailable, LocalModelBadOutput, extractJson,
} from '../src/engines/local.js';

const reply = (content: string): typeof fetch =>
  (async () => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) }) as Response) as unknown as typeof fetch;

const dead: typeof fetch = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;

const model = (f: typeof fetch): LocalModel =>
  new LocalModel({ baseUrl: 'http://127.0.0.1:11434', fetchImpl: f });

describe('extractJson', () => {
  it('finds an object among prose', () => {
    expect(extractJson('Sure! {"a":1} hope that helps')).toBe('{"a":1}');
  });

  it('handles nesting a regex would get wrong', () => {
    expect(extractJson('x {"a":{"b":2}} y')).toBe('{"a":{"b":2}}');
  });

  it('is not fooled by braces inside strings', () => {
    expect(extractJson('{"a":"}"}')).toBe('{"a":"}"}');
  });

  it('survives a thinking model preamble', () => {
    // qwen3 reports `thinking` as a capability and will happily narrate first.
    expect(extractJson('<think>let me consider</think>\n```json\n{"ok":true}\n```'))
      .toBe('{"ok":true}');
  });

  it('returns null when there is no object', () => {
    expect(extractJson('no json here')).toBeNull();
  });
});

describe('LocalModel', () => {
  it('is unconfigured without a base url', () => {
    expect(new LocalModel({ baseUrl: null }).capability().status).toBe('unconfigured');
  });

  it('reports being unreachable as its own failure type', async () => {
    await expect(model(dead).complete({ user: 'hi' })).rejects.toThrow(LocalModelUnavailable);
  });

  it('parses a schema-shaped answer', async () => {
    const schema = z.object({ complexity: z.enum(['trivial', 'hard']) });
    const out = await model(reply('{"complexity":"trivial"}')).completeJson({ user: 'x' }, schema);
    expect(out.complexity).toBe('trivial');
  });

  it('throws rather than returning something plausible when the shape is wrong', async () => {
    /**
     * The rule that makes a local classifier usable: a wrong answer must be
     * distinguishable from a right one. Silently returning garbage is worse than
     * being down, because the caller cannot tell and acts on it.
     */
    const schema = z.object({ complexity: z.enum(['trivial', 'hard']) });
    await expect(model(reply('{"complexity":"medium"}')).completeJson({ user: 'x' }, schema))
      .rejects.toThrow(LocalModelBadOutput);
  });

  it('throws when there is no JSON at all', async () => {
    await expect(model(reply('I think it is fairly simple')).completeJson({ user: 'x' }, z.object({})))
      .rejects.toThrow(LocalModelBadOutput);
  });
});
