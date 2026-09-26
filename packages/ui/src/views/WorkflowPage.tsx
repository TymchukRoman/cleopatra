import { useEffect, useMemo, useReducer, useRef, useState, type ReactElement } from 'react';
import { validateWorkflow, Workflow as WorkflowSchema, WORKFLOW_NAME, type Workflow, type Node, type NodeKind, type Port } from '@cleo/shared';
import {
  workflows as api, endpoints as endpointsApi, tools as toolsApi, library, WorkflowProblems, FieldErrors,
  type Artifact, type RunView, type WorkflowProblem, type DraftView,
} from '../api.js';
import { FilesMade } from '../workflows/FilesMade.js';
import { Modal } from '../ui/Modal.js';
import { useActivities } from '../activity.js';
import { Icon } from '../design/icons.js';
import { IconAction, PageHead, Meta, Tip } from '../ui/controls.js';
import { Failed, Loading, useResource } from './shared.js';
import { go } from '../nav.js';
import { Canvas } from '../workflows/Canvas.js';
import { NodePanel, type FieldProblem } from '../workflows/NodePanel.js';
import { Outline } from '../workflows/Outline.js';
import { InputsForm } from '../workflows/InputsForm.js';
import { RunsDrawer } from '../workflows/RunsDrawer.js';
import { HistoryDrawer, type VersionView } from '../workflows/HistoryDrawer.js';
import { AddNode } from '../workflows/AddNode.js';
import { addNodeAfter, freeName, autoLayout, duplicateNode, historyReducer, opensRuns, withResult, draftWorkflow, endpointsToRegister, type History, type HistoryAction } from '../workflows/model.js';
import { DraftComposer, DraftedNote } from '../workflows/Author.js';

/**
 * One workflow, on a canvas (spec §9.2–§9.5).
 *
 * The draft lives here; the canvas, the panel and the outline are three views
 * of it. Every change is validated on the client at once, and the server's
 * verdict on save is pinned to the same nodes.
 */


function blank(name: string): Workflow {
  return validateWorkflow({ name, description: 'A new workflow.', nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
  ] }).workflow!;
}

/** Problems from the server or the client, grouped by node and by field. */
/**
 * Problems by where they belong, each once: the gateway and the editor's own
 * check both find a broken result, and it was listed twice (D-151).
 */
