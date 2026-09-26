import { Workflow as WorkflowSchema, type Workflow, type Problem } from '@cleo/shared';
import { extractJson } from '../engines/local.js';
import type { EndpointBook } from '../mcp/endpoints.js';
import type { WorkflowBook } from './book.js';
import { authorBrief, createRequest, changeRequest, repairRequest, type BriefContext } from './author-brief.js';
import { normalizeDraft, describeChanges } from './author-normalize.js';

/**
 * The workflow author (workflow author spec §1): a prompt in, a checked draft
 * out, nothing saved and nothing run.
 *
 * The model gets the owner's words, the owner's own lists and, for a change,
 * the owner's workflow: never a run's output, never anything fetched. It has
 * no tools on either engine (§7). What it answers is mended where a mistake
 * has one right answer, checked exactly as a save would check it, and sent
 * back with its problems for up to three rounds. The draft goes to the
 * editor; the owner's Save is the only door to the book.
 */

export interface AuthorModel {
  readonly engine: 'claude' | 'local';
  ask(input: { system: string; user: string; signal: AbortSignal }): Promise<string>;
}

export interface ProposedEndpoint { name: string; url: string; description: string }

export interface DraftResult {
  /** Passes the same check a save runs. */
  ok: boolean;
  /** The draft, mended; the checked workflow (defaults filled) when ok. */
  workflow: unknown;
  problems: Problem[];
  assumptions: string[];
  /** GET endpoints to register when the owner saves. */
  endpoints: ProposedEndpoint[];
  /** For a change: what differs from the current workflow, in words. */
  changes: string[];
  rounds: number;
  engine: 'claude' | 'local';
}

export interface DraftRequest {
  prompt: string;
  /** The workflow to change, as the editor has it now; absent to make a new one. */
  current?: unknown;
  signal: AbortSignal;
  onStep?: (text: string) => void;
}

export class NoModelReady extends Error {
  constructor() {
    super('No model is ready to draft with: sign Claude in (`claude auth login`) or start ollama.');
    this.name = 'NoModelReady';
  }
}

export class DraftStopped extends Error {
  constructor() { super('Stopped.'); this.name = 'DraftStopped'; }
}

export interface AuthorDeps {
  /** The model to draft with now, or null when none is ready. */
  model: () => AuthorModel | null;
  book: Pick<WorkflowBook, 'check' | 'list' | 'get'>;
  endpoints: Pick<EndpointBook, 'list' | 'get'>;
  tools: () => { name: string; inputs: string[] }[];
  triggerText: (w: Workflow) => string;
}

export const MAX_ROUNDS = 3;
const MAX_PROPOSED = 5;
const ENDPOINT_NAME = /^[a-z][a-z0-9-]{1,39}$/;

type Answer = { workflow: unknown; assumptions: string[]; endpoints: unknown[] };

/** The first JSON object in the answer, as the author reads it; a bare workflow is taken as one. */
function readAnswer(text: string): Answer | null {
  const json = extractJson(text);
  if (json === null) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return null; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  const workflow = 'workflow' in o ? o['workflow'] : 'nodes' in o ? o : null;
  if (workflow === null) return null;
  return {
    workflow,
    assumptions: Array.isArray(o['assumptions']) ? o['assumptions'].filter((a): a is string => typeof a === 'string').map((a) => a.slice(0, 300)).slice(0, 12) : [],
    endpoints: Array.isArray(o['endpoints']) ? o['endpoints'] : [],
  };
}

const sameAddress = (a: string, b: string): boolean => {
  try { return new URL(a).href === new URL(b).href; } catch { return false; }
};

export class WorkflowAuthor {
  constructor(private readonly deps: AuthorDeps) {}

  private context(): BriefContext {
    return {
      endpoints: this.deps.endpoints.list().map((e) => ({ name: e.name, method: e.method, url: e.url, description: e.description })),
      tools: this.deps.tools(),
      workflows: this.deps.book.list().map((w) => ({
        name: w.name, description: w.description,
        inputs: (this.deps.book.get(w.name)?.workflow.inputs ?? []).map((i) => i.name),
      })),
    };
  }

  /** Proposals the draft may keep: GET, http(s), a valid name, used by an http node, not a registered name elsewhere. */
  private vet(raw: unknown[], workflow: unknown): { kept: ProposedEndpoint[]; problems: Problem[] } {
    const used = new Set<string>();
    const nodes = (workflow as { nodes?: unknown }).nodes;
    if (Array.isArray(nodes)) {
      for (const n of nodes) {
        const node = n as { kind?: unknown; params?: { endpoint?: unknown } };
        if (node.kind === 'http' && typeof node.params?.endpoint === 'string') used.add(node.params.endpoint);
      }
    }
    const kept: ProposedEndpoint[] = [];
    const problems: Problem[] = [];
    const refuse = (message: string): void => { problems.push({ node: null, field: 'endpoints', message }); };
    for (const item of raw.slice(0, MAX_PROPOSED)) {
      if (typeof item !== 'object' || item === null) continue;
      const e = item as Record<string, unknown>;
      const name = typeof e['name'] === 'string' ? e['name'].trim().toLowerCase() : '';
      const url = typeof e['url'] === 'string' ? e['url'].trim() : '';
      const method = typeof e['method'] === 'string' ? e['method'].toUpperCase() : 'GET';
      if (!used.has(name)) continue;
      if (method !== 'GET') { refuse(`Only reading endpoints (GET) can be proposed; "${name}" asked for ${method}.`); continue; }
      if (!ENDPOINT_NAME.test(name)) { refuse(`"${name}" is not an endpoint name: lowercase letters, digits and hyphens.`); continue; }
      let parsed: URL;
      try { parsed = new URL(url); } catch { refuse(`"${url}" is not an address, for the endpoint "${name}".`); continue; }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') { refuse(`The endpoint "${name}" must be an http or https address.`); continue; }
      const existing = this.deps.endpoints.get(name);
      if (existing) {
        if (!sameAddress(existing.url, url)) refuse(`There is already an endpoint called "${name}" at ${existing.url}; use it, or propose another name.`);
        continue;
      }
      if (kept.some((k) => k.name === name)) continue;
      kept.push({ name, url: parsed.href, description: typeof e['description'] === 'string' ? e['description'].slice(0, 200) : '' });
    }
    return { kept, problems };
  }

