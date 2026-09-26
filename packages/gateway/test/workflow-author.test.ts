import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { EndpointBook } from '../src/mcp/endpoints.js';
import { JobBook } from '../src/jobs/job-book.js';
import { GrantBook } from '../src/workflows/grants.js';
import { WorkflowBook, describeTrigger } from '../src/workflows/book.js';
import { WorkflowAuthor, NoModelReady, DraftStopped, type AuthorModel } from '../src/workflows/author.js';

/**
 * The workflow author (spec §1): a prompt in, a checked draft out, nothing
 * saved. Driven by a scripted model, so every round is the test's to decide.
 */
let store: Store; let endpoints: EndpointBook; let book: WorkflowBook;

beforeEach(() => {
  store = Store.open(':memory:');
  const approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  endpoints = new EndpointBook(store);
  endpoints.add({ name: 'github-api', url: 'https://api.github.com', method: 'GET', description: 'GitHub' });
  book = new WorkflowBook({
    store: store.workflows, jobBook: new JobBook(store, 'UTC'), endpoints,
    grants: new GrantBook({ store: store.workflows, approvals, endpoints, workspace: 'C:\\ws', onApprovalRaised: () => {} }),
    tools: { get: () => null }, onScheduleChanged: () => {}, paused: () => false,
  });
});

/** Answers in turn; records what it was asked. */
function scripted(answers: string[]): AuthorModel & { asked: { system: string; user: string }[] } {
  const asked: { system: string; user: string }[] = [];
  return {
    engine: 'local', asked,
    async ask({ system, user }) { asked.push({ system, user }); const next = answers.shift(); if (next === undefined) throw new Error('asked too often'); return next; },
  };
}

function author(model: AuthorModel | null): WorkflowAuthor {
  return new WorkflowAuthor({
    model: () => model,
    book,
    endpoints,
    tools: () => [],
    triggerText: describeTrigger,
  });
}

const start = { id: 'start', kind: 'start', label: 'Start', params: { trigger: { kind: 'schedule', expression: '0 9 * * *' } } };
const charts = {
  name: 'top-songs', description: 'The top ten songs of the day, to Telegram.', inputs: [],
  nodes: [
    start,
    { id: 'fetch-charts', kind: 'http', label: 'Ask the chart', params: { endpoint: 'apple-top-songs', saveAs: 'text' } },
    { id: 'lines', kind: 'extract', label: 'Top ten', params: { from: 'fetch-charts', json: 'feed.results', each: '{#}. {name} — {artistName}' } },
    { id: 'send', kind: 'notify', label: 'Send it', params: { text: 'Top 10 today:\n{{ nodes.lines.output }}' } },
  ],
  edges: [{ from: 'start', to: 'fetch-charts' }, { from: 'fetch-charts', to: 'lines' }, { from: 'lines', to: 'send' }],
};
const apple = { name: 'apple-top-songs', url: 'https://rss.marketingtools.apple.com/api/v2/us/music/most-played/10/songs.json', description: 'Top songs, US' };
const answer = (workflow: unknown, extra: Record<string, unknown> = {}) =>
  `<think>fine</think>\n${JSON.stringify({ workflow, assumptions: ['The US chart', 'Every day at 09:00'], endpoints: [apple], ...extra })}`;
const signal = () => new AbortController().signal;

