import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useActivities } from '../activity.js';
import {
  tools as api, FieldErrors,
  type GeneratedTool, type ToolInputSpec, type ToolRunResult,
} from '../api.js';
import { Loading, Failed, useResource, when } from './shared.js';
import { go } from '../nav.js';
import { InputsForm } from '../workflows/InputsForm.js';

/**
 * One tool, on its own page (issue 1).
 *
 * It was an accordion row on a list, which is the wrong shape for the thing it
 * is. Running a tool is a task with a form, a result and a program to read
 * first; a row that expands gives all three a few hundred pixels between two
 * other tools, and the result appears below the fold of a card that is already
 * taller than the viewport.
 *
 * Nothing the model wrote is rendered as markup here either — the form is built
 * from the declared `inputs` with the design system's own components. This page
 * holds a live session and can reach every API route including `/api/secrets`,
 * so generated HTML here would be self-inflicted XSS against the best target on
 * the machine (D-43).
 */

/** Reads a picked file as base64, which is what the run endpoint expects. */
function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}

/**
 * The same rule the gateway applies, applied early.
 *
 * Duplicated deliberately and kept trivial: this exists to mark the field red
 * before a round trip, not to be the authority. The server validates regardless
 * — a client-side check that the server trusts is not a check.
 */
function missingRequired(
  inputs: ToolInputSpec[],
  values: Record<string, string | number>,
  files: Record<string, File>,
): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const input of inputs) {
    if (input.optional) continue;
    const supplied = input.kind === 'file'
      ? files[input.name] !== undefined
      : String(values[input.name] ?? '').trim() !== '';
    if (!supplied) problems[input.name] = `${input.label} is needed.`;
  }
  return problems;
}

