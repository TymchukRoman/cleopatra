import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';
import { search } from '../src/store/search.js';

/**
 * "Everything the owner keeps" has to mean everything (D-55).
 *
 * The Search screen says "One query across everything the owner keeps" and the
 * palette offers "Search everything for …". It covered nine kinds of fourteen:
 * Library artifacts, Mornings, Projects, Repos and Endpoints were absent, so a
 * file she had written for you was findable only by knowing to open the
 * Library. Reach is one of the three nouns, and a search box that quietly means
 * "most things" is the version that teaches you not to trust it.
 */

const store = (): Store => Store.open(':memory:');

describe('search reaches the places things are kept', () => {
  it('finds a morning by what it said', () => {
    const s = store();
    s.putDigest({
      quiet: false, delivered: true, footer: 'Nothing else overnight.',
      items: [{ priority: 1, text: 'The boiler part shipped — tracking says Tuesday' }],
    });

    const hits = search(s, 'boiler');
    expect(hits.map((h) => h.kind)).toContain('digest');
    expect(hits.find((h) => h.kind === 'digest')?.href).toBe('#/digest');
  });

  it('finds a project by name', () => {
    const s = store();
    s.putProject({
      id: 'p1', name: 'Kitchen rewire', summary: 'sparky quotes and dates',
      state: 'active', createdAt: new Date().toISOString(),
    });

    const hits = search(s, 'rewire');
    expect(hits.map((h) => h.kind)).toContain('project');
    expect(hits.find((h) => h.kind === 'project')?.href).toBe('#/projects/p1');
  });

  it('finds a registered repo by name or path', () => {
    const s = store();
    s.putRepo({ id: 'r1', name: 'cleopatra', root: 'C:/Dev/cleopatra', addedAt: new Date().toISOString() });

    expect(search(s, 'cleopatra').map((h) => h.kind)).toContain('repo');
    expect(search(s, 'C:/Dev').map((h) => h.kind)).toContain('repo');
  });

  it('finds an endpoint the owner registered, by name — never by URL alone', () => {
    const s = store();
    s.putEndpoint({
      name: 'house-sensors', url: 'http://10.0.0.5/api/temp',
      method: 'GET', description: 'the hallway thermometer',
      createdAt: new Date().toISOString(),
    });

    expect(search(s, 'sensors').map((h) => h.kind)).toContain('endpoint');
    expect(search(s, 'thermometer').map((h) => h.kind)).toContain('endpoint');
  });

  it('finds a Library artifact, which lives on disk rather than in the database', () => {
    const s = store();
    const hits = search(s, 'weekly', {
      library: [{
        name: 'weekly-summary-2026-08-24.md', path: 'automations/weekly-summary-2026-08-24.md',
        source: 'workspace', bytes: 1200, kind: 'document', extension: '.md',
        modifiedAt: new Date().toISOString(),
      }],
    });

    expect(hits.map((h) => h.kind)).toContain('artifact');
    expect(hits.find((h) => h.kind === 'artifact')?.href).toBe('#/library');
  });

  it('still answers when the caller passes no Library at all', () => {
    // The gateway always passes one; a caller that does not must not crash.
    const s = store();
    expect(() => search(s, 'anything')).not.toThrow();
  });

  it('honours a kind filter for the new kinds as well as the old', () => {
    const s = store();
    s.putRepo({ id: 'r1', name: 'cleopatra', root: 'C:/Dev/cleopatra', addedAt: new Date().toISOString() });
    s.putProject({
      id: 'p1', name: 'cleopatra rewrite', summary: '', state: 'active',
      createdAt: new Date().toISOString(),
    });

    const only = search(s, 'cleopatra', { kinds: ['repo'] });
    expect(only.every((h) => h.kind === 'repo')).toBe(true);
    expect(only.length).toBeGreaterThan(0);
  });
});
