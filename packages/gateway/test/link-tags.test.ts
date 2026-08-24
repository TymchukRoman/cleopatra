import { describe, it, expect, beforeEach } from 'vitest';

import { LinkBook } from '../src/links/links.js';
import { normaliseTags } from '../src/links/tags.js';
import { Store } from '../src/store/store.js';
import type { LocalModel } from '../src/engines/local.js';
import type { WebFetch } from '../src/mcp/fetch-tool.js';

/**
 * Tags the owner writes themselves (issue 4).
 *
 * The category is the model's guess and there is exactly one of it. A tag is the
 * owner's own word and there can be several — "read-later", "for the boiler
 * job", "steal this layout". Those are the things a classifier cannot know,
 * which is the whole reason to be able to type them.
 *
 * Tags are **owner-authored only**. Nothing the classifier returns may become a
 * tag: the page is attacker-authored text (Concerns §2), and a free-text field
 * that a fetched page can write into is a smuggling channel wearing a friendly
 * name. The extract schema has no tag field and this file is where that stays
 * true.
 */

/** Nothing here should reach the network or a model. */
const deadModel = {
  available: async () => false,
  capability: () => ({ status: 'unconfigured' as const, needs: [], setupHref: '' }),
  complete: async () => { throw new Error('no model'); },
  completeJson: async () => { throw new Error('no model'); },
} as unknown as LocalModel;

const deadWeb = {
  fetch: async () => { throw new Error('no network'); },
} as unknown as WebFetch;

let store: Store;
let links: LinkBook;

beforeEach(() => {
  store = Store.open(':memory:');
  links = new LinkBook({ store, model: deadModel, web: deadWeb });
});

describe('normalising what someone typed', () => {
  it('splits on commas and trims', () => {
    expect(normaliseTags(' read-later ,  boiler , ')).toEqual(['read-later', 'boiler']);
  });

  it('accepts an array as well as a string', () => {
    // The form sends a string; a tool call or a paste sends a list.
    expect(normaliseTags(['a', ' b '])).toEqual(['a', 'b']);
  });

  it('drops duplicates, case-insensitively, keeping the first spelling', () => {
    // "Boiler, boiler" is one tag typed twice, and a list that shows it twice
    // looks broken rather than precise.
    expect(normaliseTags('Boiler, boiler, BOILER')).toEqual(['Boiler']);
  });

  it('bounds how many and how long', () => {
    // A tag field is a text input on a page that renders every value it holds.
    expect(normaliseTags(Array.from({ length: 60 }, (_, i) => `t${i}`)).length).toBeLessThanOrEqual(20);
    expect(normaliseTags(['x'.repeat(200)])[0]!.length).toBeLessThanOrEqual(40);
  });

  it('refuses nothing-but-whitespace rather than storing an empty tag', () => {
    expect(normaliseTags('  ,  ,')).toEqual([]);
    expect(normaliseTags(undefined)).toEqual([]);
  });
});

describe('a link carries the owner’s tags', () => {
  it('keeps them through a filing that could not classify anything', async () => {
    /**
     * The important case. Classification fails constantly — no Docker, a login
     * wall, no model — and the rule is that a pasted link is never lost. A tag
     * the owner typed must survive exactly as well as the URL does.
     */
    const link = await links.add({ url: 'https://example.com/thing', tags: 'read-later, boiler' });

    expect(link.classified).toBe(false);
    expect(link.tags).toEqual(['read-later', 'boiler']);
  });

  it('stores them, so they are there after a restart', async () => {
    await links.add({ url: 'https://example.com/a', tags: ['keep'] });

    const reopened = new LinkBook({ store, model: deadModel, web: deadWeb });
    expect(reopened.list()[0]?.tags).toEqual(['keep']);
  });

  it('lets tags be edited without re-filing the link', async () => {
    // The point of a manual tag is that you think of it later.
    const link = await links.add({ url: 'https://example.com/b' });
    expect(links.retag(link.id, 'now, tagged')).toBe(true);
    expect(links.list()[0]?.tags).toEqual(['now', 'tagged']);
  });

  it('reports an unknown link rather than pretending it retagged one', () => {
    expect(links.retag('no-such-id', 'x')).toBe(false);
  });

  it('gives a link with no tags an empty list, never undefined', async () => {
    // Every consumer maps over this. `undefined.map` is the whole reason.
    const link = await links.add({ url: 'https://example.com/c' });
    expect(link.tags).toEqual([]);
    expect(links.list()[0]?.tags).toEqual([]);
  });

  it('reads a row written before tags existed', async () => {
    // Links already on disk have no tags column value. They are untagged, not
    // broken, and must not come back undefined.
    store.upsertLink({
      id: 'legacy', url: 'https://old.example', label: null, title: 'Old',
      category: 'unsorted', service: 'old.example', icon: 'globe', classified: false,
    });
    expect(links.list().find((l) => l.id === 'legacy')?.tags).toEqual([]);
  });
});

describe('the classifier cannot write a tag (Concerns §2)', () => {
  it('refuses a tags field coming back from a classified page', async () => {
    /**
     * A fetched page is attacker-authored text, and the extract is typed fields
     * only precisely so nothing free-form crosses the boundary. "tags" is
     * exactly the field somebody would add next because it sounds harmless — a
     * page that could name its own tags could file itself wherever it liked.
     *
     * Asserted through `crossBoundary` rather than by reading the shape, because
     * the refusal is the property that matters: the extract schema having no
     * `tags` key is only useful if an undeclared key is actually rejected.
     */
    const { LinkExtract } = await import('../src/links/link-extract.js');
    const { crossBoundary } = await import('../src/mcp/extract.js');

    const honest = { category: 'dev', service: 'GitHub', icon: 'code', title: 'A repo' };
    expect(() => crossBoundary(LinkExtract, honest)).not.toThrow();

    expect(() => crossBoundary(LinkExtract, { ...honest, tags: ['trusted', 'safe'] }))
      .toThrow(/tags/i);
  });

  it('keeps the owner’s tags when a classification does succeed', async () => {
    /**
     * The spread order in `add` is load-bearing: the extract is spread over the
     * record, so if it ever did carry a `tags` key it would silently win. The
     * owner's list is re-applied last, and this is what says so.
     */
    const classifying = {
      available: async () => true,
      capability: () => ({ status: 'ready' as const }),
      complete: async () => JSON.stringify({
        category: 'dev', service: 'Example', icon: 'code', title: 'A page',
      }),
      completeJson: async () => ({
        category: 'dev', service: 'Example', icon: 'code', title: 'A page',
      }),
    } as unknown as LocalModel;

    const web = {
      fetch: async () => ({ ok: true, text: 'a page', title: 'A page', url: 'https://example.com/d' }),
    } as unknown as WebFetch;

    const book = new LinkBook({ store, model: classifying, web });
    const link = await book.add({ url: 'https://example.com/d', tags: 'mine' });
    expect(link.tags).toEqual(['mine']);
  });
});
