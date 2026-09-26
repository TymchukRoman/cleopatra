import { describe, it, expect } from 'vitest';
import { validateWorkflow, NODE_KINDS, appendContent, contentFromLines } from '../src/index.js';

/**
 * A workflow keeps an overlay up to date (D-150): a step that writes lines to
 * a panel on the desktop, made the first time it runs. It is how "dynamic
 * content" reaches an overlay without anyone typing it.
 */
const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
const spec = (params: Record<string, unknown>) => ({
  name: 'pc-temp', description: 'x', inputs: [{ kind: 'number', name: 'cpu', label: 'CPU' }],
  nodes: [start, { id: 'show', kind: 'overlay', label: 'Show it', position: { x: 260, y: 0 }, params }],
  edges: [{ from: 'start', port: 'out', to: 'show' }],
});

describe('the overlay node', () => {
  it('is a kind a workflow may have, and validates with its defaults', () => {
    expect(NODE_KINDS).toContain('overlay');
    const out = validateWorkflow(spec({ overlay: 'PC temperature', text: 'CPU: {{ inputs.cpu }} °C' }));
    expect(out.ok, JSON.stringify(out.problems)).toBe(true);
    const node = out.workflow!.nodes.find((n) => n.id === 'show')!;
    expect(node.params).toMatchObject({ overlayKind: 'metrics', mode: 'replace' });
  });

  it('checks the references in what it writes, like every other template', () => {
    const out = validateWorkflow(spec({ overlay: 'PC temperature', text: 'CPU: {{ nodes.nowhere.output }}' }));
    expect(out.ok).toBe(false);
    expect(out.problems.some((p) => p.node === 'show')).toBe(true);
  });

  it('refuses an empty title', () => {
    expect(validateWorkflow(spec({ overlay: '  ', text: 'x' })).ok).toBe(false);
  });
});

describe('adding to an overlay', () => {
  it('keeps ticks and skips a repeated to-do, and updates a metric by its label', () => {
    const todo = appendContent(contentFromLines('todo', '[x] a'), contentFromLines('todo', 'a\nb'));
    expect(todo).toMatchObject({ items: [{ text: 'a', done: true }, { text: 'b', done: false }] });
    const metrics = appendContent(contentFromLines('metrics', 'CPU: 61\nGPU: 55'), contentFromLines('metrics', 'cpu: 64\nFan: 1200'));
    expect(metrics).toEqual({ kind: 'metrics', rows: [{ label: 'CPU', value: '64' }, { label: 'GPU', value: '55' }, { label: 'Fan', value: '1200' }] });
  });
});