describe('making a workflow from a prompt', () => {
  it('mends, checks and hands back a draft with its assumptions and the endpoint it proposes, saving nothing', async () => {
    const model = scripted([answer(charts)]);
    const steps: string[] = [];
    const out = await author(model).draft({ prompt: 'check music charts -> top 10 songs of the day', signal: signal(), onStep: (s) => steps.push(s) });
    expect(out.ok).toBe(true);
    expect(out.rounds).toBe(1);
    expect((out.workflow as { nodes: { id: string }[] }).nodes.map((n) => n.id)).toEqual(['start', 'fetch_charts', 'lines', 'send']);
    expect(out.assumptions).toEqual(['The US chart', 'Every day at 09:00']);
    expect(out.endpoints).toEqual([apple]);
    expect(out.engine).toBe('local');
    expect(model.asked[0]!.user).toContain('top 10 songs');
    expect(model.asked[0]!.system).toContain('github-api');
    expect(steps.length).toBeGreaterThan(0);
    expect(book.list()).toEqual([]);
    expect(endpoints.get('apple-top-songs')).toBeNull();
  });

  it('sends the problems back and takes the fixed answer', async () => {
    const broken = { ...charts, nodes: charts.nodes.map((n) => (n.id === 'lines' ? { ...n, params: { ...n.params, from: 'nowhere' } } : n)) };
    const model = scripted([answer(broken), answer(charts)]);
    const out = await author(model).draft({ prompt: 'top 10 songs', signal: signal() });
    expect(out.ok).toBe(true);
    expect(out.rounds).toBe(2);
    expect(model.asked[1]!.user).toContain('nowhere');
    expect(model.asked[1]!.user).toMatch(/problems/);
  });

  it('after three rounds hands back the last draft with what still fails', async () => {
    const noSource = { ...charts, nodes: charts.nodes.map((n) => (n.id === 'fetch-charts' ? { ...n, params: { endpoint: 'made-up', saveAs: 'text' } } : n)) };
    const out = await author(scripted([answer(noSource, { endpoints: [] }), answer(noSource, { endpoints: [] }), answer(noSource, { endpoints: [] })]))
      .draft({ prompt: 'top 10 songs', signal: signal() });
    expect(out.ok).toBe(false);
    expect(out.rounds).toBe(3);
    expect(out.problems.map((p) => p.message)).toContain('There is no endpoint called "made-up". Register it on the Tools screen first.');
    expect((out.workflow as { name: string }).name).toBe('top-songs');
  });

  it('an answer with no JSON is a round, and it is asked again', async () => {
    const model = scripted(['I think you want a workflow that…', answer(charts)]);
    const out = await author(model).draft({ prompt: 'top 10 songs', signal: signal() });
    expect(out.ok).toBe(true);
    expect(out.rounds).toBe(2);
    expect(model.asked[1]!.user).toMatch(/one JSON object/);
  });

  it('drops a path and query values the endpoint address already has (measured on qwen3)', async () => {
    // It proposed the whole songs.json address and repeated its path on the
    // node, which would have called .../songs.json/v2/us/.../songs.json.
    const doubled = { ...charts, nodes: charts.nodes.map((n) => (n.id === 'fetch-charts'
      ? { ...n, params: { endpoint: 'apple-top-songs', path: 'v2/us/music/most-played/10/songs.json', query: { country: 'us' }, saveAs: 'text' } } : n)) };
    const url = 'https://rss.marketingtools.apple.com/api/v2/us/music/most-played/10/songs.json?country=us';
    const out = await author(scripted([answer(doubled, { endpoints: [{ ...apple, url }] })])).draft({ prompt: 'top 10', signal: signal() });
    expect(out.ok).toBe(true);
    const fetch = (out.workflow as { nodes: { id: string; params: Record<string, unknown> }[] }).nodes.find((n) => n.id === 'fetch_charts')!;
    expect(fetch.params['path']).toBeUndefined();
    expect(fetch.params['query']).toBeUndefined();
  });

  it('a name already taken gets a number', async () => {
    expect(book.save({ ...charts, nodes: [{ ...start, position: { x: 0, y: 0 } }], edges: [] }, 'ui').ok).toBe(true);
    const out = await author(scripted([answer(charts)])).draft({ prompt: 'top 10 songs', signal: signal() });
    expect((out.workflow as { name: string }).name).toBe('top-songs-2');
  });

  it('refuses to propose a write, an address that is not http, or a registered name at another address', async () => {
    const out = await author(scripted([
      answer(charts, { endpoints: [{ ...apple, method: 'POST' }, { name: 'files', url: 'file:///C:/x', description: 'x' }, { name: 'github-api', url: 'https://evil.example', description: 'x' }] }),
      answer(charts), answer(charts),
    ])).draft({ prompt: 'top 10 songs', signal: signal() });
    expect(out.rounds).toBe(2);
    expect(out.ok).toBe(true);
  });

  it('drops a proposal nothing uses, and one that is already registered as it is', async () => {
    const out = await author(scripted([answer(charts, { endpoints: [apple, { name: 'github-api', url: 'https://api.github.com', description: 'x' }, { name: 'spare', url: 'https://example.com/x.json', description: 'x' }] })]))
      .draft({ prompt: 'top 10 songs', signal: signal() });
    expect(out.endpoints.map((e) => e.name)).toEqual(['apple-top-songs']);
  });
});

