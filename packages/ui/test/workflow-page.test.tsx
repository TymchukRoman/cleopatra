import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InputsForm } from '../src/workflows/InputsForm.js';
import { RunsDrawer } from '../src/workflows/RunsDrawer.js';
import { formFor } from '../src/create/forms.js';
import type { RunView } from '../src/api.js';

const noop = () => {};

describe('the run form', () => {
  it('renders every input kind with its label, marks optional ones, and pins problems to fields', () => {
    const html = renderToStaticMarkup(
      <InputsForm
        inputs={[
          { kind: 'text', name: 'prompt', label: 'Prompt' },
          { kind: 'number', name: 'n', label: 'Count', optional: true },
          { kind: 'select', name: 's', label: 'Size', options: ['512', '1024'] },
          { kind: 'file', name: 'f', label: 'A file' },
        ]}
        values={{ prompt: 'a cat' }} files={{}} problems={{ s: 'Size is needed.' }} onChange={noop} onFile={noop}
      />,
    );
    expect(html).toContain('Prompt');
    expect(html).toContain('optional');
    expect(html).toContain('<option value="512">');
    expect(html).toContain('type="file"');
    expect(html).toContain('Size is needed.');
    expect(html).toContain('value="a cat"');
  });
});

describe('the runs drawer', () => {
  const run: RunView = {
    id: 'r1', name: 'demo', version: 1, trigger: 'ui', args: {}, status: 'awaiting-approval',
    nodes: {
      start: { ok: true, skipped: false, output: '', number: null, exitCode: null, file: null, untrusted: false, port: 'out', error: null, startedAt: '2026-09-25T10:00:00.000Z', endedAt: '2026-09-25T10:00:00.100Z' },
      fetch: { ok: true, skipped: false, output: '<untrusted>', number: null, exitCode: null, file: null, untrusted: true, port: 'out', error: null, startedAt: '2026-09-25T10:00:00.100Z', endedAt: '2026-09-25T10:00:01.100Z' },
    },
    error: null, awaitingNode: 'keep', awaitingApprovalId: 'ap1', pausedMs: 0, startedAt: '2026-09-25T10:00:00.000Z', endedAt: null,
  };
  it('shows each node result, marks untrusted output, escapes it, and links a parked run to Approvals', () => {
    const html = renderToStaticMarkup(<RunsDrawer runs={[run]} selected={run} onSelect={noop} onStop={noop} onOutput={async () => ''} />);
    expect(html).toContain('fetch');
    expect(html).toContain('untrusted');
    expect(html).toContain('&lt;untrusted&gt;');
    expect(html).toContain('#/approvals');
    expect(html).toContain('awaiting-approval');
  });
});

describe('the creation entry', () => {
  it('exists, in the Run group, and only asks for a name and a description', () => {
    const form = formFor('workflow')!;
    expect(form.group).toBe('Run');
    expect(form.fields.map((f) => f.name)).toEqual(['name', 'description']);
  });
});
