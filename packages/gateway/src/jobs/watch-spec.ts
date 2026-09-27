import { z } from 'zod';

/**
 * What a watch is actually watching (D-49, Concerns §2).
 *
 * The watcher had exactly one shape: hash the whole page, tell the owner it
 * changed. That fires on a rotating advert, a footer year, a "3 people are
 * viewing this" counter — and a watch that cries wolf is one that gets deleted.
 * Meanwhile the thing people actually want to monitor ("tell me when it drops
 * below £40", "tell me when it says In Stock") could not be expressed at all.
 *
 * ## The rule about what may be said out loud
 *
 * A watched page is written by somebody else and put in front of the owner on a
 * timer. Concerns §2 governs what may cross back: **typed fields only, never
 * free text.** The existing page watch obeys that by saying nothing at all about
 * the content. The richer modes obey it by construction rather than by silence:
 *
 *   **`appears` / `disappears`** report a boolean, and echo back *the owner's
 *   own phrase* — the one they typed into the form. No surrounding text, no
 *   sentence the page chose. The page cannot influence a single character of
 *   that notification; it can only decide whether it is sent.
 *
 *   **`above` / `below`** report a number, parsed to a `number` and formatted by
 *   us. A number is the narrowest typed field there is.
 *
 *   **`feed`** reports a count and bounded entry titles. Titles are the one
 *   piece of untrusted text the codebase already lets across — `PageExtract`
 *   has carried a 300-character `title` since Phase 1, and `links` shows them —
 *   so this is the established boundary rather than a new hole in it. What is
 *   *not* permitted here, and is the reason this file has no model in it, is
 *   anything summarising the entries: a model reading attacker text into a
 *   sentence the owner trusts is precisely the smuggling channel the schema
 *   exists to close.
 *
 * Nothing in this file calls a model. It is string handling and arithmetic,
 * which is what makes the guarantees above checkable rather than hoped for.
 */

/**
 * One mode per shape, so `mode` is a real discriminant.
 *
 * The first cut had `phrase` and `number` sharing `mode: 'value'` and differing
 * on `op`. Zod refuses that outright — a discriminated union needs a unique
 * discriminator — and switching to a plain `z.union` moved the problem to
 * TypeScript, which then declined to narrow the two `'value'` members apart and
 * made every field access on them an error. Four distinct modes cost one word of
 * duplication and make both the parse and the narrowing exact.
 */
