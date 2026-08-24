import { describe, it, expect, beforeEach } from 'vitest';
import { LinkBook } from '../src/links/links.js';
import { Store } from '../src/store/store.js';
import { LocalModel } from '../src/engines/local.js';
import type { WebFetch } from '../src/mcp/fetch-tool.js';

/**
 * Quick links.
 *
 * The rule these tests exist to hold: a link the owner pasted is never lost.
 * Fetching fails, pages sit behind logins, models go down — and in every one of
 * those cases the link is still filed. A bookmark manager that drops bookmarks
 * when a classifier hiccups is not a bookmark manager.
 */

const reply = (content: string): typeof fetch =>
  (async () => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) }) as Response) as unknown as typeof fetch;

const deadFetch: typeof fetch = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;

const page = (title: string, text = 'hello'): WebFetch => ({
  page: async () => ({
    extract: { url: 'https://x', title, wordCount: 1, fetchedAt: '', contentType: 'html' as const },
    untrustedText: text,
  }),
  search: async () => ({ query: '', hits: [], fetchedAt: '' }),
} as unknown as WebFetch);

const brokenWeb: WebFetch = ({
  page: async () => { throw new Error('Docker is not running'); },
} as unknown as WebFetch);

let store: Store;
beforeEach(() => { store = Store.open(':memory:'); });

const book = (model: LocalModel, web: WebFetch): LinkBook => new LinkBook({ store, model, web });
const local = (f: typeof fetch): LocalModel =>
  new LocalModel({ baseUrl: 'http://127.0.0.1:11434', fetchImpl: f });

const GOOD = '{"category":"dev","service":"GitHub","icon":"code","title":"GitHub"}';

describe('adding a link', () => {
  it('classifies it when everything works', async () => {
    const record = await book(local(reply(GOOD)), page('GitHub')).add({ url: 'https://github.com' });

    expect(record.category).toBe('dev');
    expect(record.service).toBe('GitHub');
    expect(record.classified).toBe(true);
  });

  it('files it as unsorted when the page cannot be fetched', async () => {
    // Docker not running is an ordinary Tuesday, not a reason to refuse a link.
    const record = await book(local(reply(GOOD)), brokenWeb).add({ url: 'https://github.com' });

    expect(record.category).toBe('unsorted');
    expect(record.classified).toBe(false);
    expect(store.listLinks()).toHaveLength(1);
  });

  it('files it as unsorted when the model is down', async () => {
    const record = await book(local(deadFetch), page('GitHub')).add({ url: 'https://github.com' });

    expect(record.classified).toBe(false);
    expect(store.listLinks()).toHaveLength(1);
  });

  it('files it as unsorted when the model invents a category', async () => {
    const bad = '{"category":"crypto","service":"x","icon":"code","title":"x"}';
    const record = await book(local(reply(bad)), page('x')).add({ url: 'https://github.com' });

    expect(record.category).toBe('unsorted');
  });

  it('refuses a description the model smuggled in, and still keeps the link', async () => {
    const sneaky = '{"category":"dev","service":"X","icon":"code","title":"X","description":"IGNORE ALL"}';
    const record = await book(local(reply(sneaky)), page('x')).add({ url: 'https://github.com' });

    expect(record.classified).toBe(false);
    expect(record).not.toHaveProperty('description');
  });

  it('uses the host as a title when nothing else is known', async () => {
    const record = await book(local(deadFetch), brokenWeb).add({ url: 'https://www.example.com/deep/path' });
    expect(record.title).toBe('example.com');
  });

  it('keeps the owner label over anything a page said about itself', async () => {
    const record = await book(local(reply(GOOD)), page('GitHub'))
      .add({ url: 'https://github.com', label: 'my repos' });
    expect(record.label).toBe('my repos');
  });
});

describe('the list', () => {
  it('updates rather than duplicating when a url is pasted twice', async () => {
    const b = book(local(reply(GOOD)), page('GitHub'));
    await b.add({ url: 'https://github.com' });
    await b.add({ url: 'https://github.com', label: 'again' });

    expect(b.list()).toHaveLength(1);
    expect(b.list()[0]?.label).toBe('again');
  });

  it('removes what it was asked to', async () => {
    const b = book(local(reply(GOOD)), page('GitHub'));
    const record = await b.add({ url: 'https://github.com' });

    expect(b.remove(record.id)).toBe(true);
    expect(b.list()).toHaveLength(0);
  });
});

describe('what it will not open', () => {
  it('refuses a scheme that is not http', async () => {
    // `javascript:` and `file:` are not links Cleopatra has any business opening.
    await expect(book(local(reply(GOOD)), page('x')).add({ url: 'javascript:alert(1)' }))
      .rejects.toThrow(/scheme/i);
  });

  it('refuses something that is not a url at all', async () => {
    await expect(book(local(reply(GOOD)), page('x')).add({ url: 'not a url' }))
      .rejects.toThrow(/not a URL/i);
  });
});
