import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { validateWorkflow } from '@cleo/shared';
import { Outline } from '../src/workflows/Outline.js';

const w = validateWorkflow({ name: 'demo', description: 'x', nodes: [
  { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
  { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 2 } },
  { id: 'body', kind: 'shell', label: 'Body', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'x' } },
  { id: 'after', kind: 'notify', label: 'After', position: { x: 0, y: 0 }, params: { text: 'x' } },
], edges: [{ from: 'start', port: 'out', to: 'loop' }, { from: 'loop', port: 'each', to: 'body' }, { from: 'loop', port: 'done', to: 'after' }] }).workflow!;

describe('the outline', () => {
  it('lists every node in walk order, body nodes indented, each a real button', () => {
    const html = renderToStaticMarkup(<Outline workflow={w} selected="body" onSelect={() => {}} />);
    const order = [...html.matchAll(/data-node="([a-z_]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(['start', 'loop', 'body', 'after']);
    expect(html).toContain('wf-outline__item--body');
    expect(html).toContain('aria-current="true"');
    expect((html.match(/<button/g) ?? []).length).toBe(4);
  });
});
