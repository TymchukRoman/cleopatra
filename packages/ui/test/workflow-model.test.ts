import { describe, it, expect } from 'vitest';
import { validateWorkflow } from '@cleo/shared';
import { addNodeAfter, freeName, idFromLabel, toFlow, fromFlow, referencesFor, summaryOf, defaultParams, KIND_INFO } from '../src/workflows/model.js';

const spec = {
  name: 'demo', description: 'x', inputs: [{ kind: 'text', name: 'word', label: 'Word' }],
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 200, y: 0 }, params: { times: 3 } },
    { id: 'body', kind: 'shell', label: 'Body', position: { x: 400, y: 100 }, params: { language: 'cmd', script: 'echo {{ inputs.word }}' } },
    { id: 'after', kind: 'notify', label: 'After', position: { x: 400, y: 0 }, params: { text: '{{ nodes.loop.outputs }}' } },
  ],
  edges: [{ from: 'start', port: 'out', to: 'loop' }, { from: 'loop', port: 'each', to: 'body' }, { from: 'loop', port: 'done', to: 'after' }],
};
const w = validateWorkflow(spec).workflow!;

describe('ids from labels', () => {
  it('slugs, and never collides with a taken id (Review Focus 3)', () => {
    expect(idFromLabel('Read sensor', new Set())).toBe('read_sensor');
    expect(idFromLabel('  2 Fast  ', new Set())).toBe('n2_fast');
    expect(idFromLabel('Read sensor', new Set(['read_sensor']))).toBe('read_sensor_2');
    expect(idFromLabel('', new Set())).toBe('node');
  });
});

describe('to and from the canvas', () => {
  it('round-trips without losing a node, an edge or a position', () => {
    const flow = toFlow(w);
    expect(flow.nodes.map((n) => n.id)).toEqual(['start', 'loop', 'body', 'after']);
    expect(flow.edges[1]).toMatchObject({ source: 'loop', sourceHandle: 'each', target: 'body' });
    const back = fromFlow(w, flow.nodes.map((n) => ({ ...n, position: { x: n.position.x + 10, y: n.position.y } })), flow.edges);
    expect(back.nodes[1]!.position).toEqual({ x: 210, y: 0 });
    expect(validateWorkflow(back).ok).toBe(true);
  });

  it('a renamed label keeps the id other templates reference', () => {
    const flow = toFlow(w);
    const renamed = flow.nodes.map((n) => (n.id === 'loop' ? { ...n, data: { ...n.data, node: { ...n.data.node, label: 'Sample' } } } : n));
    const back = fromFlow(w, renamed, flow.edges);
    expect(back.nodes[1]).toMatchObject({ id: 'loop', label: 'Sample' });
  });
});

describe('what a node may reference', () => {
  it('lists inputs, run facts, ancestors\' fields, and a repeat\'s collection after done', () => {
    expect(referencesFor(w, 'after')).toEqual([
      'inputs.word', 'nodes.loop.outputs', 'nodes.loop.numbers', 'nodes.loop.count',
      'run.id', 'run.startedAt', 'workflow.name', 'now', 'today', 'time',
    ]);
    expect(referencesFor(w, 'body')).toContain('nodes.loop.count');
    expect(referencesFor(w, 'body')).not.toContain('nodes.after.output');
  });
});

describe('summaries and defaults', () => {
  it('says the first line of a script, and every kind has a sentence', () => {
    expect(summaryOf(w.nodes[2]!)).toBe('echo {{ inputs.word }}');
    expect(summaryOf(w.nodes[1]!)).toBe('3 times');
    for (const info of Object.values(KIND_INFO)) expect(info.sentence.length).toBeGreaterThan(10);
    expect(defaultParams('shell')).toEqual({ language: 'powershell', script: '', timeoutSeconds: 60, onError: 'stop', retries: 0, retryDelaySeconds: 10 });
  });
});

