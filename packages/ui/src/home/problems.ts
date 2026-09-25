import type { ScheduledJob, Watch, CapabilityReport } from '../api.js';

/**
 * What is wrong, decided once (D-53).
 *
 * Separated from the component that draws it because the interesting part is
 * the judgement, not the markup: which facts count as a problem, which are the
 * same problem said twice, and which are the owner's own choice rather than a
 * fault. All three were wrong in the first version, and none of them is visible
 * in a render test.
 */

export interface Problem {
  key: string;
  what: string;
  why: string;
  /** What to do about it. The component turns these into buttons. */
  actions: ProblemAction[];
}

export type ProblemAction =
  | { kind: 'run-job'; label: string; job: string }
  | { kind: 'go'; label: string; to: 'tasks' | 'watches' | 'jobs' | 'settings' }
  | { kind: 'resume'; label: string };

export function problemsFrom(
  jobs: ScheduledJob[],
  watches: Watch[],
  paused: boolean,
  caps: CapabilityReport[] = [],
): Problem[] {
  /**
   * Paused is one problem with one fix.
   *
   * Every scheduled job is overdue while background work is off, so reporting
   * them individually turns one deliberate choice into a wall of warnings — and
   * the only way to clear the wall is to undo the choice. The pause is the
   * finding; everything downstream of it is a consequence.
   */
  if (paused) {
    return [{
      key: 'paused',
      what: 'Background work is paused',
      why: 'nothing scheduled will run — no digest, no watches, no backup',
      actions: [{ kind: 'resume', label: 'Resume' }],
    }];
  }

  const problems: Problem[] = [];

  /**
   * Something that was working and is not (D-57).
   *
   * First, because it is usually the cause rather than a peer: Docker going
   * down breaks every watch, so listing the watches above it would lead with
   * the symptom. `unconfigured` is deliberately not here — a fresh install has
   * eight of those and is working as designed (D-36).
   */
  for (const cap of caps) {
    if (cap.state.status !== 'degraded' && cap.state.status !== 'failed') continue;
    problems.push({
      key: `cap-${cap.id}`,
      what: `${cap.label} has stopped working`,
      why: ('reason' in cap.state && cap.state.reason) || 'no reason recorded',
      actions: [{ kind: 'go', label: 'Open settings', to: 'settings' }],
    });
  }

  for (const job of jobs) {
    // A job the owner paused on its own is doing what it was told. Flagging it
    // would mean the pause button produces a warning about itself.
    if (job.enabled === false) continue;

    /**
     * An error outranks being overdue, and replaces it.
     *
     * A job that fails every night is both, and they are the same broken thing
     * seen from two angles. Listing both doubles the band and halves how much
     * of it gets read.
     */
    if (job.lastError) {
      problems.push({
        key: `job-error-${job.name}`,
        what: `${job.name} failed`,
        why: job.lastError,
        actions: [
          { kind: 'run-job', label: 'Run now', job: job.name },
          { kind: 'go', label: 'See why', to: 'tasks' },
        ],
      });
    } else if (job.overdue) {
      problems.push({
        key: `job-overdue-${job.name}`,
        what: `${job.name} has not run`,
        why: job.lastRun ? `it last ran ${job.lastRun.slice(0, 10)}` : 'it has never run',
        actions: [{ kind: 'run-job', label: 'Run now', job: job.name }],
      });
    }
  }

  /**
   * A watch that has stopped working.
   *
   * The failure this product can least afford to be quiet about: a healthy
   * watch says nothing, and so does one that has been failing to fetch for a
   * week. `health` is the product's own verdict, computed where the threshold
   * is defined — re-deriving it from `consecutiveFailures` here would give the
   * dashboard a second opinion that drifts from the first.
   */
  for (const watch of watches) {
    if (watch.health !== 'broken') continue;
    problems.push({
      key: `watch-${watch.id}`,
      what: `Not watching ${watch.watchingFor}`,
      why: `${watch.consecutiveFailures} failed checks — ${watch.lastError ?? 'no reason recorded'}`,
      actions: [{ kind: 'go', label: 'Open watches', to: 'watches' }],
    });
  }

  return problems;
}
