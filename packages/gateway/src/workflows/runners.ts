import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { classifyCommand } from '../tiers/danger.js';
import type { HostExec, HostExecRequest, HostExecOutcome } from '../tiers/host-exec.js';
import type { ApprovalBook } from '../tiers/approvals.js';
import type { EndpointBook } from '../mcp/endpoints.js';
import { GATEWAY_TOOL_PREFIX, type ProfileName } from '../mcp/tools.js';
import type { ToolExecutor, ToolRunResult } from '../tools-creator/execute.js';
import type { ToolSpec, StoredTool } from '../tools-creator/spec.js';
import type { Agent } from '../agent/agent.js';
import type { OwnerNotifier } from '../channels/notifier.js';
import type { Store } from '../store/store.js';
import { confineToRoot } from '../fs/confine.js';
import { GrantBook, payloadHash, WORKFLOW_STEP_TOOL } from './grants.js';
import type { StepRunner, StepContext, StepOutcome, RunnerKind } from './engine.js';

/**
 * One runner per node kind (spec §1.3, §2.3).
 *
 * Each reaches the world only through a collaborator that already enforces
 * the rules: `HostExec` classifies and audits, `ToolExecutor` containerises,
 * `Agent.turn` applies profiles and quota, `EndpointBook` fixes the URL. A
 * runner adds no policy of its own — except the one the spec gives it, which
 * is when to stop and ask.
 */

type Exec = Pick<HostExec, 'run'>;

/** Tier 3 with a matching grant → the approval id; without one → ask, or block inside a loop. */
function licence(
  ctx: StepContext, kind: 'shell' | 'http', hash: string, payload: Record<string, unknown>, rationale: string,
  deps: { grants: GrantBook; approvals: ApprovalBook; onApprovalRaised: (id: string) => void },
): { approvedBy: string } | StepOutcome {
  const standing = deps.grants.granted(ctx.workflow.name, ctx.node.id, hash);
  if (standing) return { approvedBy: standing };

  if (ctx.approvedBy) {
    const approval = deps.approvals.get(ctx.approvedBy);
    const approved = approval?.payload as { hash?: string } | undefined;
    if (approval?.status === 'approved' && approved?.hash === hash) return { approvedBy: ctx.approvedBy };
  }

  if (ctx.inRepeatBody) {
    return { kind: 'blocked', reason: `"${ctx.node.label}" needs your approval and runs inside a repeat, which cannot wait. Make its ${kind === 'shell' ? 'script' : 'body'} static so it is approved when the workflow is saved.` };
  }

  const approval = deps.approvals.request({
    taskId: `workflow-run:${ctx.run.id}`, claudeSessionId: null, tool: WORKFLOW_STEP_TOOL,
    payload: { ...payload, hash }, rationale,
  });
  deps.onApprovalRaised(approval.id);
  return { kind: 'awaiting-approval', approvalId: approval.id };
}

export interface ShellDeps {
  hostExec: Exec; workspace: string; grants: GrantBook; approvals: ApprovalBook; store: Store;
  onApprovalRaised: (id: string) => void;
}

export function shellRunner(deps: ShellDeps): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'shell') throw new Error(`shellRunner given a ${node.kind} node`);

    const script = ctx.render(node.params.script);
    const hash = payloadHash('shell', script);
    const classification = classifyCommand(script, deps.workspace);

    // The ledger carries the script itself, not only the launch line (§1.3).
    deps.store.appendAudit({
      taskId: `workflow-run:${ctx.run.id}`, action: 'workflow.shell',
      detail: { workflow: ctx.workflow.name, node: node.id, tier: classification.tier, hash, script: script.slice(0, 4000) },
    });

    let approvedBy: string | undefined;
    if (classification.tier === 3) {
      const verdict = licence(ctx, 'shell', hash,
        { workflow: ctx.workflow.name, node: node.id, kind: 'shell', language: node.params.language, script },
        node.params.why ?? `Run "${node.label}" in workflow ${ctx.workflow.name}: ${classification.reason}`, deps);
      if ('kind' in verdict) return verdict;
      approvedBy = verdict.approvedBy;
    }

    mkdirSync(ctx.runDir, { recursive: true });
    const file = join(ctx.runDir, `${node.id}.${node.params.language === 'powershell' ? 'ps1' : 'cmd'}`);
    writeFileSync(file, node.params.language === 'powershell' ? script : `@echo off\r\n${script}`, 'utf8');
    // `call`, not a nested `cmd /c`: with cmd.exe's /s a line that starts with
    // a quote loses its quotes, and a path with a space then falls apart.
    const command = node.params.language === 'powershell'
      ? `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${file}"`
      : `call "${file}"`;

    ctx.report(`Running ${node.label}`);
    const req: HostExecRequest = {
      command, cwd: deps.workspace, taskId: `workflow-run:${ctx.run.id}`,
      timeoutMs: node.params.timeoutSeconds * 1000, verbatim: true, signal: ctx.signal,
      ...(approvedBy ? { approvedBy } : {}),
    };
    const outcome: HostExecOutcome = await deps.hostExec.run(req);

    if (outcome.kind === 'needs-approval') return { kind: 'blocked', reason: `The launcher itself was refused: ${outcome.reason}` };
    if (outcome.kind === 'failed') return { kind: 'ran', ok: false, output: '', exitCode: null, error: outcome.reason };
    return {
      kind: 'ran', ok: outcome.exitCode === 0, output: outcome.stdout, exitCode: outcome.exitCode,
      error: outcome.exitCode === 0 ? null : (outcome.stderr.trim().slice(0, 2000) || `Exited with code ${outcome.exitCode}.`),
    };
  } };
}

