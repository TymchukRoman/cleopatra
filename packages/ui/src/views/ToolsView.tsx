import { useState, type ReactElement } from 'react';
import { tools as api } from '../api.js';
import { Loading, Empty, Failed, useResource } from '../views.js';
import { useActivities, useActivityOutcome, ActivityLine } from '../activity.js';
import { go } from '../nav.js';

/**
 * Tools (`ideas.md` §3, D-43).
 *
 * A **list**, and nothing else. Each row opens `#/tools/<name>`, where the form,
 * the result and the program live (`ToolPage`). It used to be an accordion, and
 * that was the wrong shape: running a tool is a task with a form, a result and a
 * program to read first, and an expanding row gives all three a few hundred
 * pixels wedged between two unrelated tools.
 *
 * Generation runs in the background (issue 8). It takes minutes, and the exact
 * bug reported was hitting "Add tool" and reloading before it finished: the work
 * died with the socket. The page follows an activity, so closing the tab is a
 * thing you are allowed to do.
 */

export function ToolsView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const { runningOfKind, byId } = useActivities();
  const [request, setRequest] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  useActivityOutcome(pending, (activity) => {
    reload();
    // `ref` is the tool's name — go straight to it, so a four-minute wait ends
    // on the thing that was waited for rather than on a list to search.
    if (activity.state === 'done' && activity.ref) go('tools', activity.ref);
  });

  /** Generations still going, whichever tab or session started them. */
  const generating = runningOfKind('tool.generate');

  async function create(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!request.trim()) return;

    setProblem(null);
    try {
      const { activity } = await api.create(request.trim());
      setPending(activity.id);
      setRequest('');
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <form className="tool-add" onSubmit={(e) => void create(e)}>
        <textarea className="clp-input"
          value={request} rows={2} aria-label="What should the tool do?"
          placeholder="Describe a tool — “remove rows from a CSV where the name field is empty”"
          onChange={(e) => setRequest(e.target.value)}
        />
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!request.trim()}>
          Add tool
        </button>
      </form>
      {problem && <p className="clp-field__error">{problem}</p>}

      {/* What is being written now, and how the one this page asked for ended.
          The full history belongs on Home, not above the form. */}
      {generating.map((a) => <ActivityLine activity={a} key={a.id} />)}
      {pending && byId(pending)?.state !== 'running' && <ActivityLine activity={byId(pending)} />}

      {loading && <Loading />}
      {error && <Failed reason={error} />}

      {data && data.tools.length === 0 && !loading && generating.length === 0 && (
        <Empty title="No tools yet">
          Describe something small and repeatable and I will write it once. It runs
          sandboxed with no network, uses no model, and I can use it myself.
        </Empty>
      )}

      {data?.tools.map((tool) => (
        <section className="clp-card tool-row" key={tool.id}>
          <button type="button" className="tool-row__open" onClick={() => go('tools', tool.name)}>
            <span className="tool-row__name">{tool.name}</span>
            <span className="tool-row__desc">{tool.description}</span>
          </button>
          <span className="clp-badge clp-badge--soft" data-state={tool.language}>{tool.language}</span>
          <span className="tool-row__inputs clp-num">
            {tool.inputs.length === 0
              ? 'no inputs'
              : `${tool.inputs.length} input${tool.inputs.length === 1 ? '' : 's'}`}
          </span>
        </section>
      ))}

    </>
  );
}
