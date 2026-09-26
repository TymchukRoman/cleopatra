import { describe, it, expect } from 'vitest';
import { LocalModel } from '../src/engines/local.js';
import { chooseAuthorEngine, localAuthorModel, claudeAuthorModel } from '../src/workflows/author-models.js';

/**
 * Which model drafts, and how it is asked (workflow author spec §7): no tools
 * on either engine, minutes rather than the classifier's seconds on the
 * local one, and a stop that reaches the model.
 */
describe('which engine drafts', () => {
  it('Claude when it is signed in and the owner has not chosen local; the local model otherwise', () => {
    expect(chooseAuthorEngine({ mode: 'subscription', claudeReady: true, localReady: true })).toBe('claude');
    expect(chooseAuthorEngine({ mode: 'auto', claudeReady: true, localReady: true })).toBe('claude');
    expect(chooseAuthorEngine({ mode: 'local', claudeReady: true, localReady: true })).toBe('local');
    expect(chooseAuthorEngine({ mode: 'subscription', claudeReady: false, localReady: true })).toBe('local');
    expect(chooseAuthorEngine({ mode: 'local', claudeReady: true, localReady: false })).toBeNull();
    expect(chooseAuthorEngine({ mode: 'auto', claudeReady: false, localReady: false })).toBeNull();
  });
});

describe('the local model, asked for a draft', () => {
  function recording(answer = '{"workflow":{}}') {
    const sent: { body: Record<string, unknown>; signal: AbortSignal | null }[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent.push({ body: JSON.parse(String(init.body)) as Record<string, unknown>, signal: init.signal ?? null });
      return new Response(JSON.stringify({ choices: [{ message: { content: answer } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    return { sent, model: new LocalModel({ baseUrl: 'http://127.0.0.1:11434', fetchImpl }) };
  }

  it('asks for JSON, with room for a whole workflow, and passes the stop on', async () => {
    const { sent, model } = recording();
    const ctl = new AbortController();
    expect(await localAuthorModel(model).ask({ system: 'brief', user: 'top 10', signal: ctl.signal })).toBe('{"workflow":{}}');
    expect(sent[0]!.body).toMatchObject({ response_format: { type: 'json_object' }, max_tokens: 8000 });
    expect(sent[0]!.body['messages']).toEqual([{ role: 'system', content: 'brief' }, { role: 'user', content: 'top 10' }]);
    ctl.abort();
    expect(sent[0]!.signal?.aborted).toBe(true);
  });

  it('leaves the classifier exactly as it was: no JSON mode, its own budget', async () => {
    const { sent, model } = recording('x');
    await model.complete({ user: 'hi' });
    expect(sent[0]!.body).not.toHaveProperty('response_format');
    expect(sent[0]!.body['max_tokens']).toBe(1500);
  });
});

describe('Claude, asked for a draft', () => {
  it('is one background turn on the router profile, which has no tools, and a stop stops it', async () => {
    const turns: Record<string, unknown>[] = []; const stopped: string[] = [];
    let release: (() => void) | null = null;
    const agent = {
      turn: async (req: Record<string, unknown>) => { turns.push(req); await new Promise<void>((r) => { release = r; }); return { ok: true, text: '{"workflow":{}}' }; },
      stop: (taskId: string) => { stopped.push(taskId); release?.(); return true; },
    };
    const ctl = new AbortController();
    const asked = claudeAuthorModel(agent as never, () => 'draft-1').ask({ system: 'brief', user: 'top 10', signal: ctl.signal });
    await Promise.resolve();
    expect(turns[0]).toMatchObject({ profile: 'router', background: true, taskId: 'draft-1' });
    expect(String(turns[0]!['prompt'])).toContain('brief');
    expect(String(turns[0]!['prompt'])).toContain('top 10');
    ctl.abort();
    expect(stopped).toEqual(['draft-1']);
    expect(await asked).toBe('{"workflow":{}}');
  });

  it('a turn that did not answer is an error with its reason', async () => {
    const agent = { turn: async () => ({ ok: false, text: '', error: 'The quota window is closed.' }), stop: () => true };
    await expect(claudeAuthorModel(agent as never, () => 't').ask({ system: 's', user: 'u', signal: new AbortController().signal }))
      .rejects.toThrow('The quota window is closed.');
  });
});
