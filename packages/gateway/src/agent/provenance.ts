/**
 * What shaped this answer (ledger #112).
 *
 * The receipt recorded which engine, which model, which effort and which
 * profile — everything about *how* she answered and nothing about what she
 * answered *from*. So a reply shaped by three playbooks looked exactly like
 * one the model invented, which is the single most useful thing to know about
 * an assistant's answer.
 *
 * ## Collected, never inferred
 *
 * Entries are added as context is assembled, by the code that does the
 * assembling. Working it out afterwards — asking which documents *look*
 * relevant — would be a guess, and a guess is precisely the thing this exists
 * to remove.
 *
 * ## An empty list is the answer, not a failure
 *
 * Most answers use nothing of the owner's, and saying so plainly is the point.
 * A provenance list that always has something in it carries no information.
 */

export type SourceKind = 'artifact' | 'skill' | 'link' | 'conversation';

export interface Source {
  kind: SourceKind;
  ref: string;
}

/**
 * More than this and it is a bibliography rather than an explanation.
 *
 * Also a ceiling on what one run can record: the list crosses to the UI, and
 * an unbounded one is a run that can fill a screen.
 */
const MAX_SOURCES = 40;

export class Provenance {
  private readonly sources: Source[] = [];
  private readonly seen = new Set<string>();

  /** Records that something was put into the context. Idempotent. */
  used(kind: SourceKind, ref: string): void {
    const trimmed = ref.trim();
    if (!trimmed) return;
    if (this.sources.length >= MAX_SOURCES) return;

    const key = `${kind}:${trimmed}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.sources.push({ kind, ref: trimmed.slice(0, 200) });
  }

  /** Context is assembled in more than one place, so lists have to combine. */
  merge(other: Provenance): void {
    for (const source of other.list()) this.used(source.kind, source.ref);
  }

  list(): Source[] {
    return [...this.sources];
  }

  any(): boolean {
    return this.sources.length > 0;
  }
}

/** How many get named before the sentence becomes a list. */
const NAMED = 4;

/**
 * The sources in a sentence.
 *
 * Names a handful and counts the rest: twelve filenames in a row is a
 * bibliography, and nobody reads it.
 */
export function describeSources(sources: Source[]): string {
  if (sources.length === 0) return 'Nothing of yours fed this answer.';

  const names = sources.slice(0, NAMED).map((s) => s.ref);
  const rest = sources.length - names.length;

  const listed = names.length === 1
    ? names[0]!
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

  return rest > 0 ? `From ${listed}, and ${rest} more.` : `From ${listed}.`;
}