export const WatchSpec = z.discriminatedUnion('mode', [
  /** The original: anything at all changed. */
  z.object({ mode: z.literal('page') }),

  z.object({
    mode: z.literal('phrase'),
    op: z.enum(['appears', 'disappears']),
    /** The owner's own words. This is what the notification quotes. */
    phrase: z.string().min(1).max(200),
  }),

  z.object({
    mode: z.literal('number'),
    op: z.enum(['above', 'below']),
    /**
     * The text next to the number, so the right number is found on a page with
     * many. Optional: a page with one number needs no label.
     */
    label: z.string().max(200).optional(),
    threshold: z.number(),
  }),

  /**
   * A price, which a bare number cannot express (ledger #142).
   *
   * `number` has a threshold and no idea what a price is, so "tell me if it
   * drops 20%" and "tell me when it comes back" were specs the owner had to
   * build by hand every time — and proportional moves could not be built at
   * all.
   *
   * `below`/`above` cross a line; `drops`/`rises` move by a proportion of what
   * was last seen, which is the shape most price watching actually wants.
   */
  z.object({
    mode: z.literal('price'),
    op: z.enum(['below', 'above', 'drops', 'rises']),
    label: z.string().max(200).optional(),
    threshold: z.number().optional(),
    /** For drops/rises. 20 means "by a fifth". */
    percent: z.number().min(0.1).max(100).optional(),
  }),

  /**
   * In stock, or gone (ledger #142).
   *
   * Recognised from the phrases shops actually use rather than from a number,
   * because a restock has no value to compare — it is a state.
   */
  z.object({
    mode: z.literal('stock'),
    op: z.enum(['in', 'out']),
  }),

  /**
   * What the page looks like, not what it says (ledger #140).
   *
   * Every other mode hashes text, so a layout break, a changed image or a
   * banner appearing is invisible — and those are exactly the changes a person
   * notices instantly and a text hash never does.
   *
   * The state is a digest of the rendered pixels. The image itself never
   * leaves the container: it is attacker-composed, and a number is all a
   * change detector needs.
   */
  z.object({ mode: z.literal('appearance') }),

  z.object({ mode: z.literal('feed') }),

  /**
   * A question, rather than an address (D-82, ledger #231).
   *
   * Every watch has needed a URL, which means the owner had to already know
   * where the thing would show up — and the commonest monitoring wish is the
   * opposite: *tell me when anything new appears anywhere about this.* The
   * search runs in the same sandboxed container `web_search` uses, and only a
   * title and an address cross back, which is the established line (Concerns
   * §2 — a result snippet is attacker-chosen prose in a field that exists to
   * be read).
   */
  z.object({ mode: z.literal('search') }),

  /**
   * A section of a site, rather than one page of it (D-80, ledger #218).
   *
   * A watch on `/blog` never fires when `/blog/the-post-you-wanted` is created,
   * because the index page's *text* may not have changed in any way the page
   * mode can see — a new card in a grid rendered by script, a link added below
   * the fold, a sitemap entry. The event the owner wants is not "this page
   * changed", it is "a page appeared", and those are different questions.
   *
   * The source can be a sitemap or an ordinary page; both are just places
   * addresses are listed. `under` narrows to a path prefix, which is what makes
   * "the blog, not the whole site" expressible.
   */
  z.object({
    mode: z.literal('pages'),
    /** Only addresses whose path starts with this. Empty means all of them. */
    under: z.string().max(200).optional(),
  }),

  /**
   * A folder on this machine (D-130).
   *
   * Every other mode is a URL. The inbox sweep (D-86) is a scheduled scan, not
   * a watch — so "tell me when something lands in this folder" was unavailable
   * on the one machine Cleo actually runs on, which is the machine the scanner
   * puts things on.
   *
   * **Names and counts only.** What crosses is how many files there are and
   * what they are called, never their contents: a file dropped into a watched
   * folder by anything other than the owner is untrusted, and a watch that read
   * it would be a channel straight past D-02. Reading one is `read_document`,
   * behind the tiers, as it already was.
   *
   * The folder is resolved against the workspace roots, so this cannot be
   * pointed at the rest of the disk.
   */
  z.object({
    mode: z.literal('folder'),
    /** Relative to the workspace. Never an absolute path. */
    folder: z.string().min(1).max(300),
    /** Only files matching this suffix, e.g. `.pdf`. Empty means all of them. */
    ending: z.string().max(20).optional(),
  }),
]);

/**
 * Steps to take before a watch reads (ledger #144).
 *
 * A page behind a cookie banner or a collapsed section could not be watched at
 * all. Two verbs only, and deliberately no way to type into a field — that is
 * the shape a password takes, and D-24 says the browser is never
 * authenticated.
 */
export const WatchSteps = z.array(z.union([
  z.object({ click: z.string().min(1).max(300) }),
  z.object({ waitMs: z.number().int().min(0).max(10_000) }),
])).max(5);

export type WatchSteps = z.infer<typeof WatchSteps>;

export type WatchSpec = z.infer<typeof WatchSpec>;

export const DEFAULT_SPEC: WatchSpec = { mode: 'page' };

/**
 * A stored spec column back into a spec.
 *
 * Anything unreadable degrades to a plain page watch rather than throwing. A
 * tracker written by an older build has no spec at all, and a watch that stops
 * working because its config could not be parsed is a watch that goes silent —
 * the one failure mode monitoring must not have.
 */
