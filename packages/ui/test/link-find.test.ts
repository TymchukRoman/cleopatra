import { describe, it, expect } from 'vitest';
import { findLinks, tagQuery } from '../src/links/find.js';

/** The palette finds kept links (round 2): the owner asked for "quick access to everything they keep". */
const link = (id: string, title: string, extra: Partial<{ url: string; tags: string[]; opens: number; service: string; label: string | null }> = {}) => ({
  id, title, url: extra.url ?? `https://${id}.example/`, label: extra.label ?? null, service: extra.service ?? id,
  tags: extra.tags ?? [], opens: extra.opens ?? 0,
});

describe('finding a kept link', () => {
  const kept = [
    link('gh', 'GitHub', { tags: ['work'], opens: 9 }),
    link('grafana', 'Grafana dashboards', { tags: ['work', 'infra'], opens: 2 }),
    link('bank', 'My bank', { tags: ['money'] }),
  ];

  it('matches every word against title, label, service, address and tags, most used first', () => {
    expect(findLinks(kept, 'git').map((l) => l.id)).toEqual(['gh']);
    expect(findLinks(kept, 'work').map((l) => l.id)).toEqual(['gh', 'grafana']);
    expect(findLinks(kept, 'grafana dash').map((l) => l.id)).toEqual(['grafana']);
    expect(findLinks(kept, '')).toEqual([]);
    expect(findLinks(kept, 'https://new.example/')).toEqual([]);
  });

  it('#tag names a tag and every link that has it', () => {
    expect(tagQuery(kept, '#work')).toEqual({ tag: 'work', ids: ['gh', 'grafana'] });
    expect(tagQuery(kept, '#nothing')).toBeNull();
    expect(tagQuery(kept, 'work')).toBeNull();
  });
});
