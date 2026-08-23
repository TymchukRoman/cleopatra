/**
 * The task state machine (D-33).
 *
 * The documented `queued -> running -> done/failed` cannot express features that are
 * already specified: approvals park a run for up to 24 waking hours (D-32), the
 * quota governor defers work without failing it (D-09), long tasks are steerable
 * mid-flight (Blueprint §8), and expiry is a distinct outcome from denial (D-15).
 *
 * Illegal transitions throw rather than passing silently. The specific bug that
 * guards against: a task moving from `expired` back to `running` — an approval the
 * owner let lapse coming back to life and sending the message anyway.
 */

export const TASK_STATES = [
  'queued',
  'routing',
  'running',
  'awaiting_approval',
  'deferred_quota',
  'paused',
  'steering',
  'done',
  'failed',
  'cancelled',
  'expired',
] as const;

export type TaskState = (typeof TASK_STATES)[number];

/** No transition leaves these. A task here is finished, one way or another. */
export const TERMINAL_STATES = ['done', 'cancelled', 'expired'] as const satisfies readonly TaskState[];

const TRANSITIONS: Record<TaskState, readonly TaskState[]> = {
  // Waiting to be picked up. The governor may park it before it ever routes.
  queued: ['routing', 'deferred_quota', 'paused', 'cancelled'],

  // Router is choosing model and effort. Cheap and bounded (Blueprint §7).
  routing: ['running', 'failed', 'cancelled'],

  // The child process is alive.
  running: ['done', 'failed', 'cancelled', 'awaiting_approval', 'steering'],

  // Tier-3 request outstanding. The child has exited; resume is by session id.
  awaiting_approval: ['running', 'cancelled', 'expired'],

  // Owner injected a note mid-run; picked up and execution continues.
  steering: ['running', 'cancelled'],

  // Governor refused the dequeue. Not a failure — it goes back in line.
  deferred_quota: ['queued', 'cancelled'],

  // Owner used /pause.
  paused: ['queued', 'cancelled'],

  // Bounded retry. The retry budget lives on the task row, not here.
  failed: ['queued'],

  done: [],
  cancelled: [],
  expired: [],
};

export class InvalidTransition extends Error {
  readonly from: TaskState;
  readonly to: TaskState;

  constructor(from: TaskState, to: TaskState) {
    super(`Illegal task transition: ${from} -> ${to}`);
    this.name = 'InvalidTransition';
    this.from = from;
    this.to = to;
  }
}

export function isTerminal(state: TaskState): boolean {
  return (TERMINAL_STATES as readonly TaskState[]).includes(state);
}

export function canTransition(from: TaskState, to: TaskState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: TaskState, to: TaskState): void {
  if (!canTransition(from, to)) throw new InvalidTransition(from, to);
}

/** States a task can legally move to. Used by the UI to render available actions. */
export function nextStates(from: TaskState): readonly TaskState[] {
  return TRANSITIONS[from];
}