export function parseWatchSpec(raw: string | null): WatchSpec {
  if (!raw) return DEFAULT_SPEC;
  try {
    const parsed = WatchSpec.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_SPEC;
  } catch {
    return DEFAULT_SPEC;
  }
}

/**
 * The first number attached to a label, or the first number at all.
 *
 * Deliberately forgiving about how prices are written and deliberately strict
 * about what counts as attached. `£1,299.00`, `1 299,00 €` and `USD 42` are all
 * the same number; a match forty words away from the label is not the label's
 * number and returns null instead of a confident wrong answer.
 */
export function extractNumber(text: string, label?: string): number | null {
  /**
   * Currency symbols, thousands separators and a decimal comma.
   *
   * The separator problem is real: `1,299` is one thousand two hundred and
   * ninety-nine, `1,29` is one and a bit. The rule used is the unambiguous one
   * — a comma with exactly two digits after it and nothing else following is a
   * decimal comma; otherwise commas are thousands separators and dropped.
   */
  const NUMBER = /-?\d[\d\s.,]*\d|-?\d/g;

  const haystack = label
    ? nearLabel(text, label)
    : text;
  if (haystack === null) return null;

  for (const match of haystack.matchAll(NUMBER)) {
    const value = toNumber(match[0]);
    if (value !== null) return value;
  }
  return null;
}

/** The window of text just after the label, where its number lives. */
function nearLabel(text: string, label: string): string | null {
  const at = text.toLowerCase().indexOf(label.toLowerCase());
  if (at === -1) return null;
  /**
   * Eighty characters, which is about a line.
   *
   * Long enough for "Price (incl. VAT): £1,299.00" and short enough that the
   * next paragraph's number is not mistaken for this one. Getting the wrong
   * number is worse than getting none: a threshold silently compares against
   * something unrelated and either never fires or fires constantly.
   */
  return text.slice(at + label.length, at + label.length + 80);
}

function toNumber(raw: string): number | null {
  const trimmed = raw.replace(/\s/g, '');

  // A comma with exactly two digits after it, at the end, is a decimal comma.
  const decimalComma = /^-?\d{1,3}(?:\.\d{3})*,\d{2}$|^-?\d+,\d{2}$/.test(trimmed);
  const normalised = decimalComma
    ? trimmed.replace(/\./g, '').replace(',', '.')
    : trimmed.replace(/,/g, '');

  const value = Number(normalised);
  return Number.isFinite(value) ? value : null;
}

export interface FeedEntry {
  id: string;
  /** Bounded, like every title that crosses this boundary. */
  title: string;
  /**
   * Where the entry points, for the inbox (ledger #120).
   *
   * Feed-chosen rather than owner-pasted, so the surface shows its host beside
   * it — the same treatment a shortlist's link gets (D-72). Bounded like every
   * other field that crosses.
   */
  url?: string | null;
}

const MAX_TITLE = 200;
const MAX_ENTRIES = 50;

/** Unescapes the five XML entities. Feeds are full of `&amp;`. */
function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    // Last, or it would double-unescape the ones above.
    .replace(/&amp;/g, '&');
}

function stripCdata(text: string): string {
  return text.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
}

function tagText(block: string, ...tags: string[]): string | null {
  for (const tag of tags) {
    const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
    if (match?.[1] !== undefined) return unescapeXml(stripCdata(match[1])).trim();
  }
  return null;
}

/**
 * Entries out of RSS, Atom or JSON Feed.
 *
 * Hand-rolled against regex rather than an XML parser, for the reason
 * `google-calendar.ts` gives about `googleapis`: Concerns §14 asks every
 * dependency to be pinned and audited, and this needs two fields out of each
 * entry. It is also the safer shape — a real XML parser on attacker-authored
 * input is a much larger attack surface than a regex that cannot do anything but
 * fail to match.
 *
 * Returns an empty list for anything that is not a feed, which the caller treats
 * as "nothing new" rather than as an error.
 */
