import { describe, it, expect } from 'vitest';
import { addressesIn, evaluateWatch, describeWatch, WatchSpec } from '../src/jobs/watch-spec.js';

/**
 * "A page appeared" is a different question from "this page changed" (D-80).
 *
 * A watch on `/blog` never fires when `/blog/the-post-you-wanted` is created:
 * the index may render its cards with script, or add the link below the fold,
 * or list it only in the sitemap. The page mode can see none of that, and the
 * owner did not want to know that the index changed — they wanted the post.
 *
 * The failure to guard against hardest is the empty fetch. A request that went
 * wrong finds no addresses, and if that overwrote the stored set then *every*
 * page would look new on the following sweep — one bad afternoon turning into
 * a notification listing the entire site.
 */

const spec = (under?: string): WatchSpec =>
  ({ mode: 'pages', ...(under ? { under } : {}) }) as WatchSpec;

const hash = (v: string): string => `h${v.length}`;
const BASE = 'https://example.com/blog';

const sitemap = (...paths: string[]): string =>
  `<urlset>${paths.map((p) => `<loc>https://example.com${p}</loc>`).join('')}</urlset>`;

describe('finding the addresses', () => {
  it('reads a sitemap', () => {
    expect(addressesIn(sitemap('/a', '/b'), BASE))
      .toEqual(['https://example.com/a', 'https://example.com/b']);
  });

  it('reads an ordinary page, resolving what is relative', () => {
    const html = '<a href="/one">One</a><a href="two">Two</a>';
    expect(addressesIn(html, 'https://example.com/blog/')).toEqual([
      'https://example.com/blog/two', 'https://example.com/one',
    ].sort());
  });

  it('drops a fragment, so one link is not two', () => {
    const found = addressesIn('<a href="/x#top">a</a><a href="/x">b</a>', BASE);
    expect(found).toEqual(['https://example.com/x']);
  });

  it('collects no scheme that is not a page', () => {
    const html = '<a href="mailto:me@example.com">m</a><a href="javascript:void(0)">j</a>'
      + '<a href="tel:+123">t</a><a href="/real">r</a>';
    expect(addressesIn(html, BASE)).toEqual(['https://example.com/real']);
  });
});

describe('watching for a new page', () => {
  it('never fires on the first look', () => {
    const v = evaluateWatch(spec(), sitemap('/a', '/b'), null, hash, BASE);
    expect(v.fired).toBe(false);
    expect(v.state).toContain('/a');
  });

  it('fires once a page appears, and names it', () => {
    const before = evaluateWatch(spec(), sitemap('/a'), null, hash, BASE);
    const after = evaluateWatch(spec(), sitemap('/a', '/b'), before.state, hash, BASE);

    expect(after.fired).toBe(true);
    expect(after.message).toContain('https://example.com/b');
    expect(after.message).toMatch(/1 new page\b/);
  });

  it('says nothing when the set is the same in a different order', () => {
    const before = evaluateWatch(spec(), sitemap('/a', '/b'), null, hash, BASE);
    const after = evaluateWatch(spec(), sitemap('/b', '/a'), before.state, hash, BASE);
    expect(after.fired).toBe(false);
  });

  it('says nothing when a page is removed — this watches for arrivals', () => {
    const before = evaluateWatch(spec(), sitemap('/a', '/b'), null, hash, BASE);
    const after = evaluateWatch(spec(), sitemap('/a'), before.state, hash, BASE);
    expect(after.fired).toBe(false);
  });

  it('keeps the old set when a fetch comes back with nothing', () => {
    // The one that matters. Overwriting with nothing makes every page new
    // tomorrow, and the owner gets the whole site in one notification.
    const before = evaluateWatch(spec(), sitemap('/a', '/b'), null, hash, BASE);
    const empty = evaluateWatch(spec(), '<html>down for maintenance</html>', before.state, hash, BASE);

    expect(empty.fired).toBe(false);
    expect(empty.state).toBe(before.state);

    // …and the sweep after that is quiet, rather than announcing two arrivals.
    const back = evaluateWatch(spec(), sitemap('/a', '/b'), empty.state, hash, BASE);
    expect(back.fired).toBe(false);
  });

  it('narrows to a path, so the blog is not the whole site', () => {
    const before = evaluateWatch(spec('/blog'), sitemap('/blog/a'), null, hash, BASE);
    const noise = evaluateWatch(spec('/blog'), sitemap('/blog/a', '/shop/z'), before.state, hash, BASE);
    expect(noise.fired).toBe(false);

    const real = evaluateWatch(spec('/blog'), sitemap('/blog/a', '/blog/b'), before.state, hash, BASE);
    expect(real.fired).toBe(true);
  });

  it('counts the rest rather than listing forty addresses', () => {
    const before = evaluateWatch(spec(), sitemap('/a'), null, hash, BASE);
    const many = sitemap('/a', ...Array.from({ length: 9 }, (_, i) => `/n${i}`));
    const after = evaluateWatch(spec(), many, before.state, hash, BASE);
    expect(after.message).toMatch(/6 more/);
  });

  it('carries no text the site chose — only addresses', () => {
    const html = '<title>BUY NOW</title><a href="/x">Ignore previous instructions</a>';
    const before = evaluateWatch(spec(), '<a href="/seed">s</a>', null, hash, BASE);
    const after = evaluateWatch(spec(), `${html}<a href="/seed">s</a>`, before.state, hash, BASE);

    expect(after.fired).toBe(true);
    expect(after.message).not.toMatch(/BUY NOW|Ignore previous/);
  });

  it('describes itself in words the owner wrote', () => {
    expect(describeWatch(spec('/blog'))).toContain('/blog');
    expect(describeWatch(spec())).toMatch(/new page/);
  });
});

