/**
 * What ⌘K can do, besides go somewhere (D-49).
 *
 * The palette filtered the same twelve destinations that are already listed down
 * the left-hand side. It was a keyboard shortcut for looking at a menu.
 *
 * A workspace needs the other thing: **capture without navigating**. You have a
 * link, a thought, a page worth watching, and the cost of keeping it should be
 * one keystroke and one line of typing — not "find the right screen, find the
 * right field, come back to what you were doing".
 *
 * So the query is read for what it *is* rather than matched against a list. A
 * URL offers to be kept or watched; anything else offers to be asked or turned
 * into a reminder; destinations still match by name and come last, because
 * navigating is the thing you can already do.
 *
 * ## Nothing here guesses a time
 *
 * "Remind me next Thursday" is a question with a wrong answer, and a reminder set
 * for the wrong Thursday is indistinguishable from one that failed. The reminder
 * action carries the text to the form and leaves the time to be picked — one
 * click slower, and never wrong.
 */

export type PaletteActionKind = 'link' | 'watch' | 'ask' | 'remind' | 'search';

export interface PaletteAction {
  kind: PaletteActionKind;
  label: string;
  /** The part of the query the action operates on. */
  payload: string;
}

/** The first http(s) URL in the text, if there is one. */
export function urlIn(text: string): string | null {
  for (const word of text.trim().split(/\s+/)) {
    try {
      const url = new URL(word);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString();
    } catch { /* not this one */ }
  }
  return null;
}

/** Trims a phrase for display without cutting mid-word. */
function short(text: string, max = 44): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const boundary = cut.lastIndexOf(' ');
  return `${(boundary > max / 2 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
}

/**
 * Strips the phrasing people use when they mean "remind me".
 *
 * "remind me to call the plumber" should become "call the plumber", not a
 * reminder whose text starts with the word remind.
 */
export function stripReminderPhrasing(text: string): string {
  /**
   * The lookahead is load-bearing.
   *
   * Without it, `remember` matches the front of "remembering the milk" and
   * leaves "ing the milk" — the phrasing has to be a whole word before it counts
   * as phrasing.
   */
  return text
    .replace(
      /^\s*(?:remind me(?: to| about)?|remember(?: to)?|don'?t let me forget(?: to)?)(?=\s|$)\s*/i,
      '',
    )
    .trim();
}

export function paletteActions(query: string): PaletteAction[] {
  const text = query.trim();
  if (!text) return [];

  const out: PaletteAction[] = [];
  const url = urlIn(text);

  if (url) {
    // A pasted link is overwhelmingly something to keep, so that goes first.
    out.push({ kind: 'link', label: `Keep ${short(url, 52)}`, payload: url });
    out.push({ kind: 'watch', label: `Watch ${short(url, 52)} for changes`, payload: url });
    return out;
  }

  const asReminder = stripReminderPhrasing(text);
  // Only when the phrasing actually said so. Offering "remind me" for every
  // sentence typed would put a second, wrong-looking option under every query.
  if (asReminder !== text && asReminder) {
    out.push({ kind: 'remind', label: `Remind me: ${short(asReminder)}`, payload: asReminder });
  }

  out.push({ kind: 'ask', label: `Ask her: ${short(text)}`, payload: text });

  /**
   * Finding beats asking, for a short phrase (D-49).
   *
   * A few words is overwhelmingly a thing you are trying to *find* rather than a
   * question you are trying to ask — "vercel billing", "the boiler man", a tool
   * name half-remembered. It sits directly under "ask her" rather than above it,
   * because asking is what the box has always done and moving that would be a
   * change of meaning rather than an addition.
   *
   * Only for short queries: nobody searches their own workspace with a sentence,
   * and offering it under one would put a wrong-looking option under every
   * question typed.
   */
  if (text.length <= 40) {
    out.push({ kind: 'search', label: `Search everything for “${short(text)}”`, payload: text });
  }

  if (asReminder === text) {
    out.push({ kind: 'remind', label: `Remind me about this`, payload: text });
  }
  return out;
}

/**
 * Text handed from the palette to the screen that will use it.
 *
 * `sessionStorage` rather than a query string: this is a draft the owner typed,
 * it has no business in a URL that gets copied or logged, and it should not
 * survive the browser being closed.
 */
const HANDOFF = 'cleo.handoff';

export interface Handoff {
  to: 'chat' | 'remind' | 'watch';
  text: string;
}

export function putHandoff(handoff: Handoff): void {
  try {
    sessionStorage.setItem(HANDOFF, JSON.stringify(handoff));
  } catch { /* private window, or storage refused. The navigation still works. */ }
}

/** Reads and clears — a handoff is consumed once, not replayed on every mount. */
export function takeHandoff(to: Handoff['to']): string | null {
  try {
    const raw = sessionStorage.getItem(HANDOFF);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Handoff;
    if (parsed.to !== to) return null;

    sessionStorage.removeItem(HANDOFF);
    return parsed.text;
  } catch {
    return null;
  }
}
