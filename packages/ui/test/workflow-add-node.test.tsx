import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AddNode } from '../src/workflows/AddNode.js';
import { KIND_INFO } from '../src/workflows/model.js';

/**
 * Adding a node is one small form (owner report, round 3): thirteen
 * buttons, one per kind, took the whole side of the page.
 */
describe('the add-a-node form', () => {
  const html = (after: string | null = null) => renderToStaticMarkup(<AddNode afterLabel={after} onAdd={() => {}} />);

  it('picks the kind from one list, grouped, with every kind but Start', () => {
    const out = html();
    expect(out).toContain('aria-label="Add a node"');
    expect(out).toContain('aria-label="Node type"');
    expect((out.match(/<option /g) ?? []).length).toBe(13);
    expect((out.match(/<optgroup /g) ?? []).length).toBe(3);
    expect(out).not.toContain('>Start<');
  });

  it('says what the chosen kind does, takes an optional name, and says where it goes', () => {
    expect(html()).toContain(KIND_INFO.shell.sentence);
    expect(html()).toContain('aria-label="Node name"');
    expect(html()).toContain('>Add<');
    expect(html('Fetch charts')).toContain('Add after Fetch charts');
  });
});