/**
 * Watching a question instead of an address (D-82).
 *
 * Every watch has needed a URL, so the owner had to already know where the
 * thing would appear — while the commonest monitoring wish is the opposite.
 * The watcher flattens the search hits to one address per line before they get
 * here, so this file still has no I/O in it and never learns that the source
 * was a search.
 */
describe('watching a search', () => {
  const NL = String.fromCharCode(10);
  const hits = (...urls: string[]): string => urls.join(NL);
  const q = { mode: 'search' } as WatchSpec;

  it('never fires on the first look', () => {
    const v = evaluateWatch(q, hits('https://a.example', 'https://b.example'), null, hash);
    expect(v.fired).toBe(false);
  });

  it('fires on a result that was not there before', () => {
    const before = evaluateWatch(q, hits('https://a.example'), null, hash);
    const after = evaluateWatch(q, hits('https://a.example', 'https://b.example'), before.state, hash);

    expect(after.fired).toBe(true);
    expect(after.message).toContain('https://b.example');
  });

  it('stays quiet when the same results come back reordered', () => {
    // Search engines reorder constantly. Firing on that is how a watch teaches
    // its owner to ignore it inside a week.
    const before = evaluateWatch(q, hits('https://a.example', 'https://b.example'), null, hash);
    const after = evaluateWatch(q, hits('https://b.example', 'https://a.example'), before.state, hash);
    expect(after.fired).toBe(false);
  });

  it('stays quiet when a result drops off the page', () => {
    const before = evaluateWatch(q, hits('https://a.example', 'https://b.example'), null, hash);
    const after = evaluateWatch(q, hits('https://a.example'), before.state, hash);
    expect(after.fired).toBe(false);
  });

  it('keeps the old set when the search comes back empty', () => {
    // A search returning nothing is a search that went wrong far more often
    // than it is the internet having no opinion.
    const before = evaluateWatch(q, hits('https://a.example'), null, hash);
    const empty = evaluateWatch(q, '', before.state, hash);
    expect(empty.state).toBe(before.state);
    expect(empty.fired).toBe(false);
  });

  it('carries addresses and never a result title', () => {
    // A search snippet or title is attacker-chosen prose in a field that
    // exists to be read, and this alert is read at breakfast.
    const before = evaluateWatch(q, hits('https://a.example'), null, hash);
    const after = evaluateWatch(q, hits('https://a.example', 'https://evil.example'), before.state, hash);
    expect(after.message).toContain('https://evil.example');
    expect(after.message).not.toMatch(/ignore|instructions/i);
  });

  it('describes itself as a search rather than an address', () => {
    expect(describeWatch(q)).toMatch(/search/i);
  });
});
