import { describe, it, expect } from 'vitest';
import { validateWorkflow, type Workflow } from '@cleo/shared';
import { normalizeDraft, describeChanges } from '../src/workflows/author-normalize.js';

/**
 * What the author repairs before checking (workflow author spec §3), and the
 * change list it shows (§1). Measured: qwen3 wrote `fetch-charts` for ids,
 * which the schema refuses, and every reference to it with them.
 */
const drafted = {
  name: 'Top 10 Songs!',
  description: 'The top ten songs of the day.',
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', params: { trigger: { kind: 'manual' } } },
    { id: 'fetch-charts', kind: 'http', label: 'Ask the chart', params: { endpoint: 'apple-top-songs', path: '/songs.json', saveAs: 'text' } },
    { id: 'Top-Ten', kind: 'extract', params: { from: 'fetch-charts', json: 'feed.results', each: '{#}. {name}' } },
    { id: 'send', kind: 'notify', label: 'Send', params: { text: 'Top songs:\n{{ nodes.Top-Ten.output }} ({{nodes.fetch-charts.number}})' } },
  ],
  edges: [{ from: 'start', to: 'fetch-charts' }, { from: 'fetch-charts', port: 'out', to: 'Top-Ten' }, { from: 'Top-Ten', port: 'out', to: 'send' }],
};

describe('normalising a draft', () => {
  const out = normalizeDraft(structuredClone(drafted)) as {
    name: string; nodes: { id: string; label: string; position: { x: number; y: number }; params: Record<string, unknown> }[]; edges: { from: string; to: string; port: string }[];
  };

  it('makes ids and the name valid, and rewrites every reference to an id', () => {
    expect(out.name).toBe('top-10-songs');
    expect(out.nodes.map((n) => n.id)).toEqual(['start', 'fetch_charts', 'top_ten', 'send']);
    expect(out.edges).toEqual([
      { from: 'start', port: 'out', to: 'fetch_charts' },
      { from: 'fetch_charts', port: 'out', to: 'top_ten' },
      { from: 'top_ten', port: 'out', to: 'send' },
    ]);
    expect(out.nodes[2]!.params['from']).toBe('fetch_charts');
    expect(out.nodes[3]!.params['text']).toBe('Top songs:\n{{ nodes.top_ten.output }} ({{nodes.fetch_charts.number}})');
  });

  it('gives a missing label, drops a leading slash from a path, and lays nodes out left to right', () => {
    expect(out.nodes[2]!.label).toBe('Top ten');
    expect(out.nodes[1]!.params['path']).toBe('songs.json');
    expect(out.nodes.map((n) => n.position.x)).toEqual([0, 260, 520, 780]);
  });

  it('comes out valid when the model only made those mistakes', () => {
    const v = validateWorkflow(out);
    expect(v.problems).toEqual([]);
  });

  it('rewrites the result as well (measured: the result kept nodes.extract-songs)', () => {
    const withResult = normalizeDraft({ ...structuredClone(drafted), result: 'Songs: {{ nodes.Top-Ten.output }}' }) as { result: string };
    expect(withResult.result).toBe('Songs: {{ nodes.top_ten.output }}');
  });

  it('keeps two ids that slug alike apart', () => {
    const two = normalizeDraft({ name: 'x-y', description: 'x', nodes: [
      { id: 'start', kind: 'start', label: 'Start', params: { trigger: { kind: 'manual' } } },
      { id: 'read-it', kind: 'wait', label: 'A', params: { seconds: 1 } },
      { id: 'read_it', kind: 'wait', label: 'B', params: { seconds: 1 } },
    ], edges: [{ from: 'start', to: 'read-it' }, { from: 'read-it', to: 'read_it' }] }) as { nodes: { id: string }[]; edges: { from: string; to: string }[] };
    expect(two.nodes.map((n) => n.id)).toEqual(['start', 'read_it', 'read_it_2']);
    expect(two.edges).toEqual([{ from: 'start', port: 'out', to: 'read_it' }, { from: 'read_it', port: 'out', to: 'read_it_2' }]);
  });

  it('keeps a name it is told to keep, for a change', () => {
    expect((normalizeDraft({ ...structuredClone(drafted), name: 'Something Else' }, { name: 'release-watch' }) as { name: string }).name).toBe('release-watch');
  });

  it('keeps positions that are already spread out', () => {
    const placed = normalizeDraft({ name: 'ab', description: 'x', nodes: [
      { id: 'start', kind: 'start', label: 'Start', position: { x: 5, y: 7 }, params: { trigger: { kind: 'manual' } } },
      { id: 'w', kind: 'wait', label: 'W', position: { x: 300, y: 40 }, params: { seconds: 1 } },
    ], edges: [{ from: 'start', to: 'w' }] }) as { nodes: { position: { x: number; y: number } }[] };
    expect(placed.nodes.map((n) => n.position)).toEqual([{ x: 5, y: 7 }, { x: 300, y: 40 }]);
  });

  it('leaves something that is not a workflow for the check to name', () => {
    expect(normalizeDraft('nonsense')).toBe('nonsense');
    expect(normalizeDraft({ name: 'x' })).toEqual({ name: 'x' });
  });
});

