/**
 * Not now, what you never acted on, and a longer look back
 * (D-126, D-127, D-129).
 *
 * Watches snooze and reminders snooze. Nothing the **digest** raises could — so
 * "your passport expires in 60 days" arrives every morning for sixty mornings,
 * which is exactly how a person learns to skim the one message that mattered.
 * The digest's only existing control is "less of this" (D-72), which is a
 * permanent judgement about a subject; "not this week" is a different thing and
 * had no way to be said.
 *
 * And `digest_feedback` only records the button being pressed. The item somebody
 * silently never acted on is the commoner signal and the more informative one,
 * and nothing was looking at it.
 */

export interface Snooze {
  topic: string;
  /** Inclusive last day of silence. A snooze always ends. */
  until: string;
}

/**
 * Whether a topic may be raised today.
 *
 * **A snooze ends.** A suppression with no end date is a deletion the owner did
 * not know they were making, and the thing they snoozed in March is exactly the
 * thing they need in June. `until` is the last silent day, so the morning after
 * it the topic comes back on its own.
 */
export function awake(topic: string, snoozes: Snooze[], today: string): boolean {
  return !snoozes.some((s) => s.topic === topic && s.until > today);
}

export interface Morning {
  at: string;
  topics: string[];
}

export interface Answered {
  topic: string;
  at: string;
}

export interface Ignored {
  topic: string;
  raised: number;
  since: string;
}

/**
 * Fewer than this is not a pattern, it is Tuesday and Wednesday.
 */
const REPEATED = 3;

/**
 * Topics raised again and again with nothing done about them (D-127).
 *
 * The point is not to nag harder. It is that a line repeated five mornings and
 * never acted on is telling you something — either it does not matter, or it is
 * badly worded, or the owner cannot act on it from where they read it. All three
 * are worth surfacing and none of them were visible.
 */
export function ignored(mornings: Morning[], answered: Answered[]): Ignored[] {
  const settled = new Set(answered.map((a) => a.topic));
  const seen = new Map<string, { raised: number; since: string }>();

  for (const morning of mornings) {
    // Twice in one morning is once: the same subject raised by two sweeps is
    // not two pieces of evidence about the owner.
    for (const topic of new Set(morning.topics)) {
      if (!topic || settled.has(topic)) continue;
      const before = seen.get(topic);
      seen.set(topic, {
        raised: (before?.raised ?? 0) + 1,
        since: before?.since ?? morning.at,
      });
    }
  }

  return [...seen]
    .filter(([, count]) => count.raised >= REPEATED)
    .map(([topic, count]) => ({ topic, raised: count.raised, since: count.since }))
    .sort((a, b) => b.raised - a.raised);
}

export interface Looked {
  todosDone: { completedAt: string }[];
  kept: { createdAt: string }[];
  mornings: { at: string; quiet: boolean }[];
}

export interface Retrospective {
  todosFinished: number;
  passagesKept: number;
  mornings: number;
  /** How many had nothing worth saying. The honest half of the number. */
  quietMornings: number;
  said: string;
}

/**
 * What changed over a stretch longer than a day (D-129).
 *
 * On this day shows a slice and the digest shows today. "What actually changed
 * this year" is a report the store could always have produced and nothing ever
 * asked it for.
 *
 * The quiet mornings are reported alongside the rest deliberately: "eleven of
 * fourteen had nothing worth saying" is the difference between monitoring that
 * works and monitoring that is noise, and a retrospective that counted only the
 * loud ones would be flattering rather than useful.
 */
export function retrospective(looked: Looked, from: string, to: string): Retrospective {
  const inside = (at: string): boolean => at.slice(0, 10) >= from && at.slice(0, 10) <= to;

  const todosFinished = looked.todosDone.filter((t) => inside(t.completedAt)).length;
  const passagesKept = looked.kept.filter((k) => inside(k.createdAt)).length;
  const mornings = looked.mornings.filter((m) => inside(m.at));

  const parts: string[] = [];
  if (todosFinished > 0) parts.push(`${todosFinished} things finished`);
  if (passagesKept > 0) parts.push(`${passagesKept} passages kept`);
  if (mornings.length > 0) {
    const quiet = mornings.filter((m) => m.quiet).length;
    parts.push(`${mornings.length} mornings, ${quiet} of them quiet`);
  }

  return {
    todosFinished,
    passagesKept,
    mornings: mornings.length,
    quietMornings: mornings.filter((m) => m.quiet).length,
    said: parts.length === 0
      ? 'Nothing was finished or kept in that time.'
      : `${parts.join(', ')}.`,
  };
}
