import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DraftView } from '../src/api.js';
import { draftWorkflow } from '../src/workflows/model.js';
import { DraftComposer, DraftedNote } from '../src/workflows/Author.js';

/**
 * The screens' side of the workflow author (spec §8): a box to describe or
 * change a workflow, and what came back, shown before anything is saved.
 */
const workflow = {
  name: 'top-songs', description: 'The top ten songs.', inputs: [],
  nodes: [{ id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } }],
  edges: [], limits: { wallClockMinutes: 30, concurrency: 1 },
};
const ready = (over: Partial<NonNullable<DraftView['result']>> = {}, kind: DraftView['kind'] = 'create'): DraftView => ({
  id: 'd1', status: 'ready', kind, workflow: null, prompt: 'top 10 songs', steps: ['Asking the local model', 'Checking it'],
  startedAt: '2026-09-26T09:00:00.000Z', endedAt: '2026-09-26T09:00:30.000Z', error: null,
  result: {
    ok: true, workflow, problems: [], assumptions: ['The US chart', 'Every day at 09:00'],
    endpoints: [{ name: 'apple-top-songs', url: 'https://rss.marketingtools.apple.com/api/v2/us/music/most-played/10/songs.json', description: 'Top songs' }],
    changes: [], rounds: 1, engine: 'local', ...over,
  },
});

describe('loading a draft into the editor', () => {
  it('takes a draft the schema accepts, with what the gateway still found', () => {
    const out = draftWorkflow(ready({ ok: false, problems: [{ node: 'fetch', field: 'params.endpoint', message: 'There is no endpoint called "x".' }] }).result);
    expect(out.workflow?.name).toBe('top-songs');
    expect(out.problems).toEqual(['fetch: There is no endpoint called "x".']);
  });

  it('refuses one it cannot draw, and says why', () => {
    const out = draftWorkflow(ready({ ok: false, workflow: { name: 'x', nodes: 'nope' }, problems: [{ node: null, field: null, message: 'The answer was not one JSON object.' }] }).result);
    expect(out.workflow).toBeNull();
    expect(out.problems).toEqual(['The answer was not one JSON object.']);
    expect(draftWorkflow(null)).toEqual({ workflow: null, problems: [] });
  });
});

describe('what came back', () => {
  it('lists what it assumed and the endpoints it will register on save, each with a way to try it', () => {
    const html = renderToStaticMarkup(<DraftedNote draft={ready()} onDismiss={() => {}} />);
    expect(html).toContain('Drafted by Cleo');
    expect(html).toContain('The US chart');
    expect(html).toContain('apple-top-songs');
    expect(html).toContain('rss.marketingtools.apple.com');
    expect(html).toContain('Try');
    expect(html).toMatch(/register.*when you save/i);
  });

  it('for a change, lists what changed; when it could not fix everything, what is left', () => {
    const html = renderToStaticMarkup(<DraftedNote draft={ready({ changes: ['Runs every Monday at 09:00, not every day at 09:00.'], endpoints: [] }, 'change')} onDismiss={() => {}} />);
    expect(html).toContain('What changed');
    expect(html).toContain('Runs every Monday at 09:00');
    const stuck = renderToStaticMarkup(<DraftedNote draft={ready({ ok: false, problems: [{ node: 'fetch', field: null, message: 'No endpoint.' }] })} onDismiss={() => {}} />);
    expect(stuck).toContain('Still to fix');
    expect(stuck).toContain('No endpoint.');
  });

  it('says so when a change changed nothing', () => {
    expect(renderToStaticMarkup(<DraftedNote draft={ready({ changes: [], endpoints: [] }, 'change')} onDismiss={() => {}} />)).toContain('Nothing changed');
  });
});

describe('the box', () => {
  it('asks what it should do, and will not draft nothing', () => {
    const html = renderToStaticMarkup(<DraftComposer mode="create" onReady={() => {}} />);
    expect(html).toContain('aria-label="What should it do?"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Draft it<\/button>/);
  });

  it('for a change, asks what should change', () => {
    const html = renderToStaticMarkup(<DraftComposer mode="change" name="release-watch" spec={() => workflow} onReady={() => {}} onClose={() => {}} />);
    expect(html).toContain('aria-label="What should change?"');
    expect(html).toContain('Change it');
    expect(html).toContain('Cancel');
  });
});

describe('problems said twice', () => {
  it('are shown once: the gateway and the editor both find a broken result (live run, 2026-09-26)', async () => {
    const { groupProblems } = await import('../src/views/WorkflowPage.js');
    const p = { node: null, field: 'result', message: '"{{ nodes.a-b.output }}" is not something a template can read.' };
    const q = { node: 'fetch', field: 'params.endpoint', message: 'No endpoint.' };
    const out = groupProblems([p, q, { ...p }, { ...q }]);
    expect(out.result).toEqual([p.message]);
    expect(out.byNode['fetch']).toEqual(['No endpoint.']);
  });
});

describe('what Save registers (review, 2026-09-26)', () => {
  // A Save that registered the endpoint and then failed on the workflow left
  // every later Save refused: "There is already an endpoint called x".
  const apple = { name: 'apple-top-songs', url: 'https://rss.marketingtools.apple.com/api/v2/us/music/most-played/10/songs.json', description: 'Top songs' };
  const uses = (endpoint: string) => [{ id: 'fetch', kind: 'http', params: { endpoint } }] as never;

  it('registers a proposal a node uses, and skips one already registered at the same address', async () => {
    const { endpointsToRegister } = await import('../src/workflows/model.js');
    expect(endpointsToRegister([apple], [], uses('apple-top-songs'))).toEqual({ add: [apple], problem: null });
    expect(endpointsToRegister([apple], [{ name: 'apple-top-songs', url: apple.url }], uses('apple-top-songs'))).toEqual({ add: [], problem: null });
    expect(endpointsToRegister([apple], [], uses('something-else'))).toEqual({ add: [], problem: null });
  });

  it('refuses a name registered at another address, saying which', async () => {
    const { endpointsToRegister } = await import('../src/workflows/model.js');
    const out = endpointsToRegister([apple], [{ name: 'apple-top-songs', url: 'https://example.com/other.json' }], uses('apple-top-songs'));
    expect(out.add).toEqual([]);
    expect(out.problem).toContain('https://example.com/other.json');
  });
});
