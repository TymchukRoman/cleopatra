import { useState, type ReactElement } from 'react';
import { repos as api, type WorkflowRecord, type WorkflowStep } from '../api.js';
import { useEffect } from 'react';
import { Loading, Empty, Failed, useResource } from './shared.js';
import { useActivities, useActivityOutcome, ActivityLine } from '../activity.js';
import { Transcript } from '../Transcript.js';
import { go } from '../nav.js';

/**
 * One repository, its sessions, and what happened in each (issue 2).
 *
 * The Repos screen was a list of accordions where a run rendered as an ordered
 * list of role names with the first line of each answer beside it. That is a
 * status table, and the owner asked for history: *"a list of sessions and a
 * session view, so the user can see the history in a chat-like view."*
 *
 * So a session is a conversation between agents. Each step is a turn — who was
 * speaking, what they did (the transcript: thinking, tool calls, results), and
 * what they said at the end. Reading it top to bottom should tell you what
 * happened without opening anything, and opening a tool call should tell you
 * exactly what it ran.
 */

const ROLE_TITLE: Record<string, string> = {
  evaluator: 'Evaluator', planner: 'Planner', coder: 'Coder',
  reviewer: 'Reviewer', tester: 'Tester',
};

/**
 * How a session ended, in words rather than a slug.
 *
 * `no-work-done` is the one that matters and the reason this map exists: it is
 * the state that used to render as "done", and a badge reading `no work done`
 * is the difference between the owner checking the branch and not.
 */
const STOPPED_BECAUSE: Record<string, string> = {
  'no-work-done': 'Only planning happened — nothing was changed',
  'no-next-role': 'Finished, though nobody said so explicitly',
  'handoff-budget': 'Stopped — they kept passing it back and forth',
  'step-failed': 'A step failed',
  quota: 'Paused — not enough quota in this window',
};

/** The answer with the handoff machinery stripped out. */
function said(output: string): string {
  return output
    .split('\n')
    .filter((line) => !/^\s*(NEXT_ROLE:|WORKFLOW_COMPLETE)/.test(line.trim()))
    .join('\n')
    // A handoff block is instructions for the next agent, and the next turn
    // already shows them. Repeating them reads as the same thing said twice.
    .replace(/```json\s*\{[\s\S]*?\}\s*```/g, '')
    .trim();
}

function Step({ step }: { step: WorkflowStep }): ReactElement {
  /**
   * The evaluator's answer is a crew object, and the crew line above already
   * says what it decided.
   *
   * Rendering it as prose put `{"crew":["planner",…],"reason":"…"}` at the top
   * of every session — the machinery showing through, in the one place the page
   * is supposed to read like a conversation.
   */
  const isEvaluator = step.role === 'evaluator';

  /**
   * A transcript's text blocks ARE the answer.
   *
   * `outcome.text` is built by concatenating exactly those blocks, so rendering
   * both prints every sentence twice — visible the moment a step had a
   * transcript at all, which after issue 5 is every step. The transcript wins,
   * because it also carries the tool calls in the order they happened; the
   * answer is only shown for steps that have no transcript to show instead.
   */
  const hasNarration = step.transcript?.some((e) => e.type === 'text') ?? false;
  const answer = !isEvaluator && !hasNarration && step.output ? said(step.output) : '';

  return (
    <div className="session-turn" data-state={step.state} data-role={step.role}>
      <div className="session-turn__who">
        <span className="session-turn__role">{ROLE_TITLE[step.role] ?? step.role}</span>
        {step.state === 'running' && <span className="session-turn__state">working…</span>}
        {step.state === 'failed' && <span className="session-turn__state is-bad">failed</span>}
        {step.state === 'pending' && <span className="session-turn__state">waiting</span>}
      </div>

      <div className="session-turn__body">
        {/* What it was asked to do. Shown because a plan that assigns four
            different things is unreadable if every turn looks the same. */}
        {step.instruction && !isEvaluator && (
          <details className="session-turn__brief">
            <summary>asked to</summary>
            <p>{step.instruction}</p>
          </details>
        )}

        {step.transcript?.length ? <Transcript events={step.transcript} /> : null}

        {answer && <p className="session-turn__said">{answer}</p>}
        {isEvaluator && (
          <p className="session-turn__said muted">Chose who was needed.</p>
        )}
        {!answer && !isEvaluator && !step.transcript?.length && step.state === 'done' && (
          <p className="session-turn__said muted">Nothing to report.</p>
        )}
      </div>
    </div>
  );
}

/**
 * The baton (D-49).
 *
 * The evaluator→planner→coder→tester handoff is the most interesting thing
 * Cleopatra does, and while it was happening the page said one word: `running`.
 * Every step was being written to the database as it completed; nothing read
 * them back until the whole run was over.
 *
 * So this is the crew as a strip, with the one currently holding the baton lit.
 * Derived entirely from the steps already recorded rather than from a separate
 * "current role" field — a second source of truth about which agent is working
 * would be one more thing able to disagree with the transcript below it.
 */
