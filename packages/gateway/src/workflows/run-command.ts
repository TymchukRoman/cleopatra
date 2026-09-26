import { resultText, type Workflow, type WorkflowRun } from '@cleo/shared';
import type { CommandRouter } from '../channels/commands.js';
import { chunkText } from '../channels/pipeline.js';
import type { WorkflowBook } from './book.js';
import { checkArgs, type WorkflowEngine } from './engine.js';

/**
 * `/run` from Telegram or Discord (round 3).
 *
 * A saved workflow, started with no model in the way — so it works when the
 * model is down, signed out or slow — and its result sent back to the chat
 * that asked. Asked through chat, run_workflow answered "it is running" and
 * the result went where the owner could not see it from their phone.
 *
 * Nothing here widens what a run may do: it is the owner's own saved
 * workflow, behind the channel allowlist like every command, and a step that
 * needs approval still parks the run and asks on Approvals (D-11).
 */
export interface RunCommandDeps {
  book: Pick<WorkflowBook, 'get' | 'list'>;
  engine: Pick<WorkflowEngine, 'start'>;
}

/** `name=value` pairs, a value quoted when it has spaces; or, for a workflow with one input, the whole of the rest. */
export function parseRunArgs(rest: string, workflow: Workflow): Record<string, string> {
  const names = new Set(workflow.inputs.map((i) => i.name));
  const args: Record<string, string> = {};
  let matched = false;
  for (const m of rest.matchAll(/([A-Za-z_][\w-]*)=(?:"([^"]*)"|(\S+))/g)) {
    if (!names.has(m[1]!)) continue;
    args[m[1]!] = m[2] ?? m[3] ?? '';
    matched = true;
  }
  const only = workflow.inputs.length === 1 ? workflow.inputs[0] : undefined;
  if (!matched && only && rest.trim() !== '') args[only.name] = rest.trim().replace(/^"(.*)"$/s, '$1');
  return args;
}

/** The workflow runs going now, as /status lists them (round 3): it listed model turns only. */
export function runningWorkflowLines(runs: { name: string; startedAt: string }[], now: number): string[] {
  return runs.map((r) => {
    const s = Math.max(0, Math.round((now - Date.parse(r.startedAt)) / 1000));
    return `  • workflow ${r.name} (${s < 120 ? `${s}s` : `${Math.round(s / 60)}m`})`;
  });
}

/** What a run the owner started came to, in a line, for the chat that asked (round 3). */
export function finishedText(name: string, run: WorkflowRun, workflow: Workflow): string {
  if (run.status === 'done') {
    const said = resultText(run, workflow).trim();
    return said ? `${name}: ${said}` : `${name} finished.`;
  }
  if (run.status === 'awaiting-approval') {
    const label = workflow.nodes.find((n) => n.id === run.awaitingNode)?.label ?? run.awaitingNode ?? '?';
    return `${name} is waiting for your approval of "${label}" on Approvals. It carries on once you decide.`;
  }
  return `${name} ${run.status}${run.error ? `: ${run.error}` : '.'}`;
}

export function registerRunCommand(commands: CommandRouter, deps: RunCommandDeps): void {
  commands.register('run', 'Run one of your workflows: /run name, then name=value for its inputs', async (argv, raw, reply) => {
    const name = argv[0];
    const all = deps.book.list();
    if (!name) {
      if (all.length === 0) return 'There are no workflows yet. Make one on the Workflows screen, or ask me for one.';
      return [
        'Your workflows:',
        ...all.map((w) => `• /run ${w.name} — ${w.trigger}`),
        '',
        'Add name=value after it for an input.',
      ].join('\n');
    }

    const stored = deps.book.get(name);
    if (!stored) {
      if (all.some((w) => w.name === name)) return `The workflow "${name}" no longer validates. Fix it on the Workflows screen.`;
      return `No workflow called "${name}".${all.length ? ` There is: ${all.map((w) => w.name).join(', ')}.` : ''}`;
    }

    // Everything after the name, as typed: the router splits on spaces, which
    // would lose a quoted value's.
    const rest = raw.trim().replace(/^\S+\s+\S+\s*/, '');
    const bound = checkArgs(stored.workflow, parseRunArgs(rest === raw.trim() ? '' : rest, stored.workflow));
    if (!bound.ok) {
      const missing = Object.keys(bound.fields);
      return `${name} needs ${missing.join(', ')}: ${Object.values(bound.fields).join(' ')}\nTry /run ${name} ${missing.map((f) => `${f}=…`).join(' ')}`;
    }

    const started = deps.engine.start({ workflow: stored.workflow, version: stored.version, args: bound.args, trigger: 'chat' });
    if (reply) {
      void started.settled
        .then(async (run) => {
          for (const chunk of chunkText(finishedText(name, run, stored.workflow), 3800)) await reply(chunk);
        })
        // The run row carries what happened; a reply that could not be sent
        // has nowhere else to go.
        .catch(() => {});
    }
    return `Started ${name}.${reply ? ' The result comes here when it finishes.' : ''}`;
  });
}
