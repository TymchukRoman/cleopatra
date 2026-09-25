import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { validateWorkflow, WORKFLOW_NAME, type Workflow, type Node, type NodeKind, type Port } from '@cleo/shared';
import {
  workflows as api, endpoints as endpointsApi, tools as toolsApi, WorkflowProblems, FieldErrors,
  type RunView, type WorkflowProblem,
} from '../api.js';
import { useActivities } from '../activity.js';
import { Icon } from '../design/icons.js';
import { IconAction, PageHead, Meta } from '../ui/controls.js';
import { Failed, Loading, useResource } from './shared.js';
import { go } from '../nav.js';
import { Canvas } from '../workflows/Canvas.js';
import { NodePanel, type FieldProblem } from '../workflows/NodePanel.js';
import { Outline } from '../workflows/Outline.js';
import { InputsForm } from '../workflows/InputsForm.js';
import { RunsDrawer } from '../workflows/RunsDrawer.js';
import { HistoryDrawer, type VersionView } from '../workflows/HistoryDrawer.js';
import { KIND_INFO, defaultParams, idFromLabel } from '../workflows/model.js';

/**
 * One workflow, on a canvas (spec §9.2–§9.5).
 *
 * The draft lives here; the canvas, the panel and the outline are three views
 * of it. Every change is validated on the client at once, and the server's
 * verdict on save is pinned to the same nodes.
 */

const KINDS: NodeKind[] = ['shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact', 'wait', 'repeat', 'if'];

function blank(name: string): Workflow {
  return validateWorkflow({ name, description: 'A new workflow.', nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
  ] }).workflow!;
}

/** Problems from the server or the client, grouped by node and by field. */
function group(problems: WorkflowProblem[]): { byNode: Record<string, string[]>; byField: Record<string, FieldProblem[]>; general: string[] } {
  const byNode: Record<string, string[]> = {}; const byField: Record<string, FieldProblem[]> = {}; const general: string[] = [];
  for (const p of problems) {
    if (!p.node) { general.push(p.message); continue; }
    (byNode[p.node] ??= []).push(p.message);
    (byField[p.node] ??= []).push({ field: p.field, message: p.message });
  }
  return { byNode, byField, general };
}

/** `kind name "Label" [optional] [= default] [[a|b]]`, one per line. Unparseable lines are dropped. */
export function parseInputs(text: string): Workflow['inputs'] {
  const out: Workflow['inputs'] = [];
  for (const line of text.split('\n')) {
    const m = /^(text|number|select|file)\s+([a-z][a-z0-9_]{0,39})\s+"([^"]{1,80})"(.*)$/.exec(line.trim());
    if (!m) continue;
    const kind = m[1] as 'text' | 'number' | 'select' | 'file';
    const name = m[2]!; const label = m[3]!; const rest = m[4] ?? '';
    const optional = /\boptional\b/.test(rest);
    const def = /=\s*(.+?)(\s+\[|$)/.exec(rest)?.[1]?.trim();
    const opts = /\[([^\]]+)\]/.exec(rest)?.[1]?.split('|').map((s) => s.trim()).filter(Boolean);
    out.push({ kind, name, label, ...(optional ? { optional } : {}), ...(def ? { default: def } : {}), ...(kind === 'select' && opts ? { options: opts } : {}) });
  }
  return out;
}

function showInputs(inputs: Workflow['inputs']): string {
  return inputs.map((i) => `${i.kind} ${i.name} "${i.label}"${i.optional ? ' optional' : ''}${i.default !== undefined ? ` = ${i.default}` : ''}${i.options ? ` [${i.options.join('|')}]` : ''}`).join('\n');
}

function readFile(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error(`Could not read ${f.name}.`));
    r.onload = () => { const s = String(r.result); resolve(s.slice(s.indexOf(',') + 1)); };
    r.readAsDataURL(f);
  });
}