type ExecutorLike = Pick<ToolExecutor, 'run'>;

/** A factory rather than an instance: results land in the run's own directory. */
export function scriptRunner(deps: { executor: (resultsDir: string) => ExecutorLike }): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'script') throw new Error(`scriptRunner given a ${node.kind} node`);
    const values: Record<string, string> = {};
    const inputs: ToolSpec['inputs'] = [];
    for (const [name, template] of Object.entries(node.params.files)) {
      values[name] = ctx.render(template);
      inputs.push({ kind: 'text', name, label: name, optional: true });
    }
    const spec: ToolSpec = {
      name: 'wf_script', description: `Script node ${node.id}`, language: node.params.language,
      inputs, code: node.params.code, produces: node.params.produces,
    };
    ctx.report(`Computing ${node.label}`);
    return fromToolResult(await deps.executor(ctx.runDir).run(spec, { values, signal: ctx.signal }));
  } };
}

export function toolRunner(deps: { tools: { get(name: string): StoredTool | null }; executor: (resultsDir: string) => ExecutorLike }): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'tool') throw new Error(`toolRunner given a ${node.kind} node`);
    const stored = deps.tools.get(node.params.tool);
    if (!stored) return { kind: 'ran', ok: false, output: '', error: `There is no tool called "${node.params.tool}".` };
    const values: Record<string, string> = {};
    for (const [name, template] of Object.entries(node.params.values)) values[name] = ctx.render(template);
    ctx.report(`Using ${stored.name}`);
    return fromToolResult(await deps.executor(ctx.runDir).run(stored, { values, signal: ctx.signal }));
  } };
}

function fromToolResult(result: ToolRunResult): StepOutcome {
  if (!result.ok) return { kind: 'ran', ok: false, output: '', error: result.error ?? 'It did not run.' };
  return { kind: 'ran', ok: true, output: result.text ?? '', file: result.outputPath ?? null };
}

const PROFILE: Record<'host' | 'web' | 'sandbox', ProfileName> = { host: 'host-work', web: 'web-research', sandbox: 'code-work' };

export function promptRunner(deps: { agent: Pick<Agent, 'turn' | 'stop'> }): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'prompt') throw new Error(`promptRunner given a ${node.kind} node`);
    const taskId = `workflow-run:${ctx.run.id}:${node.id}`;
    const onAbort = (): void => { deps.agent.stop(taskId); };
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    ctx.report(`Asking Cleo: ${node.label}`);
    try {
      const tools = node.params.tools?.map((t) => (t.startsWith(GATEWAY_TOOL_PREFIX) ? t : `${GATEWAY_TOOL_PREFIX}${t}`));
      const outcome = await deps.agent.turn({
        prompt: ctx.render(node.params.prompt), source: 'workflow',
        sessionKey: `workflow:${ctx.run.id}:${node.id}`, jobProfile: 'workflow', taskId,
        profile: PROFILE[node.params.profile], background: true,
        ...(tools || node.params.effort
          ? { options: { ...(tools ? { tools } : {}), ...(node.params.effort ? { effort: node.params.effort } : {}) } }
          : {}),
      });
      if (outcome.awaitingApproval) {
        return { kind: 'blocked', reason: `"${node.label}" asked for an approval of its own. Decide it on Approvals, then run the workflow again; a prompt node cannot be resumed inside a run yet.` };
      }
      if (!outcome.ok) return { kind: 'ran', ok: false, output: '', error: outcome.error ?? 'It did not answer.' };
      return { kind: 'ran', ok: true, output: outcome.text };
    } finally {
      ctx.signal.removeEventListener('abort', onAbort);
    }
  } };
}

export interface HttpDeps {
  endpoints: EndpointBook; grants: GrantBook; approvals: ApprovalBook; store: Store;
  onApprovalRaised: (id: string) => void; fetchImpl?: typeof fetch;
}

