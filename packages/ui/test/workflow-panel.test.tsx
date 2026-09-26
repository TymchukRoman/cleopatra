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

describe('round 2 fields', () => {
  it('an extract node offers the node to read and a JSON path or a pattern', () => {
    const node = { id: 'x', kind: 'extract', label: 'X', position: { x: 0, y: 0 }, params: { from: 'a', json: 'items[0].name', group: 0, onError: 'stop' } } as Node;
    const html = panel(node);
    expect(html).toContain('aria-label="Read from"');
    expect(html).toContain('value="items[0].name"');
    expect(html).toContain('A JSON path');
  });

  it('a JSON extract can go through a list, each item as a line (workflow author)', () => {
    const node = { id: 'x', kind: 'extract', label: 'X', position: { x: 0, y: 0 }, params: { from: 'a', json: 'feed.results', each: '{#}. {name}', group: 0, onError: 'stop' } } as Node;
    const html = panel(node);
    expect(html).toContain('aria-label="Each item as"');
    expect(html).toContain('value="{#}. {name}"');
  });

  it('a node that talks to the world can try again', () => {
    const html = panel(base.nodes[1]!);
    expect(html).toContain('aria-label="Try again"');
    expect(html).toContain('aria-label="Wait between tries (seconds)"');
  });

  it('a repeat bound can read a number input, and only number inputs are offered', () => {
    const withInputs = validateWorkflow({ name: 'demo', description: 'x', inputs: [{ kind: 'number', name: 'minutes', label: 'Minutes' }, { kind: 'text', name: 'word', label: 'Word' }], nodes: [
      { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
      { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { forSeconds: '{{ inputs.minutes }}' } },
      { id: 'b', kind: 'shell', label: 'B', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo hi' } },
    ], edges: [{ from: 'start', port: 'out', to: 'loop' }, { from: 'loop', port: 'each', to: 'b' }] }).workflow!;
    const html = renderToStaticMarkup(
      <NodePanel workflow={withInputs} node={withInputs.nodes[1]!} problems={[]} endpoints={[]} tools={[]}
        onChange={noop} onConnect={noop} onDisconnect={noop} onDelete={noop} />,
    );
    expect(html).toContain('<option value="input:minutes" selected="">');
    expect(html).not.toContain('value="input:word"');
  });

  it('an http node takes a path after the endpoint address and query values', () => {
    const http = { id: 'h', kind: 'http', label: 'H', position: { x: 0, y: 0 }, params: { ...defaultParams('http'), endpoint: 'lights', path: 'history/1', query: { page: '2' } } } as Node;
    const html = panel(http);
    expect(html).toContain('aria-label="Path after the address"');
    expect(html).toContain('page = 2');
  });
});

describe('run up to here (round 2)', () => {
  it('a node other than Start can be run up to', () => {
    const html = renderToStaticMarkup(
      <NodePanel workflow={base} node={base.nodes[1]!} problems={[]} endpoints={[]} tools={[]}
        onChange={noop} onConnect={noop} onDisconnect={noop} onDelete={noop} onRunUntil={noop} />,
    );
    expect(html).toContain('Run up to here');
    const start = renderToStaticMarkup(
      <NodePanel workflow={base} node={base.nodes[0]!} problems={[]} endpoints={[]} tools={[]}
        onChange={noop} onConnect={noop} onDisconnect={noop} onDelete={noop} onRunUntil={noop} />,
    );
    expect(start).not.toContain('Run up to here');
  });
});

describe('calling another workflow (round 2)', () => {
  it('offers the other workflows, never this one, and takes arguments as templates', () => {
    const node = { id: 'c', kind: 'workflow', label: 'C', position: { x: 0, y: 0 }, params: { workflow: 'greet', args: { who: '{{ nodes.a.output }}' }, onError: 'stop' } } as Node;
    const html = renderToStaticMarkup(
      <NodePanel workflow={base} node={node} problems={[]} endpoints={[]} tools={[]} workflows={['greet', 'demo', 'other']}
        onChange={noop} onConnect={noop} onDisconnect={noop} onDelete={noop} />,
    );
    expect(html).toContain('aria-label="Workflow to run"');
    expect(html).toContain('<option value="greet" selected="">');
    expect(html).not.toContain('<option value="demo">');
    expect(html).toContain('who = {{ nodes.a.output }}');
  });
});
