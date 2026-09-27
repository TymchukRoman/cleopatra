import { randomUUID } from 'node:crypto';
import type { Store, QuestionRow } from '../store/store.js';

/**
 * A run that needs one fact should ask for it (ledger #128).
 *
 * There were two ways for a run to stop and wait, and neither fits the
 * commonest case:
 *
 *   an **approval** is permission — this exact payload, yes or no (D-11);
 *   a **shortlist** is preference — several things are allowed, pick one (D-72).
 *
 * Neither is "which of your two bank accounts did you mean". With nowhere to
 * put that, a run guesses — and a guess made halfway through unattended work is
 * discovered at the end, or not at all.
 *
 * ## Suggestions are not options
 *
 * A question may carry suggestions, and the owner may still type something
 * neither covers. That is the whole reason this is not a shortlist: the answer
 * space is open. Rendering suggestions as the only choices would quietly turn
 * it back into one.
 *
 * ## The ceiling
 *
 * Same reasoning as `MAX_OUTSTANDING` for shortlists: `ask_user` is reachable
 * from the profile that reads the open web, so a page that fully owns the
 * container could otherwise fill the owner's screen with questions. Three,
 * because a fourth is an interrogation rather than a clarification.
 */

export const MAX_OPEN_QUESTIONS = 3;

export interface Question {
  id: string;
  question: string;
  /** Offered, never binding. The answer space stays open. */
  suggestions: string[];
  answer: string | null;
  /** True when the owner chose not to answer, which ends the wait. */
  declined: boolean;
  claudeSessionId: string | null;
  taskId: string | null;
  createdAt: Date;
  answeredAt: Date | null;
}

export class NotAQuestion extends Error {}

function fromRow(r: QuestionRow): Question {
  let suggestions: string[] = [];
  try {
    const parsed = JSON.parse(r.suggestions) as unknown;
    if (Array.isArray(parsed)) suggestions = parsed.filter((s): s is string => typeof s === 'string');
  } catch {
    // A row edited by hand must not take the screen down (D-36).
  }
  return {
    id: r.id,
    question: r.question,
    suggestions,
    answer: r.answer,
    declined: r.declined,
    claudeSessionId: r.claudeSessionId,
    taskId: r.taskId,
    createdAt: new Date(r.createdAt),
    answeredAt: r.answeredAt ? new Date(r.answeredAt) : null,
  };
}

export class QuestionBook {
  constructor(private readonly store: Store) {}

  ask(input: {
    question: string; suggestions?: string[];
    claudeSessionId?: string | null; taskId?: string | null;
  }): Question {
    const text = input.question.trim().slice(0, 400);
    if (!text) throw new NotAQuestion('A question needs to say something.');

    const waiting = this.open().length;
    if (waiting >= MAX_OPEN_QUESTIONS) {
      throw new NotAQuestion(
        `${waiting} questions are already waiting on the owner, which is the most there `
        + 'can be at once. Make your best assumption, say clearly which one you made, '
        + 'and carry on.',
      );
    }

    const question: Question = {
      id: randomUUID(),
      question: text,
      suggestions: (input.suggestions ?? []).slice(0, 5).map((s) => s.slice(0, 120)),
      answer: null,
      declined: false,
      claudeSessionId: input.claudeSessionId ?? null,
      taskId: input.taskId ?? null,
      createdAt: new Date(),
      answeredAt: null,
    };
    this.save(question);
    return question;
  }

  get(id: string): Question | null {
    const row = this.store.getQuestion(id);
    return row ? fromRow(row) : null;
  }

  open(): Question[] {
    return this.recent().filter((q) => q.answeredAt === null);
  }

  recent(limit = 30): Question[] {
    return this.store.listQuestions(limit).map(fromRow);
  }

  /**
   * Records the answer and ends the wait.
   *
   * Refuses an empty one: resuming a run with nothing is worse than leaving it
   * waiting, because the run then believes it was told something.
   */
  answer(id: string, answer: string): Question | null {
    const text = answer.trim().slice(0, 2000);
    if (!text) return null;
    return this.settle(id, text, false);
  }

  /** "I would rather not say" is an answer, and has to end the wait. */
  decline(id: string): Question | null {
    return this.settle(id, null, true);
  }

  private settle(id: string, answer: string | null, declined: boolean): Question | null {
    const q = this.get(id);
    if (!q || q.answeredAt !== null) return null;
    const settled: Question = { ...q, answer, declined, answeredAt: new Date() };
    this.save(settled);
    return settled;
  }

  private save(q: Question): void {
    this.store.putQuestion({
      id: q.id,
      question: q.question,
      suggestions: JSON.stringify(q.suggestions),
      answer: q.answer,
      declined: q.declined,
      claudeSessionId: q.claudeSessionId,
      taskId: q.taskId,
      createdAt: q.createdAt.toISOString(),
      answeredAt: q.answeredAt?.toISOString() ?? null,
    });
  }
}
