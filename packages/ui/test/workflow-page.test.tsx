import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InputsForm } from '../src/workflows/InputsForm.js';
import { RunsDrawer } from '../src/workflows/RunsDrawer.js';
import { formFor, missing } from '../src/create/forms.js';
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
  it('exists, in the Run group, and asks for a description first, or a name and what it does', () => {
    const form = formFor('workflow')!;
    expect(form.group).toBe('Run');
    expect(form.fields.map((f) => f.name)).toEqual(['prompt', 'name', 'description']);
  });

  it('needs nothing else once it is described, and a name and what it does when it is not (owner report, round 3)', () => {
    // Describing a workflow was a box of its own on the Workflows screen;
    // it is the first field of the one form now.
    const form = formFor('workflow')!;
    expect(missing(form, { prompt: 'Top 10 songs every morning', name: '', description: '' })).toEqual([]);
    expect(missing(form, { prompt: '', name: '', description: '' })).toEqual(['Called', 'What it does']);
    expect(missing(form, { prompt: ' ', name: 'x-y', description: 'z' })).toEqual([]);
  });
});

describe('round 2: retry, run up to, history', () => {
  const failed: RunView = {
    id: 'r2', name: 'demo', version: 1, trigger: 'ui', args: {}, status: 'failed',
    nodes: {
      a: { ok: true, skipped: false, output: 'x', number: null, exitCode: 0, file: null, untrusted: false, port: 'out', error: null, startedAt: '2026-09-25T10:00:00.000Z', endedAt: '2026-09-25T10:00:01.000Z' },
      b: { ok: false, skipped: false, output: '', number: null, exitCode: 1, file: null, untrusted: false, port: 'out', error: 'down', startedAt: '2026-09-25T10:00:01.000Z', endedAt: '2026-09-25T10:00:02.000Z', attempts: 3 },
    },
    error: '"b" failed: down', awaitingNode: null, awaitingApprovalId: null, pausedMs: 0, startedAt: '2026-09-25T10:00:00.000Z', endedAt: '2026-09-25T10:00:02.000Z',
    plan: { from: 'a', rerunOf: 'r1' },
  };

  it('a finished run offers "Retry from here" on its nodes, and says what it was asked to do', () => {
    const html = renderToStaticMarkup(<RunsDrawer runs={[failed]} selected={failed} onSelect={noop} onStop={noop} onOutput={async () => ''} onRetryFrom={noop} />);
    expect(html).toContain('Retry from here');
    expect(html).toContain('again from a');
    expect(html).toContain('3 tries');
  });

  it('the history lists every save with a way to look at it and to restore it', async () => {
    const { HistoryDrawer } = await import('../src/workflows/HistoryDrawer.js');
    const html = renderToStaticMarkup(<HistoryDrawer current={2} versions={[{ version: 2, source: 'chat', savedAt: '2026-09-26T10:00:00.000Z' }, { version: 1, source: 'ui', savedAt: '2026-09-25T10:00:00.000Z' }]} onLook={noop} onRestore={noop} />);
    expect(html).toContain('v2');
    expect(html).toContain('the current one');
    expect(html).toContain('Restore');
  });
});

describe('runs and history on the right (owner report, round 3)', () => {
  // The runs opened under the canvas, a wide strip that took height from the
  // graph; they sit in the right-hand panel now, like a node's settings.
  const run: RunView = {
    id: 'r9', name: 'demo', version: 1, trigger: 'ui', args: {}, status: 'done',
    nodes: {
      a: { ok: true, skipped: false, output: 'first', number: null, exitCode: 0, file: null, untrusted: false, port: 'out', error: null, startedAt: '2026-09-25T10:00:00.000Z', endedAt: '2026-09-25T10:00:01.000Z' },
      b: { ok: true, skipped: false, output: 'second', number: null, exitCode: 0, file: null, untrusted: false, port: 'out', error: null, startedAt: '2026-09-25T10:00:01.000Z', endedAt: '2026-09-25T10:00:03.500Z' },
    },
    error: null, awaitingNode: null, awaitingApprovalId: null, pausedMs: 0, startedAt: '2026-09-25T10:00:00.000Z', endedAt: '2026-09-25T10:00:03.500Z',
  };

  it('the runs are a right-hand panel that closes, listing each run with how long it took', () => {
    const html = renderToStaticMarkup(<RunsDrawer runs={[run]} selected={run} onSelect={noop} onStop={noop} onOutput={async () => ''} onClose={noop} />);
    expect(html).toMatch(/^<aside class="wf-panel wf-runs"/);
    expect(html).toContain('aria-label="Close runs"');
    expect(html).toContain('3.5s');
  });

  it('marks the result of the node selected on the canvas', () => {
    const html = renderToStaticMarkup(<RunsDrawer runs={[run]} selected={run} onSelect={noop} onStop={noop} onOutput={async () => ''} focus="b" />);
    expect(html).toMatch(/wf-result is-focused[^>]*data-node="b"/);
    expect(html).not.toMatch(/wf-result is-focused[^>]*data-node="a"/);
  });

  it('the history is a right-hand panel that closes too', async () => {
    const { HistoryDrawer } = await import('../src/workflows/HistoryDrawer.js');
    const html = renderToStaticMarkup(<HistoryDrawer current={1} versions={[{ version: 1, source: 'ui', savedAt: '2026-09-25T10:00:00.000Z' }]} onLook={noop} onRestore={noop} onClose={noop} />);
    expect(html).toMatch(/^<aside class="wf-panel wf-history"/);
    expect(html).toContain('aria-label="Close history"');
  });
});