export function parseFeed(body: string): FeedEntry[] {
  const trimmed = body.trim();
  if (trimmed.startsWith('{')) return parseJsonFeed(trimmed);

  const entries: FeedEntry[] = [];
  // RSS calls them <item>, Atom calls them <entry>.
  for (const match of trimmed.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)) {
    const block = match[2] ?? '';
    const title = tagText(block, 'title') ?? '(untitled)';
    /**
     * A stable identity, in order of how much it can be trusted to be stable.
     *
     * The title is the last resort and a poor one — a corrected typo in a
     * headline reads as a new entry. It is still better than the alternative,
     * which is treating every poll of an id-less feed as entirely new.
     */
    const id = tagText(block, 'guid', 'id', 'link') ?? title;

    const link = tagText(block, 'link') ?? null;
    entries.push({
      id: id.slice(0, 400),
      title: title.slice(0, MAX_TITLE),
      url: link && /^https?:/i.test(link) ? link.slice(0, 500) : null,
    });
    if (entries.length >= MAX_ENTRIES) break;
  }
  return entries;
}

function parseJsonFeed(body: string): FeedEntry[] {
  try {
    const parsed = JSON.parse(body) as { items?: { id?: unknown; title?: unknown; url?: unknown }[] };
    if (!Array.isArray(parsed.items)) return [];

    return parsed.items.slice(0, MAX_ENTRIES).map((item) => {
      const title = typeof item.title === 'string' ? item.title : '(untitled)';
      const id = typeof item.id === 'string' ? item.id
        : typeof item.url === 'string' ? item.url
        : title;
      const url = typeof item.url === 'string' && /^https?:/i.test(item.url)
        ? item.url.slice(0, 500) : null;
      return { id: id.slice(0, 400), title: title.slice(0, MAX_TITLE), url };
    });
  } catch {
    return [];
  }
}

/**
 * What a watch decided this time round.
 *
 * `state` is what gets persisted for the next comparison; `fired` is whether to
 * tell the owner. They are separate because a watch very often updates its state
 * without firing — that is the normal case, and conflating them is how a watch
 * ends up notifying on every poll.
 */
export interface WatchVerdict {
  fired: boolean;
  /** Opaque to the caller; compared for equality on the next sweep. */
  state: string;
  /** Built here from typed fields only. Never a slice of the page. */
  message: string | null;
}

/**
 * Evaluates one watch against one fetch.
 *
 * `previous` is null on the very first sighting, and a first sighting never
 * fires — the same rule the page watch and the digest already follow, for the
 * same reason: otherwise every watch the owner creates notifies once,
 * immediately, about nothing.
 *
 * The numeric and phrase modes are the interesting exception. "Tell me when it
 * drops below £40" against a page that *already* says £35 should fire on the
 * first look, because the condition the owner described is true right now and
 * silence would be a wrong answer. So those fire on a first sighting when the
 * condition holds, and thereafter only on the crossing.
 */
/**
 * Named rather than written inline.
 *
 * A `'\n'` literal in this file has been silently turned into a real newline by
 * a shell round-trip more than once; a constant cannot be mangled that way and
 * the tests cannot pass for the wrong reason because of it.
 */
const NEWLINE = String.fromCharCode(10);

/** Splits on either line ending, for the same reason. */
const LINE_BREAK = new RegExp(String.fromCharCode(13) + '?' + String.fromCharCode(10));

/**
 * The size of a page, as two numbers (ledger #141).
 *
 * Blank lines and inconsistent indentation are dropped first: most pages
 * re-render with different whitespace, and counting that as a change is what
 * gets a watch deleted.
 */
function pageShape(text: string): { lines: number; chars: number } {
  const kept = text
    .split(LINE_BREAK)
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter((line) => line.length > 0);
  // Joined on a newline so the character count reflects the text as read,
  // not the array's punctuation.
  return { lines: kept.length, chars: kept.join(NEWLINE).length };
}

/**
 * How much moved, from the stored counts.
 *
 * Only numbers cross into this string — the counts were computed by us, and
 * the words are ours. That is what makes it safe in a notification.
 */