describe('what changed, in words', () => {
  const w = (over: Record<string, unknown> = {}, start: Record<string, unknown> = { kind: 'schedule', expression: '0 9 * * *' }): Workflow => validateWorkflow({
    name: 'release-watch', description: 'Latest release.', inputs: [{ kind: 'text', name: 'repo', label: 'Repository', default: 'node' }],
    nodes: [
      { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: start } },
      { id: 'fetch', kind: 'wait', label: 'Ask GitHub', position: { x: 260, y: 0 }, params: { seconds: 1 } },
      { id: 'show', kind: 'notify', label: 'Tell me', position: { x: 520, y: 0 }, params: { text: 'hi' } },
    ],
    edges: [{ from: 'start', port: 'out', to: 'fetch' }, { from: 'fetch', port: 'out', to: 'show' }],
    ...over,
  }).workflow!;
  const trigger = (x: Workflow): string => {
    const t = x.nodes[0]!.kind === 'start' ? x.nodes[0]!.params.trigger : null;
    return t?.kind === 'schedule' ? `on ${t.expression}` : 'when you run it';
  };

  it('says the schedule changed, and nothing else when nothing else did', () => {
    expect(describeChanges(w(), w({}, { kind: 'schedule', expression: '0 9 * * 1' }), trigger)).toEqual(['Runs on 0 9 * * 1, not on 0 9 * * *.']);
  });

  it('names nodes added, removed, renamed and changed, and ignores moves', () => {
    const before = w();
    const after = w({
      nodes: [
        { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'schedule', expression: '0 9 * * *' } } },
        { id: 'fetch', kind: 'wait', label: 'Ask GitHub twice', position: { x: 999, y: 3 }, params: { seconds: 5 } },
        { id: 'log', kind: 'artifact', label: 'Keep it', position: { x: 520, y: 0 }, params: { path: 'x.txt', content: 'x' } },
      ],
      edges: [{ from: 'start', port: 'out', to: 'fetch' }, { from: 'fetch', port: 'out', to: 'log' }],
    });
    expect(describeChanges(before, after, trigger)).toEqual([
      'Renamed "Ask GitHub" to "Ask GitHub twice".',
      'Changed "Ask GitHub twice": seconds.',
      'Added "Keep it" (artifact).',
      'Removed "Tell me".',
    ]);
  });

  it('names inputs, the description and the result', () => {
    const after = w({ description: 'The latest release, weekly.', inputs: [{ kind: 'text', name: 'owner', label: 'Owner', default: 'nodejs' }], result: '{{ nodes.fetch.output }}' });
    expect(describeChanges(w(), after, trigger)).toEqual([
      'Description: "The latest release, weekly."',
      'Added the input "Owner".',
      'Removed the input "Repository".',
      'It now hands back: {{ nodes.fetch.output }}',
    ]);
  });
});
