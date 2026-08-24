import { useState, type ReactElement } from 'react';
import { tools as api, type GeneratedTool, type ToolRunResult } from '../api.js';
import { Loading, Empty, Failed, useResource } from '../views.js';
import { useActivities, useActivityOutcome, ActivityLine } from '../activity.js';

/**
 * Tools (`ideas.md` §3, D-43).
 *
 * The form is built here, from the tool's declared `inputs`, with ordinary
 * components. Nothing the model wrote is ever rendered as markup — this page
 * holds a live session and can reach every API route, so generated HTML here
 * would be self-inflicted XSS against the best target on the machine.
 *
 * The generated program is shown behind a disclosure rather than hidden. The
 * owner is about to run it; they are entitled to read it first.
 *
 * Generation runs in the background (issue 8). It takes minutes, and the exact
 * bug reported was hitting "Add tool" and reloading before it finished: the work
 * died with the socket. The page now follows an activity, so closing the tab is
 * a thing you are allowed to do.
 */

/** Reads a picked file as base64, which is what the run endpoint expects. */
function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.onload = () => {
      const result = String(reader.result);
      // A data URL: strip everything up to and including the comma.
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}

function ToolRunner({ tool }: { tool: GeneratedTool }): ReactElement {
  const [values, setValues] = useState<Record<string, string | number>>({});
  const [files, setFiles] = useState<Record<string, File>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ToolRunResult | null>(null);

  async function run(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const payload: Record<string, unknown> = { ...values };
      for (const [name, file] of Object.entries(files)) payload[name] = await readAsBase64(file);

      const { result: outcome } = await api.run(tool.name, payload);
      setResult(outcome);
    } catch (err) {
      setResult({
        ok: false, runId: '', durationMs: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="tool-run" onSubmit={(e) => void run(e)}>
      {tool.inputs.map((input) => (
        <label key={input.name} className="tool-field">
          <span>{input.label}</span>

          {input.kind === 'file' && (
            <input className="clp-input" type="file" {...(input.accept ? { accept: input.accept } : {})}
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked) setFiles((f) => ({ ...f, [input.name]: picked }));
              }}
            />
          )}
          {input.kind === 'text' && (
            <input className="clp-input" type="text" onChange={(e) => setValues((v) => ({ ...v, [input.name]: e.target.value }))} />
          )}
          {input.kind === 'number' && (
            <input className="clp-input" type="number" onChange={(e) => setValues((v) => ({ ...v, [input.name]: Number(e.target.value) }))} />
          )}
          {input.kind === 'select' && (
            <select className="clp-input" onChange={(e) => setValues((v) => ({ ...v, [input.name]: e.target.value }))}>
              <option value="">Choose…</option>
              {(input.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          )}
        </label>
      ))}

      <button className="clp-btn clp-btn--secondary clp-btn--md" type="submit" disabled={busy}>{busy ? 'Running…' : 'Start'}</button>

      {result && !result.ok && <p className="clp-field__error">{result.error}</p>}
      {result?.ok && (
        <div className="tool-result">
          <span>Done in {(result.durationMs / 1000).toFixed(1)}s.</span>
          {tool.produces === 'text'
            ? <pre className="clp-code">{result.text}</pre>
            : <a href={api.resultUrl(tool.name, result.runId)} download>Download the result</a>}
        </div>
      )}
    </form>
  );
}

export function ToolsView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const { runningOfKind, byId } = useActivities();
  const [request, setRequest] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useActivityOutcome(pending, (activity) => {
    reload();
    // `ref` is the tool's name — open it, so a four-minute wait ends on the
    // thing that was waited for rather than on a list to search.
    if (activity.state === 'done' && activity.ref) setOpen(activity.ref);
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

  async function remove(name: string): Promise<void> {
    await api.remove(name).catch(() => { /* already gone */ });
    reload();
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
        <section className={`clp-card tool${open === tool.name ? ' is-open' : ''}`} key={tool.id}>
          <header className="tool-head">
            <button
              type="button" className="tool-name"
              onClick={() => setOpen(open === tool.name ? null : tool.name)}
            >
              {tool.name}
            </button>
            <span className="tool-desc">{tool.description}</span>
            <span className="clp-badge clp-badge--soft" data-state={tool.language}>{tool.language}</span>
            <button type="button" className="link-remove" aria-label={`Delete ${tool.name}`}
              onClick={() => void remove(tool.name)}>×</button>
          </header>

          {open === tool.name && (
            <>
              <ToolRunner tool={tool} />
              <details>
                {/* Shown, not hidden: they are about to run it. */}
                <summary className="clp-num">What it does, in code</summary>
                <pre className="clp-code">{tool.code}</pre>
              </details>
            </>
          )}
        </section>
      ))}
    </>
  );
}