export function WorkflowPage({ name, query: routeQuery = null }: { name: string; query?: string | null }): ReactElement {
  const [bare, inline] = name.split('?');
  const queryText = routeQuery ?? inline;
  const isNew = bare === 'new';
  const query = new URLSearchParams(queryText ?? '');
  const stored = useResource(() => (isNew ? Promise.resolve(null) : api.get(bare!)), [bare]);
  const catalog = useResource(async () => ({
    endpoints: (await endpointsApi.list()).endpoints.map((e) => e.name),
    tools: (await toolsApi.list()).tools.map((t) => t.name),
    templates: (await api.templates()).templates,
  }));

  const [draft, setDraft] = useState<Workflow | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [serverProblems, setServerProblems] = useState<WorkflowProblem[]>([]);
  const [showRun, setShowRun] = useState(query.get('run') === '1');
  const [showRuns, setShowRuns] = useState(query.get('runs') === '1');
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File>>({});
  const [fieldProblems, setFieldProblems] = useState<Record<string, string>>({});
  const [runs, setRuns] = useState<RunView[]>([]);
  const [runId, setRunId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [stopAfter, setStopAfter] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [versions, setVersions] = useState<VersionView[]>([]);
  const feed = useActivities();

  useEffect(() => {
    if (isNew) {
      const fromQuery = query.get('name');
      setDraft(blank(fromQuery && WORKFLOW_NAME.test(fromQuery) ? fromQuery : 'new-workflow'));
      return;
    }
    if (stored.data) setDraft(stored.data.workflow);
  }, [stored.data, isNew]);   // eslint-disable-line react-hooks/exhaustive-deps

  const live = useMemo(() => (draft ? validateWorkflow(draft) : null), [draft]);
  const problems = useMemo(() => group([...(live?.problems ?? []), ...serverProblems]), [live, serverProblems]);

  // The run in flight names its node (the gateway knows; a label can repeat),
  // and the activity feed nudges the poll so the canvas moves as it does.
  const running = feed.runningOfKind('workflow').find((a) => a.taskId === `workflow-run:${runId}`);
  const currentRun = runs.find((r) => r.id === runId) ?? null;
  const runningNodeId = currentRun?.status === 'running' ? currentRun.currentNode ?? null : null;
  const lastStep = running?.steps.at(-1)?.text ?? null;

  useEffect(() => {
    if (!runId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    const later = (ms: number): void => { timer = setTimeout(() => void tick(), ms); };
    const tick = async (): Promise<void> => {
      try {
        const { run } = await api.getRun(runId);
        if (!alive) return;
        failures = 0;
        setRuns((rs) => [run, ...rs.filter((r) => r.id !== run.id)]);
        // A parked run is decided elsewhere (Approvals, Telegram); keep looking, slowly.
        if (run.status === 'running') later(document.hidden ? 3_000 : 700);
        else if (run.status === 'awaiting-approval') later(3_000);
      } catch (err) {
        if (!alive) return;
        failures += 1;
        if (failures <= 5) later(1_000 * 2 ** failures);
        else setNote(`Lost track of the run: ${err instanceof Error ? err.message : String(err)}. Open Runs to look again.`);
      }
    };
    void tick();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [runId, lastStep]);

  // Edits that are not saved do not survive a reload or a closed tab; say so first.
  const dirty = Boolean(draft) && (isNew ? (draft?.nodes.length ?? 0) > 1 : Boolean(stored.data) && JSON.stringify(draft) !== JSON.stringify(stored.data?.workflow));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent): void => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function loadRuns(): Promise<void> {
    if (!draft || isNew) return;
    let list: RunView[];
    try { list = (await api.runs(draft.name)).runs; }
    catch (err) { setNote(`Could not load the runs: ${err instanceof Error ? err.message : String(err)}`); return; }
    setRuns(list);
    if (list[0]) setRunId(list[0].id);
  }
  useEffect(() => { if (showRuns) void loadRuns(); }, [showRuns]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (stored.error) return <section className="page"><Failed reason={stored.error} /></section>;
  if (catalog.error) return <section className="page"><Failed reason={catalog.error} /></section>;
  if (!draft || !catalog.data) return <section className="page"><Loading rows={6} /></section>;

  const change = (next: Workflow): void => { setDraft(next); setServerProblems([]); };
  const node = selected ? draft.nodes.find((n) => n.id === selected) ?? null : null;

  function addNode(kind: NodeKind): void {
    if (!draft) return;
    const taken = new Set(draft.nodes.map((n) => n.id));
    const id = idFromLabel(KIND_INFO[kind].label, taken);
    const last = draft.nodes.at(-1)!;
    const fresh = { id, kind, label: KIND_INFO[kind].label, position: { x: last.position.x + 260, y: last.position.y }, params: defaultParams(kind) } as Node;
    change({ ...draft, nodes: [...draft.nodes, fresh] });
    setSelected(id);
  }
  function connect(from: string, port: string, to: string): void {
    if (!draft || draft.edges.some((e) => e.from === from && e.port === port && e.to === to)) return;
    change({ ...draft, edges: [...draft.edges, { from, port: port as Port, to }] });
  }
  function disconnect(from: string, port: string, to: string): void {
    if (!draft) return;
    change({ ...draft, edges: draft.edges.filter((e) => !(e.from === from && e.port === port && e.to === to)) });
  }
  function removeNode(id: string): void {
    if (!draft) return;
    change({ ...draft, nodes: draft.nodes.filter((n) => n.id !== id), edges: draft.edges.filter((e) => e.from !== id && e.to !== id) });
    setSelected(null);
  }

  async function save(): Promise<void> {
    if (!draft) return;
    setSaving(true); setNote(null);
    try {
      const out = await api.put(draft.name, draft, isNew);
      setServerProblems([]);
      const nodes = out.approvals.map((a) => a.payload.node ?? '?');
      setNote(nodes.length > 0 ? `Saved. ${nodes.length} step${nodes.length === 1 ? '' : 's'} need${nodes.length === 1 ? 's' : ''} your approval: ${nodes.join(', ')}.` : 'Saved.');
      if (isNew) go('workflows', draft.name);
      else stored.reload();
    } catch (err) {
      if (err instanceof WorkflowProblems) { setServerProblems(err.problems); setNote(err.message); }
      else setNote(err instanceof Error ? err.message : String(err));
    } finally { setSaving(false); }
  }

  async function run(): Promise<void> {
    // One click, one run: a double-click must not start the host twice.
    if (!draft || starting) return;
    // A run uses the saved workflow; running it while the canvas shows
    // something else would report results for nodes that are not on screen.
    if (dirty) { setNote('Save your changes first: a run uses the saved workflow.'); return; }
    setStarting(true);
    setFieldProblems({});
    try {
      const args: Record<string, string> = { ...values };
      for (const [k, f] of Object.entries(files)) args[k] = await readFile(f);
      const { run: started } = await api.run(draft.name, args, stopAfter ? { stopAfter } : {});
      setRuns((rs) => [started, ...rs]); setRunId(started.id); setShowRun(false); setShowRuns(true); setStopAfter(null);
    } catch (err) {
      if (err instanceof FieldErrors) setFieldProblems(err.fields);
      else setNote(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  }

  /** n8n's "execute step": this node and what it needs, asking for inputs first when there are any. */
  function runUpTo(nodeId: string): void {
    if (!draft) return;
    if (dirty) { setNote('Save your changes first: a run uses the saved workflow.'); return; }
    setStopAfter(nodeId);
    if (draft.inputs.length > 0) setShowRun(true);
    else void runUpToNow(nodeId);
  }
  async function runUpToNow(nodeId: string): Promise<void> {
    if (!draft || starting) return;
    setStarting(true);
    try {
      const { run: started } = await api.run(draft.name, {}, { stopAfter: nodeId });
      setRuns((rs) => [started, ...rs]); setRunId(started.id); setShowRuns(true);
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false); setStopAfter(null);
    }
  }

  async function retryFrom(runId: string, nodeId: string): Promise<void> {
    try {
      const { run: started } = await api.rerun(runId, nodeId);
      setRuns((rs) => [started, ...rs]); setRunId(started.id);
    } catch (err) {
      setNote(`Could not run it again: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function openHistory(): Promise<void> {
    if (!draft || isNew) return;
    setShowHistory((s) => !s);
    try { setVersions((await api.versions(draft.name)).versions); }
    catch (err) { setNote(`Could not load the history: ${err instanceof Error ? err.message : String(err)}`); }
  }
  async function lookAt(version: number): Promise<void> {
    if (!draft) return;
    try {
      const found = await api.version(draft.name, version);
      if (!found.workflow) { setNote(`Version ${version} no longer validates, so it cannot be opened here.`); return; }
      change(found.workflow);
      setNote(`Showing version ${version}. Save to keep it; reload to go back to the current one.`);
    } catch (err) { setNote(err instanceof Error ? err.message : String(err)); }
  }
  async function restoreVersion(version: number): Promise<void> {
    if (!draft) return;
    if (!window.confirm(`Save version ${version} again as the newest? The current one stays in the history.`)) return;
    try {
      const out = await api.restore(draft.name, version);
      const asks = out.approvals.map((a) => a.payload.node ?? '?');
      setNote(`Restored version ${version} as version ${out.version}.${asks.length > 0 ? ` ${asks.join(', ')} need${asks.length === 1 ? 's' : ''} your approval again.` : ''}`);
      stored.reload();
      setVersions((await api.versions(draft.name)).versions);
    } catch (err) {
      if (err instanceof WorkflowProblems) setServerProblems(err.problems);
      setNote(err instanceof Error ? err.message : String(err));
    }
  }

  const grants = stored.data?.grants ?? { pending: [], refused: [] };
  const canRun = !isNew && Boolean(live?.ok) && grants.pending.length === 0 && grants.refused.length === 0;

  return (
    <section className="page wf-page">
      <div className="wf-page__bar">
        <PageHead title={draft.name} info="Nodes joined by edges. Click a node to set it up; drag from a gold dot to connect; the list on the left is the same graph for the keyboard.">
          {grants.pending.length > 0 && <Meta tone="warn">waiting for approval: {grants.pending.join(', ')}</Meta>}
          {grants.refused.length > 0 && <Meta tone="danger">refused: {grants.refused.join(', ')}</Meta>}
          <IconAction label="Run" icon={Icon.refresh({ size: 16 })} disabled={!canRun || starting} onSelect={() => (draft.inputs.length > 0 ? setShowRun(true) : void run())} />
          <IconAction label="Runs" icon={Icon.clock({ size: 16 })} onSelect={() => setShowRuns((s) => !s)} on={showRuns} />
          {!isNew && <IconAction label="History" icon={Icon.logs({ size: 16 })} onSelect={() => void openHistory()} on={showHistory} />}
          <button type="button" className="clp-btn clp-btn--secondary clp-btn--sm" disabled={saving || !live?.ok} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
        </PageHead>
        <div className="wf-palette" role="toolbar" aria-label="Add a node">
          {KINDS.map((k) => (
            <button key={k} type="button" className="clp-btn clp-btn--ghost clp-btn--sm" title={KIND_INFO[k].sentence} onClick={() => addNode(k)}>
              {Icon.plus({ size: 12 })} {KIND_INFO[k].label}
            </button>
          ))}
        </div>
        {isNew && draft.nodes.length === 1 && (
          <div className="wf-palette" aria-label="Start from a template">
            {catalog.data.templates.map((t) => (
              <button key={t.id} type="button" className="clp-btn clp-btn--secondary clp-btn--sm" title={t.about}
                      onClick={() => { const v = validateWorkflow({ ...(t.workflow as object), name: draft.name }); if (v.ok && v.workflow) change(v.workflow); }}>
                {t.title}
              </button>
            ))}
          </div>
        )}
        {note && <p className="clp-field__hint" role="status">{note}</p>}
        {problems.general.map((m) => <p key={m} className="clp-field__error">{m}</p>)}
      </div>

      <Outline workflow={draft} selected={selected} onSelect={setSelected} />
      <Canvas workflow={draft} problems={problems.byNode} results={currentRun?.nodes ?? {}} runningNode={runningNodeId}
              awaitingNode={currentRun?.awaitingNode ?? null} selected={selected} onSelect={setSelected} onChange={change} />
      {node ? (
        <NodePanel workflow={draft} node={node} problems={problems.byField[node.id] ?? []} endpoints={catalog.data.endpoints} tools={catalog.data.tools}
                   onChange={(next) => change({ ...draft, nodes: draft.nodes.map((n) => (n.id === next.id ? next : n)) })}
                   onConnect={(port, to) => connect(node.id, port, to)} onDisconnect={(port, to) => disconnect(node.id, port, to)} onDelete={() => removeNode(node.id)}
                   {...(canRun ? { onRunUntil: () => runUpTo(node.id) } : {})} />
      ) : (
        <aside className="wf-panel" aria-label="Nothing selected">
          <p className="wf-panel__sentence">Select a node to set it up. Inputs and the schedule live on Start.</p>
          <label className="clp-field"><span className="clp-field__label">Description</span>
            <input className="clp-input" value={draft.description} onChange={(e) => change({ ...draft, description: e.target.value })} /></label>
          <label className="clp-field"><span className="clp-field__label">Inputs</span>
            <textarea className="clp-input wf-mono" rows={4} aria-label="Inputs, one per line" defaultValue={showInputs(draft.inputs)}
                      onBlur={(e) => change({ ...draft, inputs: parseInputs(e.target.value) })} />
            <span className="clp-field__hint">One per line: <code>text prompt "Prompt"</code>, <code>number n "Count" optional = 5</code>, <code>select size "Size" [512|1024]</code>, <code>file f "A file"</code></span>
          </label>
          <label className="clp-field"><span className="clp-field__label">Wall clock (minutes)</span>
            <input className="clp-input" type="number" min={1} max={360} value={draft.limits.wallClockMinutes}
                   onChange={(e) => change({ ...draft, limits: { wallClockMinutes: Number(e.target.value) || 30 } })} /></label>
        </aside>
      )}

      {showRun && (
        <div className="wf-drawer" role="dialog" aria-label="Run with inputs">
          <InputsForm inputs={draft.inputs} values={values} files={files} problems={fieldProblems}
                      onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))} onFile={(n, f) => setFiles((s) => ({ ...s, [n]: f }))} />
          <div className="wf-drawer__head">
            <button type="button" className="clp-btn clp-btn--primary clp-btn--md" disabled={starting} onClick={() => void run()}>{starting ? 'Starting…' : stopAfter ? `Run up to ${stopAfter}` : 'Run'}</button>
            <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => { setShowRun(false); setStopAfter(null); }}>Cancel</button>
          </div>
        </div>
      )}
      {showRuns && (
        <RunsDrawer runs={runs} selected={currentRun} onSelect={setRunId}
                    onStop={(id) => void api.stop(id).then(() => loadRuns(), (err: unknown) => setNote(`Could not stop it: ${err instanceof Error ? err.message : String(err)}`))}
                    onOutput={async (id, n) => (await api.output(id, n)).output}
                    onRetryFrom={(id, n) => void retryFrom(id, n)} />
      )}
      {showHistory && (
        <HistoryDrawer versions={versions} current={stored.data?.version ?? null} onLook={(v) => void lookAt(v)} onRestore={(v) => void restoreVersion(v)} />
      )}
    </section>
  );
}
