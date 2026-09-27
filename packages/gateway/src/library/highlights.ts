import { randomUUID } from 'node:crypto';
import type { Store, HighlightRow } from '../store/store.js';

/**
 * Keeping the passage, and being shown it again (ledger #116, #117).
 *
 * She could keep a whole document and nothing smaller, so the two sentences
 * that were the *reason* for keeping it had nowhere to go. The Library filled
 * with things whose point was inside them and invisible from the list.
 *
 * The second half is the one that changes anything. Everything kept was written
 * once and read never: nothing brought a note back at the moment it would be
 * useful, which is the difference between an archive and a memory.
 *
 * ## Leitner boxes, not a scoring model
 *
 * A passage starts in box 0 and comes back a day later. Kept again, it moves up
 * and the wait grows; past the last interval it stops on its own. Retiring is
 * "stop showing me", not "forget it" — the text stays.
 *
 * The alternative was a difficulty-scored scheduler like SM-2, which needs the
 * owner to grade a recall they were not attempting. This is a review, not a
 * flashcard deck, and the only signal available is "still worth having".
 */

/**
 * Days between showings, one per box.
 *
 * Six steps ending at two months. Something kept through all of them is known,
 * and continuing to show it for ever is what makes a review queue the thing
 * people abandon in week three.
 */
export const INTERVALS = [1, 3, 7, 21, 60, 180] as const;

export interface Highlight {
  id: string;
  /** What it came out of, so the passage can be traced back. */
  sourceKind: string;
  sourceRef: string;
  text: string;
  /** The owner's own words about why it mattered. The part that decays. */
  note: string;
  box: number;
  retired: boolean;
  createdAt: Date;
  lastShownAt: Date | null;
}

export class EmptyHighlight extends Error {}

function fromRow(r: HighlightRow): Highlight {
  return {
    id: r.id,
    sourceKind: r.sourceKind,
    sourceRef: r.sourceRef,
    text: r.text,
    note: r.note,
    box: r.box,
    retired: r.retired,
    createdAt: new Date(r.createdAt),
    lastShownAt: r.lastShownAt ? new Date(r.lastShownAt) : null,
  };
}

export class HighlightBook {
  private readonly now: () => number;

  constructor(private readonly store: Store, now?: () => number) {
    this.now = now ?? Date.now;
  }

  add(input: {
    sourceKind: string; sourceRef: string; text: string; note?: string;
  }): Highlight {
    const text = input.text.trim().slice(0, 4000);
    if (!text) throw new EmptyHighlight('A highlight needs something in it.');

    const highlight: Highlight = {
      id: randomUUID(),
      sourceKind: input.sourceKind,
      sourceRef: input.sourceRef,
      text,
      note: (input.note ?? '').slice(0, 2000),
      box: 0,
      retired: false,
      createdAt: new Date(this.now()),
      lastShownAt: null,
    };
    this.save(highlight);
    return highlight;
  }

  get(id: string): Highlight | null {
    const row = this.store.getHighlight(id);
    return row ? fromRow(row) : null;
  }

  all(): Highlight[] {
    return this.store.listHighlights().map(fromRow);
  }

  /** Everything kept out of one thing, oldest first — reading order. */
  forSource(kind: string, ref: string): Highlight[] {
    return this.all()
      .filter((h) => h.sourceKind === kind && h.sourceRef === ref)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  /** When this one should next come back. Null once it is past the last box. */
  private nextAt(h: Highlight): number | null {
    const days = INTERVALS[h.box];
    if (days === undefined) return null;
    return (h.lastShownAt ?? h.createdAt).getTime() + days * 86_400_000;
  }

  /** What is waiting, oldest first. Never more than `limit`. */
  due(limit = 5): Highlight[] {
    const at = this.now();
    return this.all()
      .filter((h) => {
        if (h.retired) return false;
        const next = this.nextAt(h);
        return next !== null && next <= at;
      })
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit);
  }

  dueCount(): number {
    // Unbounded on purpose: this is a count, and `due()`'s limit is about how
    // many to *show*.
    return this.due(Number.MAX_SAFE_INTEGER).length;
  }

  /**
   * Put in a particular box, after an actual recall (D-112).
   *
   * Separate from `keep` because the two carry different signals: keeping says
   * "still worth having", and this says whether the owner could produce it.
   * `lastShownAt` moves either way — it was shown, whatever the answer.
   */
  setBox(id: string, box: number): Highlight | null {
    const h = this.get(id);
    if (!h) return null;
    h.box = box;
    h.lastShownAt = new Date(this.now());
    this.save(h);
    return h;
  }

  /** Seen and still wanted: moves up a box, so the next wait is longer. */
  keep(id: string): Highlight | null {
    const h = this.get(id);
    if (!h) return null;
    h.box += 1;
    h.lastShownAt = new Date(this.now());
    this.save(h);
    return h;
  }

  /** Stop showing this one. The text stays — retiring is not deleting. */
  retire(id: string): Highlight | null {
    const h = this.get(id);
    if (!h) return null;
    h.retired = true;
    h.lastShownAt = new Date(this.now());
    this.save(h);
    return h;
  }

  remove(id: string): boolean {
    return this.store.deleteHighlight(id);
  }

  private save(h: Highlight): void {
    this.store.putHighlight({
      id: h.id,
      sourceKind: h.sourceKind,
      sourceRef: h.sourceRef,
      text: h.text,
      note: h.note,
      box: h.box,
      retired: h.retired,
      createdAt: h.createdAt.toISOString(),
      lastShownAt: h.lastShownAt?.toISOString() ?? null,
    });
  }
}
