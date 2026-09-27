import { urlIn, stripReminderPhrasing } from '../palette-actions.js';
import type { Values } from './forms.js';

/**
 * "Just say it" — one box, turned into rows you approve.
 *
 * The structured tabs are correct and slow. Most of what anyone actually wants
 * to create is one line of text that already says everything: a URL, a chore, a
 * page worth watching. This reads a paragraph and proposes what it thinks each
 * line is.
 *
 * ## It parses here, not in the engine
 *
 * Sending this to a model would read better in a demo and be worse to live
 * with: it would cost quota for "milk", take two seconds to turn four words
 * into four words, be unavailable when the engine is not configured — which is
 * the state a fresh install is in (D-36) — and, being a model, would
 * occasionally invent a due date. The rules below are boring, instant, offline,
 * and wrong in ways you can see.
 *
 * ## Nothing here guesses a time
 *
 * The product's standing rule (palette-actions, D-55), and it is the reason
 * this is safe to ship. `today` and `tomorrow` are not guesses; `next Thursday`
 * is, and a reminder on the wrong Thursday is indistinguishable from one that
 * never fired. So a vague date is **read as no date and said so** — the row
 * appears with its due field empty and a note explaining that it did.
 *
 * ## Nothing is created without being seen
 *
 * `parsePrompt` returns proposals. The caller renders them, lets each be
 * retyped, re-kinded or dropped, and only then submits. A parser that acts
 * directly on its own guesses is a parser whose mistakes are permanent.
 */

export type ProposalKind = 'todo' | 'reminder' | 'link' | 'watch' | 'note';

export interface Proposal {
  /** Stable across edits, so React keeps the row you are typing in. */
  id: string;
  kind: ProposalKind;
  /** What will be shown on the row and used as the title. */
  title: string;
  /** Pre-filled fields for the entity form this becomes. */
  values: Values;
  /** Why it was read this way. Shown, so a wrong reading is visible. */
  because: string;
  /** Something it could not work out and is leaving to you. */
  warning?: string;
}

/**
 * Lines, bullets and sentences — in that order of confidence.
 *
 * A newline is an unambiguous separator and a bullet nearly so. Splitting on
 * full stops as well was tried and abandoned: "Renew the domain. It expires on
 * the 4th." is one task, and treating it as two produced a second row that read
 * "It expires on the 4th" with no subject.
 */
export function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean);
}

const PRIORITY_WORDS: { re: RegExp; value: string }[] = [
  { re: /\b(?:urgent|asap|critical|must)\b/i, value: 'must' },
  { re: /\b(?:should|soon)\b/i, value: 'should' },
  { re: /\b(?:could|someday|maybe|eventually)\b/i, value: 'could' },
];

/** A date this is willing to commit to, or null. Never an approximation. */
export function certainDate(text: string): { iso: string; said: string } | null {
  const today = new Date();
  today.setHours(9, 0, 0, 0);

  if (/\btoday\b/i.test(text)) return { iso: today.toISOString(), said: 'today' };

  if (/\btomorrow\b/i.test(text)) {
    const at = new Date(today);
    at.setDate(at.getDate() + 1);
    return { iso: at.toISOString(), said: 'tomorrow' };
  }

  // An explicit calendar date: 2026-09-04, 4/9, 4 Sept, September 4.
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const at = new Date(`${iso[1]}-${iso[2]}-${iso[3]}T09:00:00`);
    if (!Number.isNaN(at.getTime())) return { iso: at.toISOString(), said: iso[0] };
  }

  const named = text.match(
    /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i,
  );
  if (named) {
    const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
      .indexOf(named[2]!.toLowerCase());
    const at = new Date(today.getFullYear(), month, Number(named[1]), 9, 0, 0, 0);
    // A date already gone this year is next year's — the only inference here,
    // and it is the one everybody means.
    if (at.getTime() < Date.now()) at.setFullYear(at.getFullYear() + 1);
    return { iso: at.toISOString(), said: named[0] };
  }

  return null;
}

/** Wording that means a date and does not name one. */
const VAGUE = /\b(?:next|this|later|sometime|soon|end of|beginning of|in a (?:few|couple))\b/i;

/** Strips the words that were read as instructions rather than as the thing. */
function cleaned(text: string): string {
  return text
    .replace(/\b(?:urgent|asap|critical)\b/gi, '')
    .replace(/\b(?:by|on|due)?\s*\b(?:today|tomorrow)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '')
    .trim();
}

/** Wording that means "keep an eye on this", rather than "keep this". */
const WATCH_VERB = /\b(?:watch|monitor|track|keep an eye on|tell me when|notify me when|alert me when)\b/i;

function proposal(index: number, over: Omit<Proposal, 'id'>): Proposal {
  return { id: `p${index}`, ...over };
}

