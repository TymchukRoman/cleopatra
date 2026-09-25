import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkflowRows } from '../src/views/WorkflowsView.js';
import { DESTINATIONS } from '../src/nav.js';
import { GO_KEYS } from '../src/keys.js';
import { Icon } from '../src/design/icons.js';

const noop = () => {};
const summary = (over: Partial<Parameters<typeof WorkflowRows>[0]['workflows'][number]> = {}) => ({
  name: 'pc-temperature', description: 'Two minutes of samples.', version: 1, source: 'ui', trigger: 'when you run it', inputs: 0,
  grants: { pending: [], refused: [] }, lastRun: null, updatedAt: '2026-09-25T10:00:00.000Z', ...over,
});

describe('the Workflows destination', () => {
  it('is on the rail, after Tools, with a key and a glyph', () => {
    const ids = DESTINATIONS.map((d) => d.id);
    expect(ids.indexOf('workflows')).toBe(ids.indexOf('tools') + 1);
    expect(GO_KEYS['w']).toBe('workflows');
    expect(renderToStaticMarkup(Icon.flow({ size: 16 }))).toContain('<svg');
  });
});

describe('the rows', () => {
  it('show name, trigger, inputs, last run, and at most two inline actions', () => {
    const html = renderToStaticMarkup(
      <WorkflowRows workflows={[summary({ inputs: 2, lastRun: { id: 'r', status: 'done', startedAt: '2026-09-25T10:00:00.000Z', endedAt: null } })]}
        onRun={noop} onOpen={noop} onRuns={noop} onDuplicate={noop} onDelete={noop} />,
    );
    expect(html).toContain('pc-temperature');
    expect(html).toContain('when you run it');
    expect(html).toContain('2 inputs');
    expect(html).toContain('done');
    expect((html.match(/row-act/g) ?? []).length).toBeLessThanOrEqual(2);
    expect(html).toContain('More actions');
  });

  it('marks a workflow waiting for approval, and one refused', () => {
    const waiting = renderToStaticMarkup(<WorkflowRows workflows={[summary({ grants: { pending: ['keep'], refused: [] } })]} onRun={noop} onOpen={noop} onRuns={noop} onDuplicate={noop} onDelete={noop} />);
    expect(waiting).toContain('waiting for approval');
    const refused = renderToStaticMarkup(<WorkflowRows workflows={[summary({ grants: { pending: [], refused: ['keep'] } })]} onRun={noop} onOpen={noop} onRuns={noop} onDuplicate={noop} onDelete={noop} />);
    expect(refused).toContain('refused');
  });
});

describe('many workflows, and a broken one (round 2)', () => {
  const row = (name: string, description: string, problems: string[] = []) => ({
    name, description, version: 1, source: 'ui', trigger: 'when you run it', inputs: 0,
    grants: { pending: [], refused: [] }, lastRun: null, updatedAt: '2026-09-26T10:00:00.000Z', problems,
  });

  it('filters by name, description or trigger, ignoring case', async () => {
    const { filterWorkflows } = await import('../src/views/WorkflowsView.js');
    const list = [row('pc-temperature', 'Reads the CPU temperature'), row('imagegen', 'Draws a picture')];
    expect(filterWorkflows(list, 'CPU').map((w) => w.name)).toEqual(['pc-temperature']);
    expect(filterWorkflows(list, '').map((w) => w.name)).toEqual(['pc-temperature', 'imagegen']);
  });

  it('a workflow that no longer validates says so and cannot be run from the list', () => {
    const html = renderToStaticMarkup(<WorkflowRows workflows={[row('old', 'x', ['a: gone'])]} onRun={() => {}} onOpen={() => {}} onRuns={() => {}} onDuplicate={() => {}} onDelete={() => {}} />);
    expect(html).toContain('does not validate');
    expect(html).toMatch(/aria-label="Run old"[^>]*disabled/);
  });
});