function describeShapeChange(
  previous: string | null,
  now: { lines: number; chars: number },
): string | null {
  const parts = (previous ?? '').split(':');
  if (parts.length < 3) return null;

  const wasLines = Number(parts[1]);
  const wasChars = Number(parts[2]);
  if (!Number.isFinite(wasLines) || !Number.isFinite(wasChars)) return null;

  const lineDelta = now.lines - wasLines;
  if (lineDelta > 0) return `${lineDelta} line${lineDelta === 1 ? '' : 's'} added.`;
  if (lineDelta < 0) {
    const gone = -lineDelta;
    return `${gone} line${gone === 1 ? '' : 's'} removed.`;
  }

  // Same number of lines, different text inside them — a price, a date, a
  // count. The commonest interesting change there is.
  const charDelta = now.chars - wasChars;
  if (charDelta !== 0) {
    return `The same ${now.lines} lines, ${Math.abs(charDelta)} character`
      + `${Math.abs(charDelta) === 1 ? '' : 's'} ${charDelta > 0 ? 'longer' : 'shorter'}.`;
  }
  return 'Something changed within the page.';
}

/**
 * Every address a document lists, absolute and de-duplicated.
 *
 * Handles both shapes with one regex because both are the same thing: a sitemap
 * puts them in `<loc>`, a page puts them in `href`, and neither is being parsed
 * as a document — this is a scan for addresses, not an HTML parser, and it does
 * not need to be one.
 */
export function addressesIn(text: string, base: string): string[] {
  const found = new Set<string>();
  const patterns = [/<loc>\s*([^<\s]+)\s*<\/loc>/gi, /href\s*=\s*["']([^"'#\s]+)["']/gi];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const raw = match[1];
      if (!raw) continue;
      try {
        const url = new URL(raw, base);
        // http(s) only. `mailto:`, `javascript:` and `tel:` are not pages, and
        // one of those is a scheme nothing here should ever be collecting.
        if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
        url.hash = '';
        found.add(url.toString());
      } catch { /* not an address; the scan is allowed to find rubbish */ }
    }
  }
  return [...found].sort();
}