describe('canvas conveniences (round 2)', () => {
  it('arranges nodes in columns by how far they are from Start, and keeps ids and edges', async () => {
    const { autoLayout } = await import('../src/workflows/model.js');
    const laid = autoLayout(w);
    const x = Object.fromEntries(laid.nodes.map((n) => [n.id, n.position.x]));
    expect(x['start']).toBe(0);
    expect(x[w.nodes[1]!.id]).toBeGreaterThan(0);
    expect(laid.nodes.map((n) => n.id)).toEqual(w.nodes.map((n) => n.id));
    expect(laid.edges).toEqual(w.edges);
  });

  it('duplicates a node beside the original with a fresh id and no edges', async () => {
    const { duplicateNode } = await import('../src/workflows/model.js');
    const original = w.nodes[2]!;
    const out = duplicateNode(w, original.id);
    expect(out).not.toBeNull();
    const copy = out!.workflow.nodes.find((n) => n.id === out!.id)!;
    expect(copy.id).not.toBe(original.id);
    expect(copy.kind).toBe(original.kind);
    expect(copy.params).toEqual(original.params);
    expect(copy.position.x).toBeGreaterThan(original.position.x);
    expect(out!.workflow.edges.some((e) => e.from === copy.id || e.to === copy.id)).toBe(false);
    expect(duplicateNode(w, 'start')).toBeNull();
  });

  it('undo and redo walk the edits; a new edit after an undo drops the redo', async () => {
    const { historyReducer } = await import('../src/workflows/model.js');
    let h = historyReducer({ past: [], present: 1, future: [] }, { type: 'push', value: 2 });
    h = historyReducer(h, { type: 'push', value: 3 });
    h = historyReducer(h, { type: 'undo' });
    expect(h.present).toBe(2);
    h = historyReducer(h, { type: 'redo' });
    expect(h.present).toBe(3);
    h = historyReducer(h, { type: 'undo' });
    h = historyReducer(h, { type: 'push', value: 9 });
    expect(h.future).toEqual([]);
    expect(historyReducer({ past: [], present: 1, future: [] }, { type: 'undo' }).present).toBe(1);
    let big = { past: [] as number[], present: 0, future: [] as number[] };
    for (let i = 1; i <= 80; i += 1) big = historyReducer(big, { type: 'push', value: i });
    expect(big.past.length).toBe(50);
  });
});

describe('one drag is one undo step (round 2)', () => {
  it('replace changes the present without adding a step', async () => {
    const { historyReducer } = await import('../src/workflows/model.js');
    let h = historyReducer({ past: [], present: 1, future: [] }, { type: 'push', value: 2 });
    h = historyReducer(h, { type: 'replace', value: 3 });
    h = historyReducer(h, { type: 'replace', value: 4 });
    expect(h).toEqual({ past: [1], present: 4, future: [] });
    expect(historyReducer(h, { type: 'undo' }).present).toBe(1);
  });
});

describe('found by running real workflows (2026-09-26)', () => {
  it('opens the runs when asked, or when the last run is still going, so a run started elsewhere is seen', async () => {
    const { opensRuns } = await import('../src/workflows/model.js');
    expect(opensRuns('1', null)).toBe(true);
    expect(opensRuns(null, { status: 'running' })).toBe(true);
    expect(opensRuns(null, { status: 'awaiting-approval' })).toBe(true);
    expect(opensRuns(null, { status: 'done' })).toBe(false);
    expect(opensRuns(null, null)).toBe(false);
  });

  it('a result is kept when written and taken out when emptied, so an empty box is no result', async () => {
    const { withResult } = await import('../src/workflows/model.js');
    const kept = withResult(w, '{{ nodes.loop.outputs }}');
    expect(kept.result).toBe('{{ nodes.loop.outputs }}');
    expect('result' in withResult(kept, '   ')).toBe(false);
    expect(validateWorkflow(kept).ok).toBe(true);
  });
});

