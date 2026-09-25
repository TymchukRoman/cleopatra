import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { validateWorkflow, NODE_KINDS, type Node } from '@cleo/shared';
import { NodePanel } from '../src/workflows/NodePanel.js';
import { defaultParams } from '../src/workflows/model.js';

const base = validateWorkflow({ name: 'demo', description: 'x', nodes: [
  { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
  { id: 'a', kind: 'shell', label: 'A', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo hi' } },
], edges: [{ from: 'start', port: 'out', to: 'a' }] }).workflow!;
const noop = () => {};
const panel = (node: Node, problems: { field: string | null; message: string }[] = []) => renderToStaticMarkup(
  <NodePanel workflow={base} node={node} problems={problems} endpoints={['lights']} tools={['csv_fix']}
    onChange={noop} onConnect={noop} onDisconnect={noop} onDelete={noop} />,
);

describe('the node panel', () => {
  it('renders a field for every kind without crashing, from the defaults', () => {
    for (const kind of NODE_KINDS) {
      const node = { id: 'n', kind, label: 'N', position: { x: 0, y: 0 }, params: defaultParams(kind) } as Node;
      const html = panel(node);
      expect(html, kind).toContain('clp-field');
      expect(html, kind).toContain('Then');   // the connections field, on every node
    }
  });

  it('puts a problem on its field, and the label field is always there', () => {
    const html = panel(base.nodes[1]!, [{ field: 'params.script', message: 'No.' }]);
    expect(html).toContain('clp-field__error');
    expect(html).toContain('No.');
    expect(html).toContain('aria-label="Label"');
  });

  it('offers the endpoints and tools that exist, never a free URL', () => {
    const http = { id: 'h', kind: 'http', label: 'H', position: { x: 0, y: 0 }, params: defaultParams('http') } as Node;
    expect(panel(http)).toContain('<option value="lights">');
    expect(panel(http)).not.toContain('type="url"');
  });

  it('never renders a template or script as markup', () => {
    const node = { id: 'a', kind: 'shell', label: 'A', position: { x: 0, y: 0 }, params: { language: 'cmd', script: '<img src=x onerror=alert(1)>', timeoutSeconds: 60, onError: 'stop' } } as Node;
    expect(panel(node)).not.toContain('<img src=x');
    expect(panel(node)).toContain('&lt;img src=x');
  });
});

describe('review minors', () => {
  it('shows the node id, which is what a template names', () => {
    expect(panel(base.nodes[1]!)).toContain('{{ nodes.a.output }}');
  });

  it('never offers the Start node as a target, whatever its id', () => {
    const renamed = validateWorkflow({ name: 'demo', description: 'x', nodes: [
      { id: 'begin', kind: 'start', label: 'Begin', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
      { id: 'a', kind: 'shell', label: 'A', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo hi' } },
      { id: 'b', kind: 'shell', label: 'B', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo hi' } },
    ], edges: [{ from: 'begin', port: 'out', to: 'a' }, { from: 'a', port: 'out', to: 'b' }] }).workflow!;
    const html = renderToStaticMarkup(
      <NodePanel workflow={renamed} node={renamed.nodes[1]!} problems={[]} endpoints={[]} tools={[]}
        onChange={noop} onConnect={noop} onDisconnect={noop} onDelete={noop} />,
    );
    expect(html).not.toContain('<option value="begin">');
  });
});
