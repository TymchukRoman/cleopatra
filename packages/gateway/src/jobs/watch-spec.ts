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

  z.object({ mode: z.literal('feed') }),
]);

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

    entries.push({ id: id.slice(0, 400), title: title.slice(0, MAX_TITLE) });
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
      return { id: id.slice(0, 400), title: title.slice(0, MAX_TITLE) };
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
export function evaluateWatch(
  spec: WatchSpec,
  text: string,
  previous: string | null,
  fingerprint: (value: string) => string,
): WatchVerdict {
  if (spec.mode === 'page') {
    const state = fingerprint(text);
    return {
      fired: previous !== null && previous !== state,
      state,
      message: null,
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
    case 'number': {
      // People type the label as it appears on the page — "Price:" — and
      // "Price: goes below 40" reads as a typo rather than as a sentence.
      const label = (spec.label ?? 'the number').replace(/[:\s]+$/, '');
      return `${label} goes ${spec.op} ${spec.threshold}`;
    }
    default:
      return spec.op === 'appears'
        ? `\u201c${spec.phrase}\u201d appears`
        : `\u201c${spec.phrase}\u201d disappears`;
  }
}
