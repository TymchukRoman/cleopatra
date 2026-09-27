/**
 * Something worth listening to for ten minutes (D-101, ledger #260).
 *
 * `speak.ts` reads a note aloud and caps it at 1,200 characters. That is the
 * right shape for a reply and the wrong shape for a briefing — and the
 * difference is not the cap. **Prose written to be read is not prose that works
 * aloud.** A URL spoken character by character is unbearable. A markdown table
 * is pipes and dashes. A wall with no transitions cannot be followed by someone
 * who is walking and has nothing to look at.
 *
 * ## What makes it a briefing rather than a long read-aloud
 *
 * Three things, and they are all refusals:
 *
 * - **Addresses are named, not spelled.** "on example.com" carries everything a
 *   listener can use; forty characters of path and query carry nothing.
 * - **Parts are announced.** First, then, finally. On a walk that is the only
 *   structure available, because there is no screen to glance at.
 * - **It is budgeted, and it says what it left out.** A briefing that runs out
 *   of time mid-sentence is one you cannot trust to have told you everything,
 *   and you find that out by noticing it stopped oddly. Whole parts are dropped
 *   and named instead.
 */

/**
 * Words a minute, for estimating how long a briefing takes.
 *
 * 150 is the ordinary rate of clear read-aloud speech and roughly what an
 * audiobook runs at. It is an estimate and is used as one — the budget decides
 * which parts fit, never where a sentence is cut.
 */
const WORDS_PER_MINUTE = 150;

/** A markdown table: nothing but pipes and rules when spoken. */
const TABLE_ROW = /^\s*\|.*\|\s*$/gm;

/**
 * Markdown, rewritten to be heard rather than read.
 *
 * Uncapped, unlike `speakable()` in `speak.ts` — the cap there is what makes it
 * a note, and a briefing is the thing that is not one. The budget is applied
 * later and at part boundaries, where it can be honest about what it dropped.
 */
export function aloud(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Code omitted. ')
    .replace(TABLE_ROW, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    // A markdown link keeps its words and loses its target: the words are what
    // the writer chose for a reader, and the target is forty unsayable
    // characters.
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    // A bare URL becomes where it goes. "example.com" is everything a listener
    // can act on; the path is noise they cannot write down anyway.
    .replace(/https?:\/\/(?:www\.)?([^\s/]+)[^\s]*/g, '$1')
    .replace(/[*_~]/g, '')
    .replace(/^\s*[-•]\s*/gm, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** How long it takes to listen to, in minutes. */
export function listeningMinutes(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return words / WORDS_PER_MINUTE;
}

export interface Part {
  title: string;
  text: string;
}

export interface Script {
  /** Exactly what is spoken, in order. */
  said: string;
  /** How long that takes, at the documented rate. */
  minutes: number;
  /** Parts that did not fit. Named in the script itself, never only here. */
  leftOut: string[];
}

/** "about a minute", "about 7 minutes" — a number nobody needs to the second. */
function howLong(minutes: number): string {
  const whole = Math.max(1, Math.round(minutes));
  return whole === 1 ? 'about a minute' : `about ${whole} minutes`;
}

/**
 * How a part is introduced.
 *
 * Only when there is more than one: "First, the weather" followed by nothing
 * else is a briefing announcing a structure it does not have.
 */
function opener(index: number, total: number): string {
  if (total < 2) return '';
  if (index === 0) return 'First, ';
  if (index === total - 1) return 'Finally, ';
  return 'Then, ';
}

/** A title as it is spoken mid-sentence: "First, the weather." */
function spokenTitle(title: string, index: number, total: number): string {
  const lead = opener(index, total);
  const name = lead ? title.charAt(0).toLowerCase() + title.slice(1) : title;
  return `${lead}${name}.`;
}

/**
 * A set of parts, assembled into something that can be listened to.
 *
 * Parts are kept whole. Half a section is not a shorter section — it is a
 * section that ends in the middle of a thought, and the listener cannot tell
 * that from the recording having failed.
 */
export function script(parts: Part[], budgetMinutes: number): Script {
  const real = parts
    .map((p) => ({ title: p.title.trim(), text: aloud(p.text) }))
    .filter((p) => p.title && p.text);

  if (real.length === 0) {
    // Four seconds of silence is indistinguishable from a broken file.
    return { said: 'Nothing to brief you on.', minutes: 0, leftOut: [] };
  }

  const kept: typeof real = [];
  const leftOut: string[] = [];
  let spent = 0;

  for (const part of real) {
    const cost = listeningMinutes(part.text);
    /**
     * The first part goes in whatever it costs.
     *
     * Refusing to speak at all because one section runs long would make the
     * briefing useless on exactly the day there is most to say. It is said, and
     * the fact that it overran is said too.
     */
    if (kept.length === 0 || spent + cost <= budgetMinutes) {
      kept.push(part);
      spent += cost;
    } else {
      leftOut.push(part.title);
    }
  }

  const body = kept
    .map((p, i) => `${spokenTitle(p.title, i, kept.length)} ${p.text}`)
    .join(' ');

  const lines = [`Here is your briefing — ${howLong(spent)}.`, body];

  if (spent > budgetMinutes) {
    lines.push(
      `That ran longer than the ${howLong(budgetMinutes)} you asked for.`,
    );
  }

  if (leftOut.length > 0) {
    lines.push(
      `${leftOut.length} more I did not get to: ${leftOut.join(', ')}.`,
    );
  }

  const said = lines.join(' ');
  return { said, minutes: listeningMinutes(said), leftOut };
}
