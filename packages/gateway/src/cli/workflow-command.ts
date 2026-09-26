import { readFileSync } from 'node:fs';
import { WORKFLOW_NAME, resultText, type Workflow, type WorkflowRun, type Problem } from '@cleo/shared';

/**
 * `cleo run <workflow>` and `cleo workflow …` (D-149, spec §6).
 *
 * Everything goes through the running gateway, so a run started here lands in
 * the same ledger, cards and approvals as one started from the screen.
 */

export interface ClientLike { request<T>(method: string, path: string, body?: unknown): Promise<T> }
export interface Io { print: (text: string) => void; warn: (text: string) => void; sleep: (ms: number) => Promise<void> }

export interface RunArgs { name: string; args: Record<string, string>; json: boolean; noWait: boolean }

/** `cleo run <name> --input value --other=value [--json] [--no-wait]`. */
export function parseRunArgs(argv: string[]): RunArgs {
  const [name = '', ...rest] = argv;
  const out: RunArgs = { name, args: {}, json: false, noWait: false };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i]!;
    if (a === '--json') { out.json = true; continue; }
    if (a === '--no-wait') { out.noWait = true; continue; }
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > 0) { out.args[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const value = rest[i + 1];
    if (value !== undefined && !value.startsWith('--')) { out.args[a.slice(2)] = value; i += 1; }
    else out.args[a.slice(2)] = '';
  }
  return out;
}

/** A first word shaped like a name, followed by nothing or by --flags: a workflow, not a prompt. */
export function looksLikeWorkflowName(argv: string[]): boolean {
  const [first, ...rest] = argv;
  if (!first || !WORKFLOW_NAME.test(first)) return false;
  return rest.length === 0 || rest[0]!.startsWith('--');
}

const EXIT = { done: 0, failed: 3, blocked: 3, stopped: 3, awaiting: 4, usage: 2 } as const;

/** What a refusal carried, whoever threw it. */
function refusal(err: unknown): { message: string; status: number | null; fields: Record<string, string> | null; problems: Problem[] | null } {
  const e = err as { message?: string; status?: number; fields?: Record<string, string>; problems?: Problem[] };
  return {
    message: err instanceof Error ? err.message : String(err),
    status: typeof e.status === 'number' ? e.status : null,
    fields: e.fields ?? null,
    problems: e.problems ?? null,
  };
}

function say(io: Io, run: WorkflowRun, seen: Set<string>): void {
  for (const [id, r] of Object.entries(run.nodes)) {
    if (seen.has(id)) continue;
    seen.add(id);
    const state = r.skipped ? 'skipped' : r.ok ? 'done' : 'failed';
    const took = r.startedAt && r.endedAt ? ` · ${((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 1000).toFixed(1)}s` : '';
    io.print(`▸ ${id} · ${state}${took}${r.error ? ` · ${r.error}` : ''}`);
  }
}

