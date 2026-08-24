import { useState, type ReactElement } from 'react';
import { repos as api, NeedsRepository, type Repo, type WorkflowRecord } from '../api.js';
import { Loading, Empty, Failed, useResource } from '../views.js';
import { useActivities, useActivityOutcome, ActivityLine } from '../activity.js';

/**
 * Repositories, and the crew that works in them (`ideas.md` §4, D-44).
 *
 * This was called Projects until a project came to mean the workspace instead.
 * What it is has not changed: folders on this machine agents may read and write
 * in, and the multi-agent runs against them.
 *
 * Two things the earlier version got wrong, both reported:
 *
 *   **It looked like it only spoke GitHub.** It never did — it takes a path —
 *   but a folder without a `.git` was refused with no way forward, which reads
 *   as "bring me a cloned repository". It now offers to initialise one.
 *
 *   **Starting work held the request open for minutes.** A reload cancelled it.
 *   A run is an activity now: the page can be closed and come back to it.
 */

const ROLE_TITLE: Record<string, string> = {
  planner: 'Planner', coder: 'Coder', reviewer: 'Reviewer', tester: 'Tester',
};

/**
 * The first sentence of what a role said.
 *
 * Enough to follow the run without opening five disclosures, and bounded so one
 * verbose step cannot push the rest of the plan off the screen. The handoff
 * markers are stripped: `NEXT_ROLE: coder` is machinery, and the next row
 * already says who took it.
 */
function firstLine(output: string): string {
  const meaningful = output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^(NEXT_ROLE:|WORKFLOW_COMPLETE)/.test(line));
  const first = meaningful[0] ?? '';
  return first.length > 160 ? `${first.slice(0, 159)}…` : first;
}

function WorkflowRun({ run }: { run: WorkflowRecord }): ReactElement {
  return (
    <div className="workflow">
      <div className="workflow-head">
        <span className="clp-badge clp-badge--soft" data-state={run.state}>{run.state}</span>
        <span className="workflow-task">{run.task}</span>
        {run.stoppedBy && <span className="workflow-stopped">{run.stoppedBy.replace(/-/g, ' ')}</span>}
      </div>

      <ol className="workflow-steps">
        {run.steps.map((step, i) => (
          <li key={`${step.role}-${i}`} data-state={step.state}>
            <span className="workflow-role">{ROLE_TITLE[step.role] ?? step.role}</span>
            {step.output && (
              <>
                {/* The first line inline. "The plan is the interface" was not
                    true while every step was a closed disclosure reading "what
                    they said" — the shape of the run was visible and none of
                    its substance was. */}
                <span className="workflow-said">{firstLine(step.output)}</span>
                {step.output.trim().length > firstLine(step.output).length && (
                  <details>
                    <summary>all of it</summary>
                    <pre className="clp-code">{step.output}</pre>
                  </details>
                )}
              </>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ReposView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const { running } = useActivities();
  const [root, setRoot] = useState('');
  const [task, setTask] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Set when the path is a folder that could become a repository. */
  const [offerInit, setOfferInit] = useState<string | null>(null);
  const [workActivity, setWorkActivity] = useState<string | null>(null);

  useActivityOutcome(workActivity, () => reload());

  async function addRepo(initialise = false): Promise<void> {
    if (!root.trim()) return;
    setProblem(null);

    try {
      await api.add(root.trim(), undefined, initialise);
      setRoot('');
      setOfferInit(null);
      reload();
    } catch (err) {
      if (err instanceof NeedsRepository) {
        setProblem(err.message);
        // The refusal becomes a question the owner can answer with one click.
        setOfferInit(err.canInitialise ? root.trim() : null);
        return;
      }
      setOfferInit(null);
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  async function startWork(repo: Repo): Promise<void> {
    if (!task.trim()) return;
    setProblem(null);
    try {
      const { activity } = await api.work(repo.id, task.trim());
      setWorkActivity(activity.id);
      setTask('');
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  if (loading) return <Loading />;
  if (error) return <Failed reason={error} />;

  return (
    <>
      <form className="link-add" onSubmit={(e) => { e.preventDefault(); void addRepo(); }}>
        <input className="clp-input" type="text" value={root} aria-label="Repository path"
          placeholder="A folder on this machine — C:\Users\you\Dev\thing"
          onChange={(e) => { setRoot(e.target.value); setOfferInit(null); }}
        />
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!root.trim()}>
          Register
        </button>
      </form>

      {problem && <p className="clp-field__error">{problem}</p>}
      {offerInit && (
        <p className="repo-offer">
          <button
            type="button" className="clp-btn clp-btn--secondary clp-btn--sm"
            onClick={() => void addRepo(true)}
          >
            Make it a repository and register it
          </button>
          <span className="muted"> — runs `git init` in that folder, nothing else.</span>
        </p>
      )}

      {data && data.repos.length === 0 && (
        <Empty title="No repositories yet">
          Point me at a folder and I can put a team on it — a planner reads what is
          already there, a coder implements, a reviewer checks, a tester runs it.
          Nothing outside a registered folder is ever touched.
        </Empty>
      )}

      {data?.repos.map((repo) => (
        <section className={`clp-card project${active === repo.id ? ' is-open' : ''}`} key={repo.id}>
          <header className="tool-head">
            <button
              type="button" className="tool-name"
              onClick={() => setActive(active === repo.id ? null : repo.id)}
            >
              {repo.name}
            </button>
            <span className="tool-desc clp-num">{repo.root}</span>
            <button
              type="button" className="link-remove" aria-label={`Remove ${repo.name}`}
              onClick={() => void api.remove(repo.id).then(reload)}
            >
              ×
            </button>
          </header>

          {active === repo.id && (
            <div className="project-body">
              <form
                className="link-add"
                onSubmit={(e) => { e.preventDefault(); void startWork(repo); }}
              >
                <input className="clp-input" type="text" value={task} aria-label="What should they do?"
                  placeholder="Add a CSV export alongside the XLSX one"
                  onChange={(e) => setTask(e.target.value)}
                />
                <button className="clp-btn clp-btn--secondary clp-btn--md" type="submit" disabled={!task.trim()}>
                  Start
                </button>
              </form>

              {/* Every run in flight, not only the one this tab started — the
                  work outlives the tab, so the tab must not pretend it owns it. */}
              {running.filter((a) => a.kind === 'workflow').map((a) => (
                <ActivityLine activity={a} key={a.id} />
              ))}

              {data.workflows
                .filter((w) => w.repoId === repo.id)
                .map((w) => <WorkflowRun key={w.id} run={w} />)}
            </div>
          )}
        </section>
      ))}
    </>
  );
}
