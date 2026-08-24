import { useState, type ReactElement } from 'react';
import { projects as api, type Project, type WorkflowRecord } from '../api.js';
import { Loading, Empty, Failed, useResource } from '../views.js';

/**
 * Projects and multi-agent work (`ideas.md` §4, D-44).
 *
 * The plan is the interface. Each step shows which role did it and what they
 * said, because "the agents worked on it" is not a result a person can act on —
 * knowing that the reviewer sent it back twice is.
 */

const ROLE_TITLE: Record<string, string> = {
  planner: 'Planner', coder: 'Coder', reviewer: 'Reviewer', tester: 'Tester',
};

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
              <details>
                <summary>what they said</summary>
                <pre className="clp-code">{step.output}</pre>
              </details>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ProjectsView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const [root, setRoot] = useState('');
  const [task, setTask] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function addProject(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!root.trim()) return;

    setProblem(null);
    try {
      await api.add(root.trim());
      setRoot('');
      reload();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  async function startWork(project: Project): Promise<void> {
    if (!task.trim() || busy) return;

    setBusy(true);
    setProblem(null);
    try {
      await api.work(project.id, task.trim());
      setTask('');
      reload();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading />;
  if (error) return <Failed reason={error} />;

  return (
    <>
      <form className="link-add" onSubmit={(e) => void addProject(e)}>
        <input className="clp-input" type="text" value={root} aria-label="Repository path"
          placeholder="Path to a git repository"
          onChange={(e) => setRoot(e.target.value)}
        />
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!root.trim()}>Register</button>
      </form>
      {problem && <p className="clp-field__error">{problem}</p>}

      {data && data.projects.length === 0 && (
        <Empty title="No projects yet">
          Register a repository and I can put a team on it — a planner reads what is
          already there, a coder implements, a reviewer checks, a tester runs it.
          Nothing outside a registered project is ever touched.
        </Empty>
      )}

      {data?.projects.map((project) => (
        <section className="clp-card project" key={project.id}>
          <header className="tool-head">
            <button
              type="button" className="tool-name"
              onClick={() => setActive(active === project.id ? null : project.id)}
            >
              {project.name}
            </button>
            <span className="tool-desc clp-num">{project.root}</span>
            <button
              type="button" className="link-remove" aria-label={`Remove ${project.name}`}
              onClick={() => void api.remove(project.id).then(reload)}
            >
              ×
            </button>
          </header>

          {active === project.id && (
            <div className="project-body">
              <form
                className="link-add"
                onSubmit={(e) => { e.preventDefault(); void startWork(project); }}
              >
                <input className="clp-input" type="text" value={task} aria-label="What should they do?"
                  placeholder="Add a CSV export alongside the XLSX one"
                  onChange={(e) => setTask(e.target.value)}
                />
                <button className="clp-btn clp-btn--secondary clp-btn--md" type="submit" disabled={busy || !task.trim()}>
                  {busy ? 'Working…' : 'Start'}
                </button>
              </form>
              {/* Minutes, not seconds. Saying so beats a spinner that looks stuck. */}
              {busy && (
                <p className="muted">
                  They are working. This takes minutes — I will message you when it is done.
                </p>
              )}

              {data.workflows
                .filter((w) => w.projectId === project.id)
                .map((w) => <WorkflowRun key={w.id} run={w} />)}
            </div>
          )}
        </section>
      ))}
    </>
  );
}