/**
 * Reads one line and says what it is.
 *
 * The order is the whole design. A URL under a watching verb is a watch; a URL
 * on its own is a link; reminder phrasing with a certain time is a reminder and
 * without one is a to-do, because a reminder with no time cannot fire. Anything
 * left that is long and has no verb-like shape is a note rather than a chore —
 * "the boiler is serviced every March" is not something to tick off.
 */
export function readLine(line: string, index: number): Proposal {
  const url = urlIn(line);
  const watching = WATCH_VERB.test(line);

  if (url && watching) {
    return proposal(index, {
      kind: 'watch',
      title: url,
      values: { url, mode: 'page' },
      because: 'a link, under a word that means watching',
      warning: 'Whole-page watches fire on adverts and datestamps. Open it to '
        + 'name the change you actually care about.',
    });
  }

  if (url) {
    const label = cleaned(line.replace(url, ''));
    return proposal(index, {
      kind: 'link',
      title: label || url,
      values: { url, ...(label ? { label } : {}) },
      because: 'a link',
    });
  }

  const asReminder = stripReminderPhrasing(line);
  const saidReminder = asReminder !== line && Boolean(asReminder);
  const date = certainDate(line);
  const vague = !date && VAGUE.test(line);
  const body = cleaned(saidReminder ? asReminder : line);

  if (saidReminder && date) {
    return proposal(index, {
      kind: 'reminder',
      title: body,
      values: { what: body, dueAt: date.iso.slice(0, 16) },
      because: `“remind me”, and ${date.said} is a date it can be sure of`,
    });
  }

  if (saidReminder) {
    return proposal(index, {
      kind: 'todo',
      title: body,
      values: { title: body, priority: 'should' },
      because: 'reminder wording with no time it could be sure of',
      warning: vague
        ? 'It will not guess which one you meant, so this is a to-do. '
          + 'Switch it to a reminder to pick the time.'
        : 'A reminder needs a time. Switch it to one to pick the time.',
    });
  }

  const priority = PRIORITY_WORDS.find((p) => p.re.test(line))?.value ?? 'should';
  const values: Values = { title: body, priority };
  if (date) values.dueAt = date.iso.slice(0, 10);

  /**
   * A statement about the world is a note, not a chore.
   *
   * The test is deliberately crude — no imperative shape, and long enough to be
   * a sentence. Getting this wrong costs one click on the kind selector, and
   * getting it right saves a to-do list slowly filling with facts.
   */
  const looksLikeAFact = body.length > 45 && /\b(?:is|are|was|were|has|have)\b/i.test(body);
  if (looksLikeAFact && !date) {
    return proposal(index, {
      kind: 'note',
      title: body,
      values: { text: body },
      because: 'reads as something to record rather than something to do',
    });
  }

  return proposal(index, {
    kind: 'todo',
    title: body,
    values,
    because: date ? `a to-do, due ${date.said}`
      : priority !== 'should' ? `a to-do, marked ${priority}`
        : 'a to-do',
    ...(vague ? {
      warning: 'It saw a date it could not be certain of and left the due date '
        + 'empty rather than pick the wrong one.',
    } : {}),
  });
}

export function parsePrompt(text: string): Proposal[] {
  return lines(text).map((line, i) => readLine(line, i));
}

/** The form each proposal opens into, and the field its title belongs in. */
export const TITLE_FIELD: Record<ProposalKind, string> = {
  todo: 'title', reminder: 'what', link: 'label', watch: 'url', note: 'text',
};

/**
 * Re-reads a proposal as a different kind, keeping what still applies.
 *
 * Changing the kind by hand is the main repair for a wrong guess, and it has to
 * carry the text across or the repair costs a retype — which is worse than the
 * mistake.
 */
export function recast(item: Proposal, kind: ProposalKind): Proposal {
  const text = item.title;
  const url = item.values.url ?? urlIn(text) ?? '';
  const carried: Record<ProposalKind, Values> = {
    todo: { title: text, priority: item.values.priority ?? 'should',
      ...(item.values.dueAt ? { dueAt: item.values.dueAt.slice(0, 10) } : {}) },
    reminder: { what: text, ...(item.values.dueAt ? { dueAt: item.values.dueAt.slice(0, 16) } : {}) },
    link: { url, ...(text && text !== url ? { label: text } : {}) },
    watch: { url: url || text, mode: 'page' },
    note: { text },
  };
  /**
   * The warning is dropped, not blanked.
   *
   * `exactOptionalPropertyTypes` is on in this tree, and it is right here for a
   * reason beyond the compiler: a proposal carrying `warning: undefined` and one
   * carrying no warning at all should not be two different objects, because the
   * renderer would have to know which it had.
   */
  const { warning: _was, ...rest } = item;
  void _was;
  return {
    ...rest,
    kind,
    values: carried[kind],
    because: 'you said so',
    ...(kind === 'reminder' && !item.values.dueAt
      ? { warning: 'A reminder needs a time before it can be made.' }
      : {}),
  };
}