export function groupProblems(problems: WorkflowProblem[]): { byNode: Record<string, string[]>; byField: Record<string, FieldProblem[]>; general: string[]; result: string[] } {
  const byNode: Record<string, string[]> = {}; const byField: Record<string, FieldProblem[]> = {}; const general: string[] = []; const result: string[] = [];
  const seen = new Set<string>();
  for (const p of problems) {
    const key = `${p.node ?? ''}|${p.field ?? ''}|${p.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!p.node && p.field === 'result') { result.push(p.message); continue; }
    if (!p.node) { general.push(p.message); continue; }
    (byNode[p.node] ??= []).push(p.message);
    (byField[p.node] ??= []).push({ field: p.field, message: p.message });
  }
  return { byNode, byField, general, result };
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

/** True when two drafts differ only in where their nodes sit. */
function movedOnly(a: Workflow | null, b: Workflow): boolean {
  if (!a || a.nodes.length !== b.nodes.length) return false;
  const strip = (w: Workflow): string => JSON.stringify({ ...w, nodes: w.nodes.map((n) => ({ ...n, position: null })) });
  return strip(a) === strip(b) && JSON.stringify(a.nodes.map((n) => n.position)) !== JSON.stringify(b.nodes.map((n) => n.position));
}

/** The draft as a file the owner keeps, shares, or feeds to `cleo workflow put`. */
function exportDraft(w: Workflow): void {
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(w, null, 2)}\n`], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${w.name}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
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
  // One that no longer validates still opens, with its problems marked, when
  // the schema takes it: the page said "fix it" and offered no way to (D-151).
  const stored = useResource(() => (isNew ? Promise.resolve(null) : api.get(bare!).catch((err: unknown) => {
    if (!(err instanceof WorkflowProblems)) throw err;
    const parsed = WorkflowSchema.safeParse(err.spec);
    if (!parsed.success) throw err;
    return { workflow: parsed.data, version: 0, source: 'ui', createdAt: '', updatedAt: '', grants: { pending: [], refused: [] }, trigger: '', lastRun: null, broken: err.problems };
  })), [bare]);
  const catalog = useResource(async () => ({
    endpoints: (await endpointsApi.list()).endpoints.map((e) => e.name),
    tools: (await toolsApi.list()).tools.map((t) => t.name),
    templates: (await api.templates()).templates,
    workflows: (await api.list()).workflows.map((w) => ({ name: w.name, outputTrusted: w.outputTrusted ?? false })),
  }));

  // The draft with its undo history (round 2). Loading resets it; every edit
  // pushes a step, except the rest of one drag, which replaces the present.
  const [hist, dispatchHist] = useReducer(
    (h: History<Workflow | null>, a: HistoryAction<Workflow | null>) => historyReducer(h, a),
    { past: [], present: null, future: [] },
  );
  const draft = hist.present;
  const setDraft = (w: Workflow | null): void => dispatchHist({ type: 'reset', value: w });
  const lastMove = useRef(0);
  const [selected, setSelected] = useState<string | null>(null);
  const draftRef = useRef(draft); draftRef.current = draft;
  const selectedRef = useRef(selected); selectedRef.current = selected;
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
  // What the workflow author drafted (D-151), and whether its box is open.
  const [drafted, setDrafted] = useState<DraftView | null>(null);
  // The endpoints drafts proposed, kept apart from the note: dismissing the
  // note must not lose what Save is to register (review, 2026-09-26).
  const [proposals, setProposals] = useState<NonNullable<DraftView['result']>['endpoints']>([]);
  const propose = (d: DraftView): void => {
    const add = d.result?.endpoints ?? [];
    setProposals((ps) => [...add, ...ps.filter((p) => !add.some((a) => a.name === p.name))]);
  };
  const [composing, setComposing] = useState(false);
  /*
   * A change asked for and not yet looked at (round 3): Change with AI is a
   * modal now, and closing it while Cleo drafts leaves the draft going on
   * the server. The page watches for it and opens the box again when it is
   * ready.
   */
  const [changePending, setChangePending] = useState(false);
  const draftId = query.get('draft');
  const [versions, setVersions] = useState<VersionView[]>([]);
  const feed = useActivities();

  useEffect(() => {
    if (isNew) {
      const fromQuery = query.get('name');
      setDraft(blank(fromQuery && WORKFLOW_NAME.test(fromQuery) ? fromQuery : 'new-workflow'));
      return;
    }
    if (stored.data) {
      setDraft(stored.data.workflow);
      const broken = 'broken' in stored.data ? stored.data.broken : null;
      if (broken) { setServerProblems(broken); setNote('This workflow no longer validates. Fix what is marked, by hand or with Change with AI, and save it again.'); }
      // A run still going, started from a terminal or a schedule, is shown as it goes.
      if (opensRuns(query.get('runs'), stored.data.lastRun)) setShowRuns(true);
    }
  }, [stored.data, isNew]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Calls are judged by what the gateway says each workflow can return; the
  // save is checked again there with each call's own arguments.
  const trustedOutputs = useMemo(() => new Set((catalog.data?.workflows ?? []).filter((w) => w.outputTrusted).map((w) => w.name)), [catalog.data]);
  const live = useMemo(() => (draft ? validateWorkflow(draft, { childOutputTrusted: (n, filled) => filled.size === 0 && trustedOutputs.has(n) }) : null), [draft, trustedOutputs]);
  const problems = useMemo(() => groupProblems([...(live?.problems ?? []), ...serverProblems]), [live, serverProblems]);

  // The run in flight names its node (the gateway knows; a label can repeat),
  // and the activity feed nudges the poll so the canvas moves as it does.
  const running = feed.runningOfKind('workflow').find((a) => a.taskId === `workflow-run:${runId}`);
  const currentRun = runs.find((r) => r.id === runId) ?? null;

  /*
   * What it saved to the Library (owner report, round 3), listed while it has
   * a node that saves there, and read again when a run ends.
   */
  const keeps = draft?.nodes.some((n) => n.kind === 'artifact') ?? false;
  const [saved, setSaved] = useState<Artifact[] | null>(null);
  const runKey = `${currentRun?.id ?? ''}:${currentRun?.status ?? ''}`;
  useEffect(() => {
    if (isNew || !keeps) { setSaved(null); return; }
    let alive = true;
    void api.files(bare!).then(({ files: found }) => { if (alive) setSaved(found); }, () => {});
    return () => { alive = false; };
  }, [bare, isNew, keeps, runKey]);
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

  // Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) walk the history; Ctrl+D duplicates the
  // selected node. Never while typing in a field, where they mean the field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); dispatchHist({ type: 'undo' }); }
      else if ((key === 'z' && e.shiftKey) || key === 'y') { e.preventDefault(); dispatchHist({ type: 'redo' }); }
      else if (key === 'd' && selectedRef.current && draftRef.current) {
        const out = duplicateNode(draftRef.current, selectedRef.current);
        if (out) { e.preventDefault(); dispatchHist({ type: 'push', value: out.workflow }); setSelected(out.id); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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

  // A change still being drafted, or drafted and not yet looked at, reopens
  // its box (owner report, round 3): a refresh closed it while the draft
  // went on without it.
  useEffect(() => {
    if (isNew) return;
    let alive = true;
    void api.drafts.latest(bare).then(({ draft: found }) => { if (alive && found) setComposing(true); }, () => {});
    return () => { alive = false; };
  }, [bare, isNew]);

  useEffect(() => {
    if (composing || !changePending || isNew) return;
    let alive = true;
    const look = (): void => {
      void api.drafts.latest(bare).then(({ draft: found }) => {
        if (!alive) return;
        if (!found) setChangePending(false);
        else if (found.status === 'ready') setComposing(true);
      }, () => {});
    };
    const timer = setInterval(look, 3_000);
    return () => { alive = false; clearInterval(timer); };
  }, [composing, changePending, isNew, bare]);

  // A new workflow drafted from a prompt (D-151) opens here, unsaved.
  useEffect(() => {
    if (!isNew || !draftId) return;
    let alive = true;
    void api.drafts.get(draftId).then(({ draft: d }) => {
      if (!alive) return;
      if (d.status !== 'ready') { setNote(d.error ?? 'That draft is not ready.'); return; }
      const { workflow } = draftWorkflow(d.result);
      setDrafted(d);
      propose(d);
      if (workflow) dispatchHist({ type: 'reset', value: workflow });
      else setNote('The draft did not come out as a workflow the canvas can show; what went wrong is listed below.');
    }, (err: unknown) => { if (alive) setNote(err instanceof Error ? err.message : String(err)); });
    return () => { alive = false; };
  }, [draftId, isNew]);

  if (stored.error) return <section className="page"><Failed reason={stored.error} /></section>;
  if (catalog.error) return <section className="page"><Failed reason={catalog.error} /></section>;
  if (!draft || !catalog.data) return <section className="page"><Loading rows={6} /></section>;

  const change = (next: Workflow): void => {
    // A drag reports every frame; within 600 ms of the last move it is the
    // same gesture, and one gesture is one undo step.
    const moveOnly = movedOnly(draft, next);
    const t = Date.now();
    dispatchHist({ type: moveOnly && t - lastMove.current < 600 ? 'replace' : 'push', value: next });
    lastMove.current = moveOnly ? t : 0;
    setServerProblems([]);
  };
  const node = selected ? draft.nodes.find((n) => n.id === selected) ?? null : null;
  // Endpoints a draft proposes: offered in the node panel now, registered by Save.
  const registered = catalog.data.endpoints;
  const proposed = proposals.filter((e) => !registered.includes(e.name));

  /**
   * A template, as a new workflow: its own name unless the owner typed one
   * (or one of that name exists, then -2, -3…), and the endpoints it calls
   * proposed for Save to register, as a draft's are (round 3).
   */
  function startFrom(t: NonNullable<typeof catalog.data>['templates'][number]): void {
    if (!draft) return;
    const taken = new Set(catalog.data?.workflows.map((w) => w.name) ?? []);
    const stem = draft.name === 'new-workflow' ? (t.workflow as { name: string }).name : draft.name;
    const name = freeName(stem, taken);
    const v = validateWorkflow({ ...(t.workflow as object), name });
    if (!v.ok || !v.workflow) { setNote(`That template does not validate: ${v.problems[0]?.message ?? 'unknown'}`); return; }
    change(v.workflow);
    const brought = t.endpoints ?? [];
    setProposals(brought);
    setNote(`Started from "${t.title}". ${t.about}${brought.length ? ` It reads from ${brought.map((e) => e.name).join(', ')}, registered when you save.` : ''}`);
  }

  /** A change drafted from a prompt lands as one step the owner can undo. */
  function applyChange(d: DraftView): void {
    const { workflow } = draftWorkflow(d.result);
    setDrafted(d);
    propose(d);
    setComposing(false);
    setChangePending(false);
    if (!workflow) { setNote('The draft did not come out as a workflow the canvas can show; what went wrong is listed below.'); return; }
    change(workflow);
    setSelected(null);
    setNote(null);
  }

  /*
   * Picking a node, or the empty canvas, asks for its settings (round 3): the
   * runs or the history make way, and Runs brings them back with the node
   * marked.
   */
  function pick(id: string | null): void {
    setSelected(id);
    setShowRuns(false);
    setShowHistory(false);
  }
  function addNode(kind: NodeKind, label: string): void {
    if (!draft) return;
    const { workflow, id } = addNodeAfter(draft, kind, label, selected);
    change(workflow);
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
      // What a draft proposed is registered first, and only what a node uses;
      // one a failed Save already registered at the same address is skipped.
      if (proposals.length > 0) {
        const plan = endpointsToRegister(proposals, (await endpointsApi.list()).endpoints, draft.nodes);
        if (plan.problem) throw new Error(plan.problem);
        for (const e of plan.add) await endpointsApi.add({ name: e.name, url: e.url, method: 'GET', description: e.description });
        if (plan.add.length > 0) catalog.reload();
      }
      const out = await api.put(draft.name, draft, isNew);
      // Saved from a draft: it leaves the list of those being made (round 3).
      if (isNew && draftId) void api.drafts.dismiss(draftId).catch(() => {});
      setDrafted(null);
      setProposals([]);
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
      setRuns((rs) => [started, ...rs]); setRunId(started.id); setShowRun(false); setShowHistory(false); setShowRuns(true); setStopAfter(null);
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
      setRuns((rs) => [started, ...rs]); setRunId(started.id); setShowHistory(false); setShowRuns(true);
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false); setStopAfter(null);
    }
  }

  /**
   * A workflow file into this one (round 2). Kept under this page's name, so
   * importing never replaces some other workflow; checked against the schema
   * only, so a draft with graph problems arrives and shows them on the canvas.
   */
  async function importFile(f: File): Promise<void> {
    if (!draft) return;
    let raw: unknown;
    try { raw = JSON.parse(await f.text()); } catch { setNote(`${f.name} is not JSON.`); return; }
    const parsed = WorkflowSchema.safeParse({ ...(raw as object), name: draft.name });
    if (!parsed.success) { setNote(`${f.name} is not a workflow: ${parsed.error.issues[0]?.message ?? 'it could not be read'}.`); return; }
    change(parsed.data);
    setNote(`Imported ${f.name} into ${draft.name}. Save to keep it.`);
  }

  function duplicateSelected(): void {
    if (!draft || !selected) return;
    const out = duplicateNode(draft, selected);
    if (out) { change(out.workflow); setSelected(out.id); }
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
    setShowRuns(false);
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
          <IconAction label="Run" icon={Icon.run({ size: 16 })} disabled={!canRun || starting} onSelect={() => (draft.inputs.length > 0 ? setShowRun(true) : void run())} />
          <IconAction label={changePending && !composing ? 'Change with AI (drafting)' : 'Change with AI'} icon={Icon.wand({ size: 16 })} onSelect={() => setComposing((s) => !s)} on={composing || changePending} />
          <IconAction label="Runs" icon={Icon.clock({ size: 16 })} onSelect={() => { setShowHistory(false); setShowRuns((s) => !s); }} on={showRuns} />
          {!isNew && <IconAction label="History" icon={Icon.logs({ size: 16 })} onSelect={() => void openHistory()} on={showHistory} />}
          <button type="button" className="clp-btn clp-btn--secondary clp-btn--sm" disabled={saving || !live?.ok} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
        </PageHead>
        {/* One row above the canvas (owner report, 2026-09-26): adding a node
            moved to the side, beside the list it adds to. */}
        <div className="wf-toolbar" role="toolbar" aria-label="Edit">
          {/* Icons, each with its name as a tooltip (owner report, round 3). */}
          <IconAction label="Undo (Ctrl+Z)" icon={Icon.undo({ size: 16 })} below disabled={hist.past.length === 0} onSelect={() => dispatchHist({ type: 'undo' })} />
          <IconAction label="Redo (Ctrl+Shift+Z)" icon={Icon.redo({ size: 16 })} below disabled={hist.future.length === 0} onSelect={() => dispatchHist({ type: 'redo' })} />
          <span className="wf-toolbar__rule" aria-hidden="true" />
          <IconAction label="Arrange in columns from Start" icon={Icon.arrange({ size: 16 })} below onSelect={() => change(autoLayout(draft))} />
          <IconAction label="Duplicate the selected node (Ctrl+D)" icon={Icon.copy({ size: 16 })} below disabled={!selected || selected === draft.nodes.find((n) => n.kind === 'start')?.id} onSelect={duplicateSelected} />
          <span className="wf-toolbar__rule" aria-hidden="true" />
          <IconAction label="Export as a JSON file" icon={Icon.download({ size: 16 })} below onSelect={() => exportDraft(draft)} />
          <Tip label="Import a workflow file" below>
            <label className="clp-iconbtn clp-iconbtn--sm clp-iconbtn--ghost row-act wf-import">
              {Icon.upload({ size: 16 })}
              <input type="file" accept=".json,application/json" className="wf-import__file" aria-label="Import a workflow file"
                     onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />
            </label>
          </Tip>
          {isNew && draft.nodes.length === 1 && (
            <label className="wf-toolbar__templates">
              <span className="wf-toolbar__label">Start from</span>
              {/* A list, not a row of buttons: there are eight (round 3). */}
              <select className="clp-input clp-input--sm" aria-label="Start from a template" value=""
                      onChange={(e) => { const t = catalog.data?.templates.find((x) => x.id === e.target.value); if (t) startFrom(t); }}>
                <option value="">a template…</option>
                {catalog.data.templates.map((t) => <option key={t.id} value={t.id} title={t.about}>{t.title}</option>)}
              </select>
            </label>
          )}
        </div>
        {note && <p className="clp-field__hint" role="status">{note}</p>}
        {drafted && <DraftedNote draft={drafted} onDismiss={() => setDrafted(null)} />}
        {problems.general.map((m) => <p key={m} className="clp-field__error">{m}</p>)}
      </div>

      <div className="wf-work">
      <aside className="wf-side" aria-label="Nodes">
        <div className="wf-side__group">
          <h3 className="wf-side__head">Add a node</h3>
          <AddNode afterLabel={node && node.kind !== 'start' ? node.label : node ? 'Start' : null} onAdd={addNode} />
        </div>
        <div className="wf-side__group">
          <h3 className="wf-side__head">In this workflow</h3>
          <Outline workflow={draft} selected={selected} onSelect={pick} />
        </div>
        {saved && (
          <div className="wf-side__group">
            <h3 className="wf-side__head">Saved to the Library{saved.length > 0 ? ` · ${saved.length}` : ''}</h3>
            <FilesMade files={saved}
                       onOpen={(f) => void library.open({ path: f.path, source: f.source })
                         .catch((err: unknown) => setNote(`Could not open it: ${err instanceof Error ? err.message : String(err)}`))} />
          </div>
        )}
      </aside>
      <Canvas workflow={draft} problems={problems.byNode} results={currentRun?.nodes ?? {}} runningNode={runningNodeId}
              awaitingNode={currentRun?.awaitingNode ?? null} selected={selected} onSelect={pick} onChange={change} />
      {/* The right-hand column: the runs, the history, or a node's settings (round 3). */}
      {showRuns ? (
        <RunsDrawer runs={runs} selected={currentRun} onSelect={setRunId} focus={selected} onClose={() => setShowRuns(false)}
                    onStop={(id) => void api.stop(id).then(() => loadRuns(), (err: unknown) => setNote(`Could not stop it: ${err instanceof Error ? err.message : String(err)}`))}
                    onOutput={async (id, n) => (await api.output(id, n)).output}
                    onRetryFrom={(id, n) => void retryFrom(id, n)} />
      ) : showHistory ? (
        <HistoryDrawer versions={versions} current={stored.data?.version ?? null} onLook={(v) => void lookAt(v)} onRestore={(v) => void restoreVersion(v)}
                       onClose={() => setShowHistory(false)} />
      ) : node ? (
        <NodePanel workflow={draft} node={node} problems={problems.byField[node.id] ?? []} endpoints={[...catalog.data.endpoints, ...proposed.map((e) => e.name)]} tools={catalog.data.tools}
                   workflows={catalog.data.workflows.map((w) => w.name)}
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
                   onChange={(e) => change({ ...draft, limits: { ...draft.limits, wallClockMinutes: Number(e.target.value) || 30 } })} /></label>
          <label className="clp-field"><span className="clp-field__label">Nodes at once</span>
            <select className="clp-input" value={draft.limits.concurrency ?? 1} aria-label="Nodes at once"
                    onChange={(e) => change({ ...draft, limits: { ...draft.limits, concurrency: Number(e.target.value) } })}>
              <option value={1}>One at a time</option>
              {[2, 3, 4].map((n) => <option key={n} value={n}>{`Up to ${n}, when they do not depend on each other`}</option>)}
            </select>
          </label>
          <label className="clp-field"><span className="clp-field__label">Result</span>
            <textarea className="clp-input wf-mono" rows={3} aria-label="Result" value={draft.result ?? ''} placeholder="{{ nodes.read.output }}"
                      aria-invalid={problems.result.length > 0 || undefined}
                      onChange={(e) => change(withResult(draft, e.target.value))} />
            {problems.result.map((m) => <span key={m} className="clp-field__error">{m}</span>)}
            <span className="clp-field__hint">What it hands back: to a workflow that runs it, to a scheduled run, to <code>cleo run</code>. Empty, it is the last node that said something.</span>
          </label>
        </aside>
      )}
      </div>

      {/* Tasks that interrupt the page are modals (owner report, round 3). */}
      {showRun && (
        <Modal title="Run with inputs" onClose={() => { setShowRun(false); setStopAfter(null); }}>
          <div className="wf-run-form">
            <InputsForm inputs={draft.inputs} values={values} files={files} problems={fieldProblems}
                        onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))} onFile={(n, f) => setFiles((s) => ({ ...s, [n]: f }))} />
            <div className="wf-run-form__acts">
              <button type="button" className="clp-btn clp-btn--ghost clp-btn--md" onClick={() => { setShowRun(false); setStopAfter(null); }}>Cancel</button>
              <button type="button" className="clp-btn clp-btn--primary clp-btn--md" disabled={starting} onClick={() => void run()}>{starting ? 'Starting…' : stopAfter ? `Run up to ${stopAfter}` : 'Run'}</button>
            </div>
          </div>
        </Modal>
      )}
      {composing && (
        <Modal title="Change with AI" size="lg" onClose={() => setComposing(false)}>
          <DraftComposer mode="change" name={draft.name} spec={() => draftRef.current} onReady={applyChange}
                         onStarted={() => setChangePending(true)} onClose={() => setComposing(false)} />
        </Modal>
      )}
    </section>
  );
}