export function httpRunner(deps: HttpDeps): StepRunner {
  const doFetch = deps.fetchImpl ?? fetch;
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'http') throw new Error(`httpRunner given a ${node.kind} node`);
    const target = deps.endpoints.get(node.params.endpoint);
    if (!target) return { kind: 'ran', ok: false, output: '', error: `There is no endpoint called "${node.params.endpoint}".` };

    const body = node.params.body === undefined ? null : ctx.render(node.params.body);
    let approvedBy: string | undefined;
    if (target.method !== 'GET') {
      const hash = payloadHash('http', `${target.method} ${target.url}\n${body ?? ''}`);
      const verdict = licence(ctx, 'http', hash,
        { workflow: ctx.workflow.name, node: node.id, kind: 'http', method: target.method, url: target.url, body },
        `${target.method} to ${target.url} from "${node.label}" in workflow ${ctx.workflow.name}.`, deps);
      if ('kind' in verdict) return verdict;
      approvedBy = verdict.approvedBy;
    }

    ctx.report(`Calling ${target.name}`);
    try {
      const res = await doFetch(target.url, {
        method: target.method,
        redirect: 'manual',   // D-69: a moved endpoint is a fact, not a hop
        ...(body !== null && target.method !== 'GET' ? { body, headers: { 'content-type': 'application/json' } } : {}),
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(node.params.timeoutSeconds * 1000)]),
      });
      deps.store.appendAudit({
        taskId: `workflow-run:${ctx.run.id}`, action: 'endpoint.called',
        detail: { name: target.name, method: target.method, status: res.status, ...(approvedBy ? { approval: approvedBy } : {}) },
      });
      if (node.params.saveAs === 'file') {
        mkdirSync(ctx.runDir, { recursive: true });
        const file = join(ctx.runDir, `${node.id}.bin`);
        writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        return { kind: 'ran', ok: res.ok, output: String(res.status), file, error: res.ok ? null : `It answered ${res.status}.` };
      }
      const text = await res.text();
      return { kind: 'ran', ok: res.ok, output: text, error: res.ok ? null : `It answered ${res.status}.` };
    } catch (err) {
      return { kind: 'ran', ok: false, output: '', error: err instanceof Error ? err.message : String(err) };
    }
  } };
}

export function notifyRunner(deps: { notifier: Pick<OwnerNotifier, 'notify'> }): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'notify') throw new Error(`notifyRunner given a ${node.kind} node`);
    const text = ctx.render(node.params.text);
    await deps.notifier.notify({ text }, 'workflow', node.params.channel ?? null);
    return { kind: 'ran', ok: true, output: text };
  } };
}

/** Anything outside `[A-Za-z0-9._ -]` becomes `-`, so a timestamp with colons is still a file (§1.6). */
export function safeArtifactName(rendered: string): string {
  const cleaned = rendered.replace(/[^A-Za-z0-9._ -]/g, '-').replace(/^\.+/, '').trim();
  return cleaned || 'artifact';
}

export function artifactRunner(deps: { workspace: string }): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'artifact') throw new Error(`artifactRunner given a ${node.kind} node`);
    const dir = join(deps.workspace, 'workflows', ctx.workflow.name);
    mkdirSync(dir, { recursive: true });
    const name = safeArtifactName(ctx.render(node.params.path));
    const target = confineToRoot(dir, name, 'the workflow folder');

    if (node.params.from !== undefined) {
      const source = ctx.result(node.params.from)?.file;
      if (!source) return { kind: 'ran', ok: false, output: '', error: `"${node.params.from}" produced no file to keep.` };
      copyFileSync(source, target);
    } else {
      writeFileSync(target, ctx.render(node.params.content ?? ''), 'utf8');
    }
    const shown = relative(deps.workspace, target).split(sep).join('/');
    return { kind: 'ran', ok: true, output: shown, file: target };
  } };
}

export interface RunnerDeps {
  hostExec: Exec; workspace: string; grants: GrantBook; approvals: ApprovalBook; store: Store;
  onApprovalRaised: (id: string) => void;
  executor: (resultsDir: string) => ExecutorLike;
  tools: { get(name: string): StoredTool | null };
  agent: Pick<Agent, 'turn' | 'stop'>;
  endpoints: EndpointBook;
  notifier: Pick<OwnerNotifier, 'notify'>;
  fetchImpl?: typeof fetch;
}

export function buildRunners(deps: RunnerDeps): Record<RunnerKind, StepRunner> {
  return {
    shell: shellRunner(deps),
    script: scriptRunner(deps),
    tool: toolRunner(deps),
    prompt: promptRunner(deps),
    http: httpRunner(deps),
    notify: notifyRunner(deps),
    artifact: artifactRunner(deps),
  };
}