export function evaluateWatch(
  spec: WatchSpec,
  text: string,
  previous: string | null,
  fingerprint: (value: string) => string,
  /**
   * The address the text came from, for resolving relative links.
   *
   * Only the `pages` mode needs it, and it is optional so the four call sites
   * that predate that mode keep working unchanged. Absent, a relative address
   * is simply skipped rather than guessed at — a wrong absolute URL in a
   * "new pages" alert is worse than a missing one.
   */
  base?: string,
): WatchVerdict {
  if (spec.mode === 'page') {
    /**
     * The fingerprint, and two counts beside it (ledger #141).
     *
     * A hash answers "did it change" and nothing else, so the alert said
     * "something is different" and the owner went and looked anyway. Storing
     * the line and character counts next to it means the *next* check can say
     * how much moved — a delta between two numbers we computed, which carries
     * nothing the page chose (Concerns §2).
     *
     * A state written before this existed has no colons and simply yields no
     * delta, which is the old behaviour rather than a break.
     */
    const shape = pageShape(text);
    const state = `${fingerprint(text)}:${shape.lines}:${shape.chars}`;
    const fired = previous !== null && previous !== state;

    return {
      fired,
      state,
      message: fired ? describeShapeChange(previous, shape) : null,
    };
  }

  if (spec.mode === 'search') {
    /**
     * The hits, as a set of addresses.
     *
     * `text` here is not a page — the watcher hands over the search extract
     * already serialised as one address per line, because this mode never sees
     * a document. Same set-diff as `pages` and `feed`, because it is the same
     * question asked of a different source.
     */
    const found = text.split(NEWLINE).map((line) => line.trim()).filter(Boolean);
    if (found.length === 0) {
      // A search that returned nothing is a search that went wrong far more
      // often than it is the internet having no opinion — and overwriting the
      // set with nothing makes every result new tomorrow.
      return { fired: false, state: previous ?? '', message: null };
    }

    const state = found.join(NEWLINE);
    if (previous === null) return { fired: false, state, message: null };

    const seen = new Set(previous.split(NEWLINE).filter(Boolean));
    const fresh = found.filter((url) => !seen.has(url));
    if (fresh.length === 0) return { fired: false, state, message: null };

    return {
      fired: true,
      state,
      message: `${fresh.length} new result${fresh.length === 1 ? '' : 's'}: `
        + fresh.slice(0, 3).join(', ')
        + (fresh.length > 3 ? `, and ${fresh.length - 3} more.` : '.'),
    };
  }

  if (spec.mode === 'pages') {
    /**
     * The same "set of ids, fire on the new ones" the feed mode uses, over
     * addresses instead of entries — because it is the same question.
     *
     * Nothing but the URLs crosses this boundary. A page title would be text
     * the watched site chose, and this mode exists precisely for sites whose
     * index page is not trustworthy to render; the address is a typed field and
     * `links` has displayed one since Phase 1 (Concerns §2).
     */
    const all = base ? addressesIn(text, base) : addressesIn(text, 'https://unresolvable.invalid');
    const under = spec.under?.trim();
    // With no base, anything that had to be resolved landed on the sentinel
    // host and is dropped: a made-up address in an alert is worse than none.
    const usable = all.filter((u) => !u.startsWith('https://unresolvable.invalid'));
    const kept = under
      ? usable.filter((url) => {
        try { return new URL(url).pathname.startsWith(under); } catch { return false; }
      })
      : usable;

    if (kept.length === 0) {
      // A fetch that found no addresses is a fetch that went wrong, not a site
      // that emptied — and overwriting the set with nothing would make every
      // page look new on the next sweep.
      return { fired: false, state: previous ?? '', message: null };
    }

    const state = kept.join(NEWLINE);
    if (previous === null) return { fired: false, state, message: null };

    const seen = new Set(previous.split(NEWLINE).filter(Boolean));
    const fresh = kept.filter((url) => !seen.has(url));
    if (fresh.length === 0) return { fired: false, state, message: null };

    return {
      fired: true,
      state,
      message: `${fresh.length} new page${fresh.length === 1 ? '' : 's'}: `
        + fresh.slice(0, 3).join(', ')
        + (fresh.length > 3 ? `, and ${fresh.length - 3} more.` : '.'),
    };
  }

  if (spec.mode === 'feed') {
    const entries = parseFeed(text);
    if (entries.length === 0) {
      // Not a feed, or an empty one. Neither is news, and neither should
      // overwrite what was last seen with nothing.
      return { fired: false, state: previous ?? '', message: null };
    }

    const seen = new Set((previous ?? '').split('\n').filter(Boolean));
    const state = entries.map((e) => e.id).join('\n');
    if (previous === null) return { fired: false, state, message: null };

    const fresh = entries.filter((e) => !seen.has(e.id));
    if (fresh.length === 0) return { fired: false, state, message: null };

    /**
     * Titles only, bounded, and at most five of them.
     *
     * `PageExtract` has carried a 300-character title across this boundary
     * since Phase 1 and `links` displays them, so this is the established line
     * rather than a new one. What is deliberately absent is any sentence *about*
     * the entries — no model reads this text, so nothing can be talked into
     * writing the owner a summary that serves the feed's author.
     */
    const shown = fresh.slice(0, 5).map((e) => `• ${e.title}`).join('\n');
    const more = fresh.length > 5 ? `\n…and ${fresh.length - 5} more` : '';

    return {
      fired: true,
      state,
      message: `${fresh.length} new ${fresh.length === 1 ? 'entry' : 'entries'}:\n${shown}${more}`,
    };
  }

  // ---- value modes ---------------------------------------------------------

  if (spec.mode === 'number') {
    const value = extractNumber(text, spec.label);
    if (value === null) {
      // The label moved, or the page is down and served something else. Not
      // news, and crucially not a reason to forget the last real reading.
      return { fired: false, state: previous ?? '', message: null };
    }

    const meets = spec.op === 'below' ? value < spec.threshold : value > spec.threshold;
    const met = previous === null ? false : metPreviously(previous, spec);
    const label = spec.label ? `${spec.label}: ` : '';

    return {
      fired: meets && !met,
      state: String(value),
      // Two numbers, both formatted by us. Nothing here came from the page as text.
      message: `${label}${value} \u2014 ${spec.op === 'below' ? 'below' : 'above'} ${spec.threshold}.`,
    };
  }

  /**
   * A price, which knows what it is looking at (ledger #142).
   *
   * `below`/`above` cross a line and behave like the numeric mode. `drops`/
   * `rises` compare against what was last seen, which is why they can never
   * fire on a first sighting — there is nothing to have moved from.
   */
  if (spec.mode === 'price') {
    const value = extractNumber(text, spec.label);
    if (value === null) {
      return { fired: false, state: 'no-number', message: null };
    }

    const label = spec.label ? `${spec.label}: ` : '';
    const was = previous === null ? null : Number(previous);
    const had = was !== null && Number.isFinite(was) ? was : null;

    if (spec.op === 'below' || spec.op === 'above') {
      const threshold = spec.threshold ?? 0;
      const meets = spec.op === 'below' ? value < threshold : value > threshold;
      const met = had === null ? false : (spec.op === 'below' ? had < threshold : had > threshold);
      return {
        fired: meets && !met,
        state: String(value),
        message: `${label}${value} — ${spec.op} ${threshold}.`,
      };
    }

    // Proportional. Nothing to compare against on a first look, which is not a
    // change and must not fire.
    if (had === null || had === 0) {
      return { fired: false, state: String(value), message: null };
    }
    const moved = ((value - had) / had) * 100;
    const by = spec.percent ?? 0;
    const enough = spec.op === 'drops' ? moved <= -by : moved >= by;
    return {
      fired: enough,
      state: String(value),
      // Both numbers are ours: one we stored, one we parsed. Neither is page text.
      message: `${label}${had} → ${value} (${moved > 0 ? '+' : ''}${moved.toFixed(1)}%).`,
    };
  }

  /**
   * In stock, or gone (ledger #142).
   *
   * A restock has no value to compare, so it is read from the phrases shops
   * actually use. The *absence* of an out-of-stock phrase is the signal, which
   * is why both lists are checked rather than one.
   */
  if (spec.mode === 'stock') {
    const lower = text.toLowerCase();
    const outOfStock = /\b(out of stock|sold out|currently unavailable|no longer available|back ?order)\b/.test(lower);
    const inStock = /\b(in stock|add to (?:cart|basket|bag)|buy now|available)\b/.test(lower);

    // Undecidable pages are common — a shop that says neither. Reporting a
    // state of "unknown" keeps the watch honest instead of guessing "in".
    const state = outOfStock ? 'out' : inStock ? 'in' : 'unknown';
    if (state === 'unknown') return { fired: false, state, message: null };

    const wanted = spec.op === state;
    const wasWanted = previous === null ? false : previous === spec.op;
    return {
      fired: wanted && !wasWanted,
      state,
      message: spec.op === 'in' ? 'It is back in stock.' : 'It has gone out of stock.',
    };
  }

  /**
   * An appearance watch is not decided from text (ledger #140).
   *
   * The watcher compares two screenshot digests and calls `appearanceVerdict`;
   * reaching here at all means it was evaluated down the text path, and the
   * honest answer is that this function cannot decide it.
   */
  if (spec.mode === 'appearance') {
    return { fired: false, state: previous ?? '', message: null };
  }

  /**
   * A folder watch is not decided from fetched text either (D-130).
   *
   * It is evaluated on the host against the workspace, before any of this — so
   * reaching here means it was routed down the page path, and the honest answer
   * is the same one `appearance` gives.
   */
  if (spec.mode === 'folder') {
    return { fired: false, state: previous ?? '', message: null };
  }

  const present = text.toLowerCase().includes(spec.phrase.toLowerCase());
  const wanted = spec.op === 'appears' ? present : !present;

  /**
   * Fires when the condition becomes true, and on a first sighting where it is
   * already true. Not on every poll while it stays true \u2014 "In Stock" every
   * fifteen minutes forever is the noise this mode exists to replace.
   */
  const wasWanted = previous === null
    ? false
    : (spec.op === 'appears') === (previous === 'present');

  return {
    fired: wanted && !wasWanted,
    state: present ? 'present' : 'absent',
    // The owner's own phrase. The page chose whether this is sent, never what it says.
    message: spec.op === 'appears'
      ? `\u201c${spec.phrase}\u201d now appears on the page.`
      : `\u201c${spec.phrase}\u201d is no longer on the page.`,
  };
}

