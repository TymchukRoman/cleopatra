import { randomUUID } from 'node:crypto';
import type { Store, ActivityRow, ActivityStep } from '../store/store.js';
import type { RunReceipt } from './receipt.js';

/**
 * The activity ledger — what is happening, written down.
 *
 * Two separate complaints turned out to be one missing object. "I cannot see
 * what is going on" and "it stops if I reload the page" are both symptoms of
 * work that exists only as a promise inside an HTTP handler: there is nowhere
 * to write progress to, and nothing holding the work up once the client leaves.
 *
 * An activity is a row first and a promise second. The handler answers with the
 * row immediately; the promise runs on whether or not anyone is still listening.
 * A reload re-reads the row and picks the story back up mid-sentence.
 *
 * Deliberately *not* the task queue. The queue is for durable, retryable,
 * at-least-once work that must survive a crash and run again. This is the
 * opposite: a narration of something happening now, which after a crash is over
 * and must say so rather than restart itself. Generating a tool twice because
 * the machine rebooted is not a recovery, it is a second bill.
 */

export type ActivityKind =
  | 'chat'
  | 'tool.generate'
  | 'tool.run'
  | 'link.add'
  | 'backup'
  | 'job'
  /** A workflow run (D-149): one card, one step per node. */
  | 'workflow';

export interface StartInput {
  kind: ActivityKind;
  label: string;
  /**
   * The task this narrates, when there is one.
   *
   * Recorded so an approval can be shown beside the work that raised it —
   * approving is a great deal easier when you can see what asked.
   */
  taskId?: string | null;
  /**
   * What it is about, known from the start (owner report, round 3): a chat
   * turn names its conversation, so a page reloaded mid-turn can tell the
   * turn going on is this one's.
   */
  ref?: string | null;
}

export interface FinishInput {
  detail?: string;
  ref?: string;
  /** What it cost and why it ran that way (D-08). Display only, never a gate. */
  receipt?: RunReceipt;
}

export type ActivityListener = (activity: ActivityRow) => void;

/**
 * How many steps a card keeps.
 *
 * A run that reports two hundred lines produces a card nobody can read, and the
 * head of that list is the part nobody scrolls back to. The tail is the story.
 */
const MAX_STEPS = 40;

export class ActivityBook {
  private readonly listeners = new Set<ActivityListener>();

  /** In-flight work, so a caller can await something it started detached. */
  private readonly inFlight = new Map<string, Promise<void>>();

  constructor(private readonly store: Store) {}

  subscribe(listener: ActivityListener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private announce(activity: ActivityRow): void {
    for (const listener of this.listeners) {
      // One broken subscriber — a socket that closed between the check and the
      // write — must not stop the others hearing about it.
      try {
        listener(activity);
      } catch { /* a dead listener is not this activity's problem */ }
    }
  }

  start(input: StartInput): ActivityRow {
    const at = new Date().toISOString();
    const row: ActivityRow = {
      id: randomUUID(),
      kind: input.kind,
      label: input.label,
      state: 'running',
      detail: null,
      ref: input.ref ?? null,
      steps: [],
      receipt: null,
      taskId: input.taskId ?? null,
      createdAt: at,
      updatedAt: at,
    };
    this.store.putActivity(row);
    this.announce(row);
    return row;
  }

  step(id: string, text: string): void {
    const row = this.store.getActivity(id);
    // A step arriving after the end is a race, not an error: the run finished
    // while a tool result was still on its way. Recording it would resurrect a
    // finished card.
    if (!row || row.state !== 'running') return;

    const step: ActivityStep = { at: new Date().toISOString(), text };
    const steps = [...row.steps, step].slice(-MAX_STEPS);
    const next: ActivityRow = { ...row, steps, updatedAt: step.at };
    this.store.putActivity(next);
    this.announce(next);
  }

  finish(id: string, result: FinishInput = {}): void {
    this.settle(id, 'done', result.detail ?? null, result.ref ?? null, result.receipt);
  }

  fail(id: string, detail: string, receipt?: RunReceipt): void {
    this.settle(id, 'failed', detail, null, receipt);
  }

  private settle(
    id: string,
    state: 'done' | 'failed',
    detail: string | null,
    ref: string | null,
    receipt?: RunReceipt,
  ): void {
    const row = this.store.getActivity(id);
    if (!row || row.state !== 'running') return;

    const next: ActivityRow = {
      ...row,
      state,
      detail,
      ref,
      // Kept when none is supplied: a caller that finishes without one has not
      // learned anything new about the cost, and blanking it would lose what
      // `onRouted` already recorded.
      receipt: receipt ?? row.receipt,
      // The steps were the live narration. Once there is an outcome they are
      // noise competing with it, and the card should read as one sentence.
      steps: [],
      updatedAt: new Date().toISOString(),
    };
    this.store.putActivity(next);
    this.announce(next);
  }

  /**
   * Records what the router decided, as soon as it decides it.
   *
   * Written at routing time rather than at the end, so a run that is still going
   * can already say which model is thinking and why — and so a run that dies
   * without finishing still carries the reason it was routed where it was.
   */
  routed(
    id: string,
    decision: { engine: string; model: string; effort: string; why: string; profile?: string },
  ): void {
    const row = this.store.getActivity(id);
    if (!row || row.state !== 'running') return;

    const next: ActivityRow = {
      ...row,
      receipt: {
        ...decision,
        turns: row.receipt?.turns ?? 0,
        tokens: row.receipt?.tokens ?? 0,
        costUsd: row.receipt?.costUsd ?? null,
        stoppedBy: row.receipt?.stoppedBy ?? 'running',
      },
      updatedAt: new Date().toISOString(),
    };
    this.store.putActivity(next);
    this.announce(next);
  }

  get(id: string): ActivityRow | null {
    return this.store.getActivity(id);
  }

  list(limit = 50): ActivityRow[] {
    return this.store.listActivities(limit);
  }

  /** The work a task was doing, however long ago; null when it narrated none. */
  forTask(taskId: string): ActivityRow | null {
    return this.store.activityForTask(taskId);
  }

  /**
   * Starts work in the background and returns its record straight away.
   *
   * The returned promise is deliberately not handed to the caller — an HTTP
   * handler that awaited it would be exactly the bug this exists to fix. It is
   * kept so tests (and a shutdown) can wait for quiet.
   */
  run(
    input: StartInput,
    work: (report: (text: string) => void) => Promise<FinishInput | void>,
  ): ActivityRow {
    const activity = this.start(input);

    const promise = (async () => {
      try {
        const result = await work((text) => this.step(activity.id, text));
        this.finish(activity.id, result ?? {});
      } catch (err) {
        this.fail(activity.id, err instanceof Error ? err.message : String(err));
      } finally {
        this.inFlight.delete(activity.id);
      }
    })();

    this.inFlight.set(activity.id, promise);
    return activity;
  }

  /** Waits for one background activity. Resolves immediately if it is over. */
  async settled(id: string): Promise<void> {
    await this.inFlight.get(id);
  }

  /** Waits for everything in flight — used when shutting down cleanly. */
  async quiet(): Promise<void> {
    await Promise.allSettled([...this.inFlight.values()]);
  }
}