export async function runWorkflow(client: ClientLike, parsed: RunArgs, io: Io): Promise<number> {
  let stored: { workflow?: Workflow };
  try {
    stored = await client.request('GET', `/api/workflows/${parsed.name}`);
  } catch (err) {
    const r = refusal(err);
    if (r.status === 404) { io.warn(`No workflow called "${parsed.name}". \`cleo workflow list\` shows what there is.`); return EXIT.usage; }
    io.warn(r.message); return 1;
  }

  // A file input is given as a path here and travels as base64, the way the
  // browser sends it; the gateway never takes a path off the wire (§1.2).
  const args = { ...parsed.args };
  for (const input of stored.workflow?.inputs ?? []) {
    const path = args[input.name];
    if (input.kind !== 'file' || path === undefined || path === '') continue;
    try { args[input.name] = readFileSync(path).toString('base64'); }
    catch (err) { io.warn(`Could not read the file for --${input.name}: ${err instanceof Error ? err.message : String(err)}`); return EXIT.usage; }
  }

  let started: { run: WorkflowRun };
  try {
    started = await client.request('POST', `/api/workflows/${parsed.name}/run`, { args, trigger: 'cli' });
  } catch (err) {
    const r = refusal(err);
    if (r.fields) {
      io.warn(r.message);
      for (const [field, message] of Object.entries(r.fields)) io.warn(`  --${field}   ${message}`);
      return EXIT.usage;
    }
    io.warn(r.message); return 1;
  }

  const seen = new Set<string>();
  let run = started.run;
  // With --json, what goes out is the run and nothing else, so it can be piped.
  if (!parsed.json) io.print(`Running ${parsed.name} — run ${run.id}`);
  for (;;) {
    run = (await client.request<{ run: WorkflowRun }>('GET', `/api/workflow-runs/${run.id}`)).run;
    if (!parsed.json) say(io, run, seen);
    if (run.status === 'awaiting-approval') {
      if (parsed.noWait) {
        io.warn(`Waiting for your approval on "${run.awaitingNode}" (approval ${run.awaitingApprovalId}). Decide it on the Approvals screen or in chat.`);
        return EXIT.awaiting;
      }
      io.warn(`Waiting for your approval on "${run.awaitingNode}" — decide it on the Approvals screen or in chat.`);
      await io.sleep(2_000); continue;
    }
    if (run.status === 'running') { await io.sleep(500); continue; }
    break;
  }
  if (parsed.json) {
    io.print(JSON.stringify(run, null, 2));
    return run.status === 'done' ? EXIT.done : run.status === 'failed' || run.status === 'blocked' || run.status === 'stopped' ? EXIT[run.status] : 3;
  }
  if (run.status === 'done') {
    // A step that failed and was carried past still leaves the run done; say so.
    const failed = Object.entries(run.nodes).filter(([, r]) => !r.ok && !r.skipped).map(([id]) => id);
    io.print(failed.length === 0 ? '✓ done' : `✓ done, but ${failed.length} step${failed.length === 1 ? '' : 's'} failed and it carried on: ${failed.join(', ')}`);
    // What it handed back: its result, or the last node that said something.
    const result = Array.isArray(stored.workflow?.nodes) ? resultText(run, stored.workflow).trimEnd() : '';
    if (result) io.print(result);
    return EXIT.done;
  }
  io.warn(`✗ ${run.status}${run.error ? ` — ${run.error}` : ''}`);
  return run.status === 'failed' || run.status === 'blocked' || run.status === 'stopped' ? EXIT[run.status] : 3;
}

function readSpec(path: string, io: Io): unknown | null {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (err) { io.warn(`Could not read ${path}: ${err instanceof Error ? err.message : String(err)}`); return null; }
}

function printProblems(io: Io, problems: Problem[]): void {
  for (const p of problems) io.warn(`  ${p.node ?? '-'}${p.field ? ` · ${p.field}` : ''}: ${p.message}`);
}

export function workflowUsage(io: Io): number {
  io.warn(`cleo workflow list                 what there is
cleo workflow show <name>          the spec and its state
cleo workflow put <file.json>      save (create or replace); reports problems by node
cleo workflow validate <file.json> check without saving
cleo workflow rm <name>            delete it, its runs and its schedule
cleo workflow runs <name> [--last N]
cleo workflow versions <name>      the saves kept, newest first
cleo workflow restore <name> <n>   save version n again as the newest
cleo workflow schema               the JSON schema, for authoring`);
  return EXIT.usage;
}