function metPreviously(previous: string, spec: { op: 'above' | 'below'; threshold: number }): boolean {
  const was = Number(previous);
  if (!Number.isFinite(was)) return false;
  return spec.op === 'below' ? was < spec.threshold : was > spec.threshold;
}

/** One line describing a watch, for a list the owner reads. */
export function describeWatch(spec: WatchSpec): string {
  switch (spec.mode) {
    case 'page': return 'anything changes';
    case 'feed': return 'a new entry appears';
    case 'price': {
      const label = (spec.label ?? 'the price').replace(/[:\s]+$/, '');
      if (spec.op === 'below' || spec.op === 'above') {
        return `${label} goes ${spec.op} ${spec.threshold ?? 0}`;
      }
      return `${label} ${spec.op} by ${spec.percent ?? 0}%`;
    }
    case 'stock':
      return spec.op === 'in' ? 'it comes back in stock' : 'it goes out of stock';
    case 'appearance':
      return 'the page looks different';
    case 'number': {
      // People type the label as it appears on the page — "Price:" — and
      // "Price: goes below 40" reads as a typo rather than as a sentence.
      const label = (spec.label ?? 'the number').replace(/[:\s]+$/, '');
      return `${label} goes ${spec.op} ${spec.threshold}`;
    }
    case 'search':
      return 'anything new appears for this search';
    case 'pages':
      return spec.under
        ? `a new page appears under ${spec.under}`
        : 'a new page appears';
    case 'folder':
      return spec.ending
        ? `a ${spec.ending} file lands in ${spec.folder}`
        : `anything lands in ${spec.folder}`;
    default:
      return spec.op === 'appears'
        ? `\u201c${spec.phrase}\u201d appears`
        : `\u201c${spec.phrase}\u201d disappears`;
  }
}


/**
 * Two rendered-pixel digests, compared (ledger #140).
 *
 * Kept apart from `evaluateWatch` because it is not decided from text: the
 * watcher takes the screenshot and hands the digest here. A first sighting is
 * never a change, as everywhere else.
 *
 * The message says the size when it moved and nothing at all about content —
 * a digest carries no content, which is the whole reason it is the thing
 * stored.
 */
export function appearanceVerdict(
  shot: { hash: string; width: number; height: number } | null,
  previous: string | null,
): WatchVerdict {
  // No screenshot is not a change: the browser being unavailable must not
  // fire every watch on the machine.
  if (!shot) return { fired: false, state: previous ?? '', message: null };

  const state = `${shot.hash}:${shot.width}x${shot.height}`;
  if (previous === null || previous === state) {
    return { fired: previous !== null && previous !== state, state, message: null };
  }

  const wasSize = previous.split(':')[1] ?? '';
  const nowSize = `${shot.width}x${shot.height}`;

  return {
    fired: true,
    state,
    message: wasSize && wasSize !== nowSize
      ? `The page looks different, and it is now ${nowSize} rather than ${wasSize}.`
      : 'The page looks different.',
  };
}
