import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { sortLinks, LinkHubBar, GroupOpen, CategoryPicker } from '../src/links/Hub.js';

const link = (id: string, extra: Partial<{ title: string; opens: number; lastOpenedAt: string | null; addedAt: string }> = {}) => ({
  id, url: `https://${id}.example/`, label: null, title: extra.title ?? id, category: 'dev', service: id, icon: 'code', classified: true,
  addedAt: extra.addedAt ?? '2026-01-01T00:00:00.000Z', tags: [], opens: extra.opens ?? 0, lastOpenedAt: extra.lastOpenedAt ?? null,
});
const noop = () => {};

describe('the hub (round 2)', () => {
  it('sorts by use, by last opened, or by name; the default keeps the kept order', () => {
    const list = [link('b', { opens: 1, lastOpenedAt: '2026-09-01T00:00:00.000Z' }), link('a', { opens: 5 }), link('c', { lastOpenedAt: '2026-09-20T00:00:00.000Z' })];
    expect(sortLinks(list, 'kept').map((l) => l.id)).toEqual(['b', 'a', 'c']);
    expect(sortLinks(list, 'used').map((l) => l.id)).toEqual(['a', 'b', 'c']);
    expect(sortLinks(list, 'recent').map((l) => l.id)).toEqual(['c', 'b', 'a']);
    expect(sortLinks(list, 'name').map((l) => l.id)).toEqual(['a', 'b', 'c']);
  });

  it('the bar sorts, opens what is shown (at most thirty), and imports', () => {
    const html = renderToStaticMarkup(<LinkHubBar shown={[link('a'), link('b')]} sort="kept" onSort={noop} onChanged={noop} onProblem={noop} />);
    expect(html).toContain('aria-label="Sort links"');
    expect(html).toContain('Open all 2');
    expect(html).toContain('Import');
    const many = renderToStaticMarkup(<LinkHubBar shown={Array.from({ length: 31 }, (_, i) => link(`l${i}`))} sort="kept" onSort={noop} onChanged={noop} onProblem={noop} />);
    expect(many).not.toContain('Open all');
  });

  it('a group can be opened at once, and a category chosen from the fixed list', () => {
    expect(renderToStaticMarkup(<GroupOpen ids={['a', 'b', 'c']} onProblem={noop} />)).toContain('Open all 3');
    const picker = renderToStaticMarkup(<CategoryPicker id="a" category="unsorted" onChanged={noop} onProblem={noop} />);
    expect(picker).toContain('aria-label="File under"');
    expect(picker).toContain('<option value="docs">');
  });
});