  /**
   * An http node's path or query value that its endpoint's address already
   * has, taken off (measured on qwen3): it proposed the whole songs.json
   * address and repeated its path on the node, which the check cannot see
   * and which would have called .../songs.json/v2/.../songs.json.
   */
  private trimToEndpoints(workflow: unknown, proposed: ProposedEndpoint[]): unknown {
    const nodes = (workflow as { nodes?: unknown }).nodes;
    if (!Array.isArray(nodes)) return workflow;
    return { ...(workflow as object), nodes: nodes.map((n) => {
      const node = n as { kind?: unknown; params?: Record<string, unknown> };
      if (node.kind !== 'http' || !node.params || typeof node.params['endpoint'] !== 'string') return n;
      const name = node.params['endpoint'];
      const address = proposed.find((e) => e.name === name)?.url ?? this.deps.endpoints.get(name)?.url;
      if (!address) return n;
      let url: URL;
      try { url = new URL(address); } catch { return n; }
      const params = { ...node.params };
      const path = params['path'];
      if (typeof path === 'string' && !path.includes('{{')) {
        const tail = `/${path.replace(/^\/+|\/+$/g, '')}`;
        if (tail !== '/' && url.pathname.replace(/\/+$/, '').endsWith(tail)) delete params['path'];
      }
      const query = params['query'];
      if (query && typeof query === 'object' && !Array.isArray(query)) {
        const kept = Object.fromEntries(Object.entries(query as Record<string, unknown>).filter(([k, v]) => url.searchParams.get(k) !== String(v)));
        if (Object.keys(kept).length === 0) delete params['query']; else params['query'] = kept;
      }
      return { ...node, params };
    }) };
  }

  /** A name nobody has, for a new workflow: the drafted one, or it with -2, -3… */
  private freeName(workflow: unknown): unknown {
    const w = workflow as { name?: unknown };
    if (typeof w !== 'object' || w === null || typeof w.name !== 'string') return workflow;
    const taken = new Set(this.deps.book.list().map((s) => s.name));
    if (!taken.has(w.name)) return workflow;
    for (let i = 2; ; i++) {
      const name = `${w.name.slice(0, 40 - String(i).length - 1)}-${i}`;
      if (!taken.has(name)) return { ...w, name };
    }
  }

  async draft(req: DraftRequest): Promise<DraftResult> {
    const model = this.deps.model();
    if (!model) throw new NoModelReady();
    const current = req.current === undefined ? null : WorkflowSchema.safeParse(req.current);
    const keepName = req.current !== undefined ? (req.current as { name?: unknown }).name : undefined;
    const system = authorBrief(this.context(), req.current === undefined ? 'create' : 'change');
    let user = req.current === undefined ? createRequest(req.prompt) : changeRequest(req.prompt, req.current);
    const step = (text: string): void => { req.onStep?.(text); };

    let last = null as DraftResult | null;
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      if (req.signal.aborted) throw new DraftStopped();
      step(round === 1
        ? `Asking ${model.engine === 'claude' ? 'Claude' : 'the local model'}`
        : `Fixing ${last?.problems.length ?? 0} problem${last?.problems.length === 1 ? '' : 's'} (round ${round} of ${MAX_ROUNDS})`);
      const text = await model.ask({ system, user, signal: req.signal });
      if (req.signal.aborted) throw new DraftStopped();

      const answer = readAnswer(text);
      if (!answer) {
        last = { ok: false, workflow: last?.workflow ?? null, problems: [{ node: null, field: null, message: 'The answer was not one JSON object.' }], assumptions: [], endpoints: [], changes: [], rounds: round, engine: model.engine };
        user = `${req.current === undefined ? createRequest(req.prompt) : changeRequest(req.prompt, req.current)}\n\nYour last answer was not one JSON object. Answer with one JSON object and nothing else.`;
        continue;
      }

      step('Checking it');
      let workflow = normalizeDraft(answer.workflow, typeof keepName === 'string' ? { name: keepName } : {});
      if (req.current === undefined) workflow = this.freeName(workflow);
      const endpoints = this.vet(answer.endpoints, workflow);
      workflow = this.trimToEndpoints(workflow, endpoints.kept);
      const checked = this.deps.book.check(workflow, { endpoints: endpoints.kept.map((e) => e.name) });
      const problems = [...endpoints.problems, ...(checked.ok ? [] : checked.problems)];

      if (problems.length === 0 && checked.ok) {
        const changes = current?.success ? describeChanges(current.data, checked.workflow, this.deps.triggerText) : [];
        return { ok: true, workflow: checked.workflow, problems: [], assumptions: answer.assumptions, endpoints: endpoints.kept, changes, rounds: round, engine: model.engine };
      }
      last = { ok: false, workflow, problems, assumptions: answer.assumptions, endpoints: endpoints.kept, changes: [], rounds: round, engine: model.engine };
      user = repairRequest(workflow, problems.map((p) => `${p.node ? `${p.node}${p.field ? ` · ${p.field}` : ''}: ` : ''}${p.message}`));
    }
    return last!;
  }
}
