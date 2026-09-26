import { describe, it, expect } from 'vitest';
import { validateWorkflow } from '@cleo/shared';
import { extractValue } from '../src/workflows/extract.js';

/**
 * A list read into lines (workflow author, 2026-09-26).
 *
 * "Top 10 songs of the day" is a JSON array from a chart feed. An extract
 * read one value, so turning the list into "1. Song — Artist" took a script,
 * and a script takes Docker. `each` renders every item with a pattern;
 * nothing runs, and the lines are as trusted as the answer they came from.
 */
const chart = JSON.stringify({ feed: { results: [
  { name: 'Patient Zero', artistName: 'Taylor Swift', genres: [{ name: 'Pop' }] },
  { name: 'Cleveland!', artistName: 'Taylor Swift', genres: [] },
  { name: 'Golden', artistName: 'HUNTR/X' },
] } });

describe('each item of a list', () => {
  it('renders every item with its position and fields, one per line', () => {
    expect(extractValue(chart, 'Ask the chart', { json: 'feed.results', each: '{#}. {name} — {artistName}', group: 0 }))
      .toEqual({ ok: true, value: '1. Patient Zero — Taylor Swift\n2. Cleveland! — Taylor Swift\n3. Golden — HUNTR/X' });
  });

  it('reads a path inside an item, and a missing field is empty', () => {
    expect(extractValue(chart, 'x', { json: 'feed.results', each: '{name} [{genres[0].name}]', group: 0 }))
      .toEqual({ ok: true, value: 'Patient Zero [Pop]\nCleveland! []\nGolden []' });
  });

  it('{.} is the item itself, for a list of plain values', () => {
    expect(extractValue(JSON.stringify({ tags: ['a', 'b', 3] }), 'x', { json: 'tags', each: '- {.}', group: 0 }))
      .toEqual({ ok: true, value: '- a\n- b\n- 3' });
  });

  it('stops at fifty items', () => {
    const many = JSON.stringify(Array.from({ length: 80 }, (_, i) => ({ n: i })));
    const out = extractValue(many, 'x', { json: '[0]', group: 0 });
    expect(out.ok).toBe(true);
    const lines = extractValue(JSON.stringify({ items: JSON.parse(many) }), 'x', { json: 'items', each: '{n}', group: 0 });
    expect(lines.ok && lines.value.split('\n')).toHaveLength(50);
  });

  it('says so when the value is not a list', () => {
    const out = extractValue(chart, 'Ask the chart', { json: 'feed', each: '{name}', group: 0 });
    expect(out).toEqual({ ok: false, error: 'What is at "feed" in the output of "Ask the chart" is not a list, so there is nothing to go through.' });
  });
});

describe('each, as the editor and the save check it', () => {
  const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
  const shell = { id: 'read', kind: 'shell', label: 'Read', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo {}' } };
  const spec = (params: Record<string, unknown>) => ({
    name: 'demo', description: 'x',
    nodes: [start, shell, { id: 'lines', kind: 'extract', label: 'Lines', position: { x: 0, y: 0 }, params: { from: 'read', ...params } }],
    edges: [{ from: 'start', port: 'out', to: 'read' }, { from: 'read', port: 'out', to: 'lines' }],
  });

  it('is kept by the schema', () => {
    const v = validateWorkflow(spec({ json: 'items', each: '{#}. {name}' }));
    expect(v.ok).toBe(true);
    const node = v.workflow!.nodes[2]!;
    expect(node.kind === 'extract' && node.params.each).toBe('{#}. {name}');
  });

  it('goes with a JSON path, not a pattern, and names a field the way a path does', () => {
    expect(validateWorkflow(spec({ regex: 'x(.)', each: '{.}' })).problems.map((p) => p.message))
      .toContain('"Each item as" goes with a JSON path, not a pattern.');
    expect(validateWorkflow(spec({ json: 'items', each: '{na me}' })).problems.map((p) => p.message))
      .toContain('"{na me}" is not a field of an item. Write it like {name} or {album.title}.');
  });
});