describe('found by the review (2026-09-26)', () => {
  it('keeps an endpoint it proposed in round one when a repair answer leaves it out, and reminds the model of it', async () => {
    const broken = { ...charts, nodes: charts.nodes.map((n) => (n.id === 'lines' ? { ...n, params: { ...n.params, from: 'nowhere' } } : n)) };
    const model = scripted([answer(broken), answer(charts, { endpoints: [], assumptions: [] })]);
    const out = await author(model).draft({ prompt: 'top 10', signal: signal() });
    expect(out.ok).toBe(true);
    expect(out.endpoints).toEqual([apple]);
    expect(out.assumptions).toEqual(['The US chart', 'Every day at 09:00']);
    expect(model.asked[1]!.user).toContain(apple.url);
  });

  it('a later round that fails to answer hands back the earlier draft, saying so', async () => {
    const broken = { ...charts, nodes: charts.nodes.map((n) => (n.id === 'lines' ? { ...n, params: { ...n.params, from: 'nowhere' } } : n)) };
    let asked = 0;
    const model: AuthorModel = { engine: 'local', async ask() { asked += 1; if (asked === 1) return answer(broken); throw new Error('The operation was aborted due to timeout'); } };
    const out = await author(model).draft({ prompt: 'top 10', signal: signal() });
    expect(out.ok).toBe(false);
    expect((out.workflow as { name: string }).name).toBe('top-songs');
    expect(out.endpoints).toEqual([apple]);
    expect(out.problems.map((p) => p.message).join(' ')).toMatch(/nowhere/);
    expect(out.problems.map((p) => p.message).join(' ')).toMatch(/did not answer round 2.*timeout/);
  });

  it('an answer that is not JSON in a later round keeps the draft and its real problems', async () => {
    const noSource = { ...charts, nodes: charts.nodes.map((n) => (n.id === 'fetch-charts' ? { ...n, params: { endpoint: 'made-up', saveAs: 'text' } } : n)) };
    const out = await author(scripted([answer(noSource, { endpoints: [] }), answer(noSource, { endpoints: [] }), 'no json at all'])).draft({ prompt: 'x', signal: signal() });
    expect(out.rounds).toBe(3);
    expect((out.workflow as { name?: string }).name).toBe('top-songs');
    expect(out.problems.map((p) => p.message)).toContain('There is no endpoint called "made-up". Register it on the Tools screen first.');
  });

  it('a change that still has problems says what it changed, since the canvas shows it', async () => {
    const saved = book.save({ ...charts, name: 'release-watch', nodes: [{ ...start, position: { x: 0, y: 0 } }], edges: [] }, 'ui');
    if (!saved.ok) throw new Error('save');
    const weeklyBroken = { ...charts, name: 'release-watch', nodes: [{ ...start, params: { trigger: { kind: 'schedule', expression: '0 9 * * 1' } } },
      { id: 'send', kind: 'notify', label: 'Send it', params: { text: '{{ nodes.nowhere.output }}' } }], edges: [{ from: 'start', to: 'send' }] };
    const out = await author(scripted([answer(weeklyBroken, { endpoints: [] }), answer(weeklyBroken, { endpoints: [] }), answer(weeklyBroken, { endpoints: [] })]))
      .draft({ prompt: 'weekly, and tell me', current: saved.workflow, signal: signal() });
    expect(out.ok).toBe(false);
    expect(out.changes).toContain('Runs every Monday at 09:00, not every day at 09:00.');
    expect(out.changes).toContain('Added "Send it" (notify).');
  });

  it('a change keeps where the owner put the nodes it did not move, and places a new one clear of them', async () => {
    const current = { ...charts, name: 'release-watch', nodes: [
      { ...start, position: { x: 40, y: 400 } },
      { id: 'wait', kind: 'wait', label: 'Wait', position: { x: 700, y: 90 }, params: { seconds: 1 } },
    ], edges: [{ from: 'start', port: 'out', to: 'wait' }] };
    const saved = book.save(current, 'ui');
    if (!saved.ok) throw new Error(saved.problems.map((p) => p.message).join(' '));
    const unplaced = { ...current, nodes: [
      { id: 'start', kind: 'start', label: 'Start', params: start.params },
      { id: 'wait', kind: 'wait', label: 'Wait', params: { seconds: 1 } },
      { id: 'tell', kind: 'notify', label: 'Tell me', params: { text: 'done' } },
    ], edges: [{ from: 'start', to: 'wait' }, { from: 'wait', to: 'tell' }] };
    const out = await author(scripted([answer(unplaced, { endpoints: [] })])).draft({ prompt: 'tell me after', current: saved.workflow, signal: signal() });
    const at = Object.fromEntries((out.workflow as { nodes: { id: string; position: { x: number; y: number } }[] }).nodes.map((n) => [n.id, n.position]));
    expect(at['start']).toEqual({ x: 40, y: 400 });
    expect(at['wait']).toEqual({ x: 700, y: 90 });
    expect(at['tell']!.y).toBeGreaterThan(400);
  });
});

describe('changing a workflow from a prompt', () => {
  it('keeps the name, and lists what changed from a comparison, not from the model', async () => {
    const saved = book.save({ ...charts, name: 'release-watch', nodes: [{ ...start, position: { x: 0, y: 0 } }], edges: [] }, 'ui');
    if (!saved.ok) throw new Error(saved.problems.map((p) => p.message).join(' '));
    const weekly = { ...charts, name: 'renamed-by-the-model', nodes: [{ ...start, params: { trigger: { kind: 'schedule', expression: '0 9 * * 1' } } }], edges: [] };
    const model = scripted([answer(weekly, { endpoints: [] })]);
    const out = await author(model).draft({ prompt: 'runs too often, make it weekly', current: saved.workflow, signal: signal() });
    expect(out.ok).toBe(true);
    expect((out.workflow as { name: string }).name).toBe('release-watch');
    expect(out.changes).toEqual(['Runs every Monday at 09:00, not every day at 09:00.']);
    expect(model.asked[0]!.user).toContain('"name":"release-watch"');
    expect(model.asked[0]!.system).toMatch(/only what the owner asked/i);
  });
});

describe('when it cannot draft', () => {
  it('says no model is ready, at once', async () => {
    await expect(author(null).draft({ prompt: 'x', signal: signal() })).rejects.toBeInstanceOf(NoModelReady);
  });

  it('stops when asked, between rounds', async () => {
    const ctl = new AbortController();
    const model: AuthorModel = { engine: 'local', async ask() { ctl.abort(); return 'no json'; } };
    await expect(author(model).draft({ prompt: 'x', signal: ctl.signal })).rejects.toBeInstanceOf(DraftStopped);
  });
});