describe('a free workflow name (round 3)', () => {
  // Duplicate named every copy "<name>-copy", so a second Duplicate failed
  // with "already exists".
  it('keeps the name when it is free, and numbers it when it is not', () => {
    expect(freeName('demo-copy', new Set(['demo']))).toBe('demo-copy');
    expect(freeName('demo-copy', new Set(['demo', 'demo-copy']))).toBe('demo-copy-2');
    expect(freeName('demo-copy', new Set(['demo-copy', 'demo-copy-2']))).toBe('demo-copy-3');
  });

  it('stays within forty characters', () => {
    const long = 'a'.repeat(40);
    const name = freeName(long, new Set([long]));
    expect(name.length).toBeLessThanOrEqual(40);
    expect(name.endsWith('-2')).toBe(true);
  });
});

describe('adding a node after the one selected (owner report, round 3)', () => {
  const base = () => {
    const v = validateWorkflow({
      name: 'demo', description: 'x',
      nodes: [
        { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
        { id: 'fetch', kind: 'wait', label: 'Fetch', position: { x: 260, y: 40 }, params: { seconds: 1 } },
        { id: 'check', kind: 'if', label: 'Check', position: { x: 520, y: 40 }, params: { when: { check: 'ok', node: 'fetch' } } },
      ],
      edges: [{ from: 'start', port: 'out', to: 'fetch' }, { from: 'fetch', port: 'out', to: 'check' }],
    });
    if (!v.ok) throw new Error('invalid');
    return v.workflow!;
  };

  it('names it, places it beside the selected node and runs it after that one', () => {
    const { workflow, id } = addNodeAfter(base(), 'notify', 'Tell me', 'fetch');
    expect(id).toBe('tell_me');
    const added = workflow.nodes.find((n) => n.id === 'tell_me')!;
    expect(added).toMatchObject({ kind: 'notify', label: 'Tell me', position: { x: 520, y: 40 + 140 } });
    expect(workflow.edges).toContainEqual({ from: 'fetch', port: 'out', to: 'tell_me' });
  });

  it('takes the kind as its name when given none, and adds no edge from a node without an out port', () => {
    const { workflow, id } = addNodeAfter(base(), 'wait', '', 'check');
    expect(workflow.nodes.find((n) => n.id === id)?.label).toBe(KIND_INFO.wait.label);
    expect(workflow.edges.filter((e) => e.to === id)).toEqual([]);
  });

  it('goes after the last node, unconnected, with nothing selected', () => {
    const { workflow, id } = addNodeAfter(base(), 'wait', 'Pause', null);
    expect(workflow.nodes.find((n) => n.id === id)?.position).toEqual({ x: 780, y: 40 });
    expect(workflow.edges.filter((e) => e.to === id)).toEqual([]);
  });
});

describe('Save to the Library (owner report, round 3)', () => {
  it('is what the file node is called, and says it', () => {
    expect(KIND_INFO.artifact.label).toBe('Save to the Library');
    expect(KIND_INFO.artifact.sentence).toMatch(/Library/);
  });

  it('added after a node, saves that node\'s result, in a new file each run named for the workflow', () => {
    const v = validateWorkflow({
      name: 'top-songs', description: 'x',
      nodes: [
        { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
        { id: 'lines', kind: 'wait', label: 'Lines', position: { x: 260, y: 0 }, params: { seconds: 1 } },
      ],
      edges: [{ from: 'start', port: 'out', to: 'lines' }],
    });
    const { workflow, id } = addNodeAfter(v.workflow!, 'artifact', 'Keep the list', 'lines');
    const added = workflow.nodes.find((n) => n.id === id)!;
    expect(added.params).toMatchObject({ path: '{{ workflow.name }}.md', content: '{{ nodes.lines.output }}', mode: 'new' });
    expect(validateWorkflow(workflow).ok).toBe(true);
    expect(summaryOf(added)).toContain('new each run');
  });
});
