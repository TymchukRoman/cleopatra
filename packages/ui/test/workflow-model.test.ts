import { describe, it, expect } from 'vitest';
import { validateWorkflow } from '@cleo/shared';
import { idFromLabel, toFlow, fromFlow, referencesFor, summaryOf, defaultParams, KIND_INFO } from '../src/workflows/model.js';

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
      'run.id', 'run.startedAt', 'workflow.name', 'now',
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
