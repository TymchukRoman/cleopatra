import { useState, type ReactElement } from 'react';
import { go } from '../nav.js';
import { agenda, watches as watchesApi, type CapabilityReport } from '../api.js';
import { useResource } from '../views/shared.js';
import { problemsFrom, type ProblemAction } from './problems.js';

/**
 * What is wrong, at the top of Home, with the buttons that fix it (D-53).
 *
 * Everything here was already computed and had nowhere to be. `overdue` and
 * `lastError` are on every row `/api/jobs` returns and were drawn as a badge on
 * a screen you had to think to visit; a watch's health was visible nowhere at
 * all. So the normal way to discover that the nightly backup had
 * failed four nights running was to go looking for it — and the normal way to
 * *not* discover it was to have no reason to look.
 *
 * The rule: a failure the owner has not seen is not a failure the system has
 * reported. Home is the screen that is open, so this is where it goes.
 *
 * Renders nothing when everything is fine, which is most days and is the point.
 * The judgement lives in `problems.ts`; this file is the markup and the wiring.
 */
export function Attention({ caps, onChanged }: {
  /** So a capability that broke after setup is raised here too (D-57). */
  caps: CapabilityReport[];
  onChanged?: () => void;
}): ReactElement | null {
  const jobs = useResource(() => agenda.jobs());
  const watching = useResource(() => watchesApi.list());
  const [busy, setBusy] = useState<string | null>(null);

  // Nothing until both have landed: a band that appears a beat after the page
  // and then reflows it is worse than one that arrives with it.
  if (!jobs.data || !watching.data) return null;

  const problems = problemsFrom(
    jobs.data.jobs, watching.data.watches, jobs.data.paused, caps, jobs.data.unreachable,
  );
  if (problems.length === 0) return null;

  async function perform(action: ProblemAction): Promise<void> {
    switch (action.kind) {
      case 'run-job': await agenda.runJob(action.job); break;
      case 'resume': await agenda.setPaused(false); break;
      case 'go': go(action.to); break;
    }
  }

  async function act(key: string, action: ProblemAction): Promise<void> {
    setBusy(key);
    try {
      await perform(action);
      jobs.reload();
      watching.reload();
      onChanged?.();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="home__attention" aria-label="Needs attention">
      {problems.map((problem) => (
        <div className="home__problem" key={problem.key}>
          <span className="home__problem-mark" aria-hidden="true">!</span>
          <div className="home__problem-text">
            <span className="home__problem-what">{problem.what}</span>
            <span className="home__problem-why">{problem.why}</span>
          </div>
          <div className="home__problem-acts">
            {problem.actions.map((action) => (
              <button
                type="button" key={action.label}
                className="clp-btn clp-btn--ghost clp-btn--sm"
                disabled={busy === problem.key}
                onClick={() => void act(problem.key, action)}
              >
                {action.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
