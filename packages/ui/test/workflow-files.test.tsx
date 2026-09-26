import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FilesMade } from '../src/workflows/FilesMade.js';

/**
 * The files a workflow saved to the Library, on its page (owner report,
 * round 3): newest first, each opened the way the Library opens it.
 */
const file = (name: string, modifiedAt: string) => ({
  path: `workflows/top-songs/${name}`, name, kind: 'document' as const, extension: 'md', bytes: 2048, modifiedAt, source: 'workspace' as const, describes: '10 lines',
});

describe('the files a workflow made', () => {
  it('lists each by name, with its size and what it holds, and a way to open it', () => {
    const html = renderToStaticMarkup(<FilesMade files={[file('top-songs-2026-09-26-0800.md', '2026-09-26T08:00:00Z'), file('top-songs-2026-09-25-0800.md', '2026-09-25T08:00:00Z')]} onOpen={() => {}} />);
    expect(html.indexOf('top-songs-2026-09-26-0800.md')).toBeLessThan(html.indexOf('top-songs-2026-09-25-0800.md'));
    expect(html).toContain('aria-label="Open top-songs-2026-09-26-0800.md"');
    expect(html).toContain('2.0 KB');
    expect(html).toContain('10 lines');
    expect(html).toContain('#/library');
  });

  it('says none are there yet, rather than drawing an empty box', () => {
    expect(renderToStaticMarkup(<FilesMade files={[]} onOpen={() => {}} />)).toContain('Nothing saved yet');
  });
});