function ToolRunner({ tool }: { tool: GeneratedTool }): ReactElement {
  const [values, setValues] = useState<Record<string, string | number>>({});
  const [files, setFiles] = useState<Record<string, File>>({});
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [result, setResult] = useState<ToolRunResult | null>(null);
  /** When the result on screen was made, for one this page did not start. */
  const [madeAt, setMadeAt] = useState<string | null>(null);

  /*
   * The last run, kept by the server (owner report, round 3): a run outlives
   * the page that started it, and its answer used to go back to that page
   * alone. A run still going after a reload shows as running, and its answer
   * is read in when it ends.
   */
  const feed = useActivities();
  const elsewhere = !busy ? feed.running.find((a) => a.kind === 'tool.run' && a.ref === tool.name) ?? null : null;
  const watching = useRef(false);
  function readLast(): void {
    void api.last(tool.name).then(({ result: kept }) => {
      if (!kept) return;
      setResult(kept);
      setMadeAt(kept.at);
    }, () => {});
  }
  useEffect(readLast, [tool.name]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (elsewhere) { watching.current = true; return; }
    if (watching.current) { watching.current = false; readLast(); }
  }, [elsewhere?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function run(e: React.FormEvent): Promise<void> {
    e.preventDefault();

    const found = missingRequired(tool.inputs, values, files);
    setProblems(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    setResult(null);
    setMadeAt(null);
    try {
      const payload: Record<string, unknown> = { ...values };
      for (const [name, file] of Object.entries(files)) payload[name] = await readAsBase64(file);

      const { result: outcome } = await api.run(tool.name, payload);
      setResult(outcome);
      // The executor validates too, and its answer is the authoritative one.
      if (outcome.fields) setProblems(outcome.fields);
    } catch (err) {
      // A 400 that names fields becomes marks on those fields, not a paragraph.
      if (err instanceof FieldErrors) {
        setProblems(err.fields);
        setBusy(false);
        return;
      }
      setResult({
        ok: false, runId: '', durationMs: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  }

  /** Clears a field's mark as soon as it is touched, rather than on submit. */
  function touched(name: string): void {
    setProblems((p) => {
      if (!(name in p)) return p;
      const next = { ...p };
      delete next[name];
      return next;
    });
  }

  return (
    <form className="tool-run" onSubmit={(e) => void run(e)} noValidate>
      {/* The same form the workflow page uses (D-149): one renderer for the four kinds. */}
      <InputsForm
        inputs={tool.inputs}
        values={Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]))}
        files={files}
        problems={problems}
        onChange={(name, value) => { touched(name); setValues((v) => ({ ...v, [name]: value })); }}
        onFile={(name, file) => { touched(name); setFiles((f) => ({ ...f, [name]: file })); }}
      />

      <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={busy || elsewhere !== null}>
        {busy || elsewhere ? 'Running…' : 'Run'}
      </button>
      {elsewhere && <p className="clp-field__hint" role="status">It is running; the result appears here when it is done.</p>}

      {result && !result.ok && !result.fields && (
        <p className="clp-field__error">{result.error}</p>
      )}
      {result?.ok && (
        <div className="tool-result">
          <span className="clp-num">{madeAt ? `Last run ${when(madeAt)}, done` : 'Done'} in {(result.durationMs / 1000).toFixed(1)}s.</span>
          {tool.produces === 'text'
            ? <pre className="clp-code">{result.text}</pre>
            : (
              <a className="clp-btn clp-btn--secondary clp-btn--sm"
                 href={api.resultUrl(tool.name, result.runId)} download>
                Download the result
              </a>
            )}
        </div>
      )}
    </form>
  );
}

/**
 * Loosening a field the generator made mandatory.
 *
 * The generator over-declares — it cannot know the owner never has a value for
 * "delimiter" — and before this the only remedy was to describe the whole tool
 * again and hope. Names are fixed here because the program opens its inputs by
 * name; a rename would leave it reading a file nothing writes.
 */
function InputEditor({ tool, onSaved }: { tool: GeneratedTool; onSaved: () => void }): ReactElement {
  const [inputs, setInputs] = useState<ToolInputSpec[]>(tool.inputs);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const changed = JSON.stringify(inputs) !== JSON.stringify(tool.inputs);

  /** What to tell her about the rewrite (D-68). */
  const [rewrite, setRewrite] = useState('');

  async function regenerate(): Promise<void> {
    setProblem(null);
    try {
      await api.regenerate(tool.name, rewrite.trim());
      setRewrite('');
      // The rewrite runs as an activity, so the page picks up the new code
      // when it reloads rather than when this call returns.
      onSaved();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  async function save(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      await api.update(tool.name, { inputs });
      onSaved();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tool-inputs">
      {inputs.map((input, i) => (
        <div className="tool-inputs__row" key={input.name}>
          <span className="clp-num tool-inputs__name">{input.name}</span>
          <input
            className="clp-input tool-inputs__label" type="text" value={input.label}
            aria-label={`Label for ${input.name}`}
            onChange={(e) => setInputs((list) =>
              list.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
          />
          <label className="tool-inputs__toggle">
            <input
              type="checkbox" checked={input.optional === true}
              onChange={(e) => setInputs((list) =>
                list.map((x, j) => (j === i ? { ...x, optional: e.target.checked } : x)))}
            />
            <span>Optional</span>
          </label>
        </div>
      ))}

      <button
        className="clp-btn clp-btn--secondary clp-btn--sm" type="button"
        disabled={!changed || busy} onClick={() => void save()}
      >
        {busy ? 'Saving…' : 'Save changes'}
      </button>

      {/*
        * Write it again, under the same name (D-68).
        *
        * The fields above revise what the tool *says* it does. Its code could
        * not be revised at all, so the fix for a near-miss was a second tool
        * with a second name and the first one stayed on the list being not
        * quite right.
        */}
      <div className="tool-rewrite">
        <label className="clp-field">
          <span className="clp-field__label">Write it again</span>
          <textarea
            className="clp-input" rows={2} value={rewrite}
            placeholder="What should it do differently?"
            onChange={(e) => setRewrite(e.target.value)}
          />
        </label>
        <button
          className="clp-btn clp-btn--ghost clp-btn--sm" type="button"
          disabled={!rewrite.trim() || busy}
          onClick={() => void regenerate()}
        >
          Rewrite it
        </button>
      </div>
      {problem && <p className="clp-field__error">{problem}</p>}
    </div>
  );
}

export function ToolPage({ name }: { name: string }): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());

  if (loading) return <Loading />;
  if (error) return <Failed reason={error} />;

  const tool = data?.tools.find((t) => t.name === name);
  if (!tool) {
    return (
      <Failed reason={`There is no tool called "${name}". It may have been deleted.`} />
    );
  }

  async function remove(): Promise<void> {
    try {
      await api.remove(name);
    } catch (err) {
      // Navigating away from a delete that failed would report success by
      // implication — the tool is still there and the list will still show it.
      window.alert(err instanceof Error ? err.message : String(err));
      return;
    }
    go('tools');
  }

  return (
    <article className="tool-page">
      <header className="tool-page__head">
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => go('tools')}>
          ← All tools
        </button>
        <h2 className="tool-page__name">{tool.name}</h2>
        <span className="clp-badge clp-badge--soft" data-state={tool.language}>{tool.language}</span>
        <span className="clp-badge clp-badge--soft">produces {tool.produces}</span>
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm tool-page__remove"
          onClick={() => void remove()}>
          Delete
        </button>
      </header>

      <p className="tool-page__desc">{tool.description}</p>

      <section className="clp-card">
        <h3 className="clp-card__title">Run it</h3>
        {tool.inputs.length === 0
          ? <p className="muted">It takes no inputs.</p>
          : <ToolRunner key={JSON.stringify(tool.inputs)} tool={tool} />}
      </section>

      {tool.inputs.length > 0 && (
        <section className="clp-card">
          <h3 className="clp-card__title">What it asks for</h3>
          <p className="muted">
            Mark a field optional when the tool has a sensible default without it.
            The program reads its inputs by name, so names stay fixed.
          </p>
          <InputEditor tool={tool} onSaved={reload} />
        </section>
      )}

      <section className="clp-card">
        <h3 className="clp-card__title">What it does, in code</h3>
        {/* Shown rather than hidden: they are about to run it. */}
        <pre className="clp-code">{tool.code}</pre>
      </section>
    </article>
  );
}