export async function workflowCommand(argv: string[], client: ClientLike, io: Io): Promise<number> {
  const [verb, target] = argv;
  try {
    switch (verb) {
      case 'list': {
        const { workflows } = await client.request<{ workflows: { name: string; description: string; trigger: string; inputs: number; grants: { pending: string[]; refused: string[] }; lastRun: { status: string; startedAt: string } | null }[] }>('GET', '/api/workflows');
        if (workflows.length === 0) { io.print('No workflows yet. `cleo workflow put <file.json>` makes one.'); return 0; }
        for (const w of workflows) {
          const state = w.grants.pending.length ? ` · waiting for approval: ${w.grants.pending.join(', ')}` : w.grants.refused.length ? ` · refused: ${w.grants.refused.join(', ')}` : '';
          io.print(`${w.name.padEnd(24)} ${w.trigger.padEnd(28)} ${w.inputs} input${w.inputs === 1 ? '' : 's'}${w.lastRun ? ` · last ${w.lastRun.status} ${w.lastRun.startedAt}` : ''}${state}`);
          io.print(`  ${w.description}`);
        }
        return 0;
      }
      case 'show': {
        if (!target) return workflowUsage(io);
        io.print(JSON.stringify(await client.request('GET', `/api/workflows/${target}`), null, 2));
        return 0;
      }
      case 'schema': {
        io.print(JSON.stringify((await client.request<{ schema: unknown }>('GET', '/api/workflows/schema')).schema, null, 2));
        return 0;
      }
      case 'validate': {
        if (!target) return workflowUsage(io);
        const spec = readSpec(target, io); if (spec === null) return 1;
        const { problems } = await client.request<{ problems: Problem[] }>('POST', '/api/workflows/validate', { spec });
        if (problems.length === 0) { io.print('✓ valid'); return 0; }
        printProblems(io, problems); return 1;
      }
      case 'put': {
        if (!target) return workflowUsage(io);
        const spec = readSpec(target, io) as { name?: unknown } | null; if (spec === null) return 1;
        if (typeof spec.name !== 'string') { io.warn('The spec needs a "name".'); return 1; }
        try {
          const out = await client.request<{ version: number; approvals: { payload: { node?: string } }[] }>('PUT', `/api/workflows/${spec.name}`, { spec, source: 'cli' });
          io.print(`✓ saved ${spec.name} (version ${out.version})`);
          const nodes = out.approvals.map((a) => a.payload.node ?? '?');
          if (nodes.length > 0) io.print(`${nodes.length} step${nodes.length === 1 ? '' : 's'} need${nodes.length === 1 ? 's' : ''} your approval: ${nodes.join(', ')} — decide on the Approvals screen or in chat.`);
          return 0;
        } catch (err) {
          const r = refusal(err);
          if (r.problems) { io.warn(r.message); printProblems(io, r.problems); return 1; }
          throw err;
        }
      }
      case 'rm': {
        if (!target) return workflowUsage(io);
        await client.request('DELETE', `/api/workflows/${target}`);
        io.print(`✓ removed ${target}`); return 0;
      }
      case 'runs': {
        if (!target) return workflowUsage(io);
        const at = argv.indexOf('--last');
        const last = at >= 0 ? Number(argv[at + 1]) || 10 : 10;
        const { runs } = await client.request<{ runs: WorkflowRun[] }>('GET', `/api/workflows/${target}/runs`);
        for (const r of runs.slice(0, last)) io.print(`${r.startedAt}  ${r.status.padEnd(18)} ${r.id}${r.error ? `  ${r.error}` : ''}`);
        return 0;
      }
      case 'versions': {
        if (!target) return workflowUsage(io);
        const { versions } = await client.request<{ versions: { version: number; source: string; savedAt: string }[] }>('GET', `/api/workflows/${target}/versions`);
        for (const v of versions) io.print(`v${String(v.version).padEnd(4)} ${v.savedAt}  from ${v.source}`);
        return 0;
      }
      case 'restore': {
        const version = Number(argv[2]);
        if (!target || !Number.isInteger(version) || version < 1) return workflowUsage(io);
        try {
          const out = await client.request<{ version: number; approvals: { payload: { node?: string } }[] }>('POST', `/api/workflows/${target}/versions/${version}/restore`);
          io.print(`✓ restored ${target} version ${version} as version ${out.version}`);
          const nodes = out.approvals.map((a) => a.payload.node ?? '?');
          if (nodes.length > 0) io.print(`${nodes.length} step${nodes.length === 1 ? '' : 's'} need${nodes.length === 1 ? 's' : ''} your approval again: ${nodes.join(', ')}.`);
          return 0;
        } catch (err) {
          const r = refusal(err);
          if (r.problems) { io.warn(r.message); printProblems(io, r.problems); return 1; }
          throw err;
        }
      }
      default: return workflowUsage(io);
    }
  } catch (err) {
    io.warn(err instanceof Error ? err.message : String(err));
    return 1;
  }
}