function Baton({ crew, steps }: {
  crew: string[];
  steps: { role: string; state: string }[];
}): ReactElement | null {
  if (crew.length === 0) return null;

  /**
   * The furthest state each role reached.
   *
   * A role can appear several times — a planner may assign two coders — so the
   * strip shows the strongest thing that happened to it. Running beats done,
   * because a role working again is the live fact.
   */
  const stateOf = (role: string): string => {
    const mine = steps.filter((s) => s.role === role);
    if (mine.some((s) => s.state === 'running')) return 'running';
    if (mine.some((s) => s.state === 'failed')) return 'failed';
    if (mine.some((s) => s.state === 'done')) return 'done';
    return 'pending';
  };

  return (
    <ol className="baton" aria-label="Who is working">
      {crew.map((role) => {
        const state = stateOf(role);
        return (
          <li className="baton__step" data-state={state} key={role}>
            <span className="baton__mark" aria-hidden="true">
              {state === 'done' ? '✓' : state === 'failed' ? '×' : state === 'running' ? '●' : '○'}
            </span>
            <span className="baton__role">{ROLE_TITLE[role] ?? role}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Session({ run }: { run: WorkflowRecord }): ReactElement {
  // Both defaulted at the point of use rather than trusted from the wire: this
  // component renders whatever the gateway sent, and the gateway is a separate
  // long-running process that is often older than the page.
  const crew = run.crew ?? [];
  const steps = run.steps ?? [];

  return (
    <article className="session">
      <header className="session__head">
        <span className="clp-badge clp-badge--soft" data-state={run.state}>{run.state}</span>
        <h3 className="session__task">{run.task}</h3>
      </header>

      {/* A session recorded before the crew existed simply has none. Reading
          `.length` off the missing field threw during render and unmounted the
          whole dashboard — a missing field is a missing line, never a blank
          page. */}
      {crew.length > 0 && (
        <>
          <Baton crew={crew} steps={steps} />
          <p className="session__crew">
            {run.reason && <span className="session__reason">{run.reason}</span>}
          </p>
        </>
      )}

      {run.stoppedBy && (
        <p className="session__stopped">
          {STOPPED_BECAUSE[run.stoppedBy] ?? run.stoppedBy.replace(/-/g, ' ')}
        </p>
      )}

      <div className="session__turns">
        {steps.map((step, i) => <Step key={`${step.role}-${i}`} step={step} />)}
      </div>
    </article>
  );
}

export function RepoPage({ id }: { id: string }): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const { running } = useActivities();
  const [task, setTask] = useState('');
  const [openSession, setOpenSession] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [workActivity, setWorkActivity] = useState<string | null>(null);

  useActivityOutcome(workActivity, () => reload());

  /**
   * Re-read while a run is in flight (D-49).
   *
   * Every step is written to the database as it completes, and nothing read them
   * back until the whole run was over — so the most interesting thing she does
   * was invisible while it happened and complete a minute later.
   *
   * Polled rather than pushed: the activity stream already carries the coarse
   * "still working" signal, and a second socket carrying workflow steps would be
   * a second thing to keep alive for a screen that is open for two minutes at a
   * time. Three seconds is well under the time any single role takes.
   */
  const anyRunning = (data?.workflows ?? []).some((w) => w.state === 'running');
  useEffect(() => {
    if (!anyRunning) return;
    const timer = setInterval(() => reload(), 3_000);
    return () => clearInterval(timer);
  }, [anyRunning, reload]);

  if (loading) return <Loading />;
  if (error) return <Failed reason={error} />;

  const repo = data?.repos.find((r) => r.id === id);
  if (!repo) return <Failed reason="There is no such repository. It may have been removed." />;

  const sessions = (data?.workflows ?? [])
    .filter((w) => w.repoId === id)
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));

  // Newest by default: it is almost always the one just started.
  const active = sessions.find((s) => s.id === openSession) ?? sessions[0];

  async function start(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!task.trim()) return;
    setProblem(null);
    try {
      const { activity } = await api.work(id, task.trim());
      setWorkActivity(activity.id);
      setTask('');
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <article className="repo-page">
      <header className="repo-page__head">
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => go('repos')}>
          ← All repos
        </button>
        <h2 className="repo-page__name">{repo.name}</h2>
        <span className="clp-num repo-page__root">{repo.root}</span>
      </header>

      <form className="link-add" onSubmit={(e) => void start(e)}>
        <input className="clp-input" type="text" value={task} aria-label="What should they do?"
          placeholder="Add a CSV export alongside the XLSX one"
          onChange={(e) => setTask(e.target.value)}
        />
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!task.trim()}>
          Start
        </button>
      </form>
      {problem && <p className="clp-field__error">{problem}</p>}

      {/* Every run in flight, not only the one this tab started — the work
          outlives the tab, so the tab must not pretend it owns it. */}
      {running.filter((a) => a.kind === 'workflow').map((a) => (
        <ActivityLine activity={a} key={a.id} />
      ))}

      {sessions.length === 0 && (
        <Empty title="Nothing has run here yet">
          Say what you want done. An evaluator decides who is needed — sometimes
          just a coder, sometimes a planner and a tester too — and you can read
          every step of what they did here afterwards.
        </Empty>
      )}

      {sessions.length > 0 && (
        <div className="repo-page__body">
          <aside className="session-list">
            {sessions.map((session) => (
              <button
                type="button" key={session.id}
                className={`session-list__item${session.id === active?.id ? ' is-active' : ''}`}
                onClick={() => setOpenSession(session.id)}
              >
                <span className="session-list__task">{session.task}</span>
                <span className="session-list__meta">
                  <span className="clp-badge clp-badge--soft" data-state={session.state}>
                    {session.state}
                  </span>
                  <span className="clp-num">
                    {(session.createdAt ?? '').slice(0, 16).replace('T', ' ')}
                  </span>
                </span>
              </button>
            ))}
          </aside>

          {active && <Session run={active} />}
        </div>
      )}
    </article>
  );
}
