import { z } from 'zod';
import { Workflow } from '@cleo/shared';
import type { ToolRegistry } from '../mcp/tools.js';
import type { RevertBook } from '../tiers/revert.js';
import type { WorkflowBook } from './book.js';
import { WorkflowEngine, checkArgs } from './engine.js';

/**
 * Workflows from the chat box (D-149, spec §7).
 *
 * The model authors the spec itself — it is already Claude, running as
 * host-work — and every refusal comes back as a sentence naming the node, for
 * the reason `automation-tools.ts` gives: a model handed a stack trace tries a
 * different name until something sticks; handed "node read_sensor reads a
 * value that came from outside", it changes the node.
 *
 * Tier 2, like `create_automation`: nothing has run when it is made, the
 * inverse is exact (delete it), and the owner is told it exists.
 */

export const WORKFLOW_RULES = [
  'A workflow is a graph: nodes joined by edges from a port. Every node except start needs an edge leading to it.',
  'Ports: most nodes have "out"; "if" has "true" and "false"; "repeat" has "each" (the body, run per pass) and "done".',
  'Templates are references only: {{ inputs.name }}, {{ nodes.<id>.output|number|exitCode|file }}, {{ nodes.<repeat>.outputs|numbers|count }}, {{ run.id }}, {{ run.startedAt }}, {{ workflow.name }}, {{ now }}. No functions.',
  'Trust: http nodes and prompt nodes with profile web or sandbox produce untrusted output; a script or tool that reads one does too. A shell node or a host prompt may never reference an untrusted value — the save is refused.',
  'Approval: a shell script or a write to an endpoint whose text is fixed and dangerous is approved once by the owner when the workflow is saved; a step whose text contains a template is approved at run time, and the run waits.',
  'A step inside a repeat cannot wait for approval; keep its text static.',
  'Conditions are typed: ok, failed, contains, lacks, above, below, input. Nothing else.',
  'To use one value from an earlier output, add an extract node: {"from":"<id>","json":"items[0].name"} or {"from":"<id>","regex":"Battery: ([0-9]+)","group":1}. It runs nothing and is as trusted as what it reads. To turn a JSON list into lines, add "each" with a JSON path that reads a list: {"from":"<id>","json":"feed.results","each":"{#}. {name} — {artistName}"} gives one line per item (up to 50); {#} is the position, {.} the item, {a.b} a field.',
  'shell, script, tool, prompt and http nodes may set "retries" (0-5) and "retryDelaySeconds"; an ordinary failure is tried again, a step waiting for approval never is.',
  'An http node may add "path" (continues the endpoint address, may use templates, never starts with / or uses ..) and "query" ({"page":"{{ inputs.page }}"}).',
  'A repeat bound (times, forSeconds, everySeconds) may be a number or "{{ inputs.name }}" naming a number input.',
  'To reuse another workflow, add a workflow node: {"workflow":"<name>","args":{"input":"{{ nodes.x.output }}"}}. Its result is the node output. A call is as trusted as what the called workflow can return, and outside content may not be passed into an input the called workflow runs on this PC. Calls go at most 3 deep and may not loop.',
  'To keep a panel on the desktop up to date, add an overlay node: {"overlay":"PC temperature","overlayKind":"metrics","text":"CPU: {{ nodes.read.number }} °C","mode":"replace"}. The panel is made the first time; kinds are metrics (label: value per line), list, todo, note; mode append adds instead (metric rows update by label). It shows text and runs nothing.',
  'Say what the workflow hands back with a top-level "result" template, for example "result": "{{ nodes.read.output }}". A workflow node that calls it, a scheduled delivery and cleo run all get that. Without one it is the last node in order that said something, never an if; in a workflow that branches, set it.',
  'Schedules live on the start node: trigger {"kind":"schedule","expression":"0 9 * * 1"}. Scheduled runs need every required input to have a default.',
  'Nodes run one at a time unless limits.concurrency (1-4) says otherwise; then nodes that do not depend on each other overlap.',
  'Ask the owner (ask_user) for anything you do not know — a sensor command, a folder, an endpoint name — rather than guessing.',
].join('\n');

export interface WorkflowToolDeps {
  registry: ToolRegistry;
  book: WorkflowBook;
  engine: WorkflowEngine;
  reverts: RevertBook;
  notifyOwner: (text: string) => Promise<void>;
}

export function registerWorkflowTools(deps: WorkflowToolDeps): void {
  const { registry, book, engine, reverts, notifyOwner } = deps;

  registry.define({
    name: 'workflow_schema',
    description:
      'The exact JSON schema a workflow must match, plus the rules about trust, approval and templates. ' +
      'Read this before create_workflow.',
    tier: 1,
    input: z.object({}),
    run: async () => ({ schema: z.toJSONSchema(Workflow as never), rules: WORKFLOW_RULES }),
  });

  registry.define({
    name: 'list_workflows',
    description: 'The workflows the owner keeps: names, what each does, its inputs, when it runs, and its last run.',
    tier: 1,
    input: z.object({}),
    run: async () => ({
      workflows: book.list().map((s) => {
        const stored = book.get(s.name);
        return {
          name: s.name, description: s.description, trigger: s.trigger,
          inputs: (stored?.workflow.inputs ?? []).map((i) => ({ name: i.name, label: i.label, optional: i.optional ?? false, default: i.default ?? null })),
          waitingForApproval: s.grants.pending, refused: s.grants.refused, lastRun: s.lastRun,
        };
      }),
    }),
  });

  registry.define({
    name: 'create_workflow',
    description:
      'Save a workflow the owner asked for — a graph of typed nodes that runs on their machine. ' +
      'Call workflow_schema first and follow its rules. Every problem comes back as a sentence naming the node; ' +
      'fix them and call again. Never create one the owner did not ask for.',
    tier: 2,
    input: z.object({
      spec: z.unknown().describe('The whole workflow, matching workflow_schema.'),
      why: z.string().min(1).max(400).describe('Why this is worth keeping. The owner reads this.'),
    }),
    run: async ({ spec, why }) => {
      // Create, never replace: the owner changes a workflow they have on its
      // own screen, and a model with a familiar name in mind must not undo it.
      const out = book.save(spec, 'chat', { create: true });
      if (!out.ok) {
        return { created: false, problems: out.problems.map((p) => (p.node ? `Node ${p.node}: ${p.message}` : p.message)) };
      }
      const handle = reverts.record<{ name: string }>({
        receipt: { name: out.workflow.name },
        describes: `Delete the "${out.workflow.name}" workflow`,
        revert: async ({ name }) => { book.remove(name); },
      });
      const needsApproval = out.approvals.map((a) => String((a.payload as { node?: string }).node ?? ''));
      await notifyOwner(
        `⛭ New workflow "${out.workflow.name}" — ${out.workflow.description}\n${why}` +
        (needsApproval.length > 0 ? `\n\n${needsApproval.length} step${needsApproval.length === 1 ? '' : 's'} need${needsApproval.length === 1 ? 's' : ''} your approval before it can run.` : ''),
      );
      return {
        created: true, name: out.workflow.name, version: out.version, revertId: handle.id, needsApproval,
        note: needsApproval.length > 0
          ? `Saved. Tell the owner which steps are waiting for approval: ${needsApproval.join(', ')}. It cannot run those until they say yes.`
          : 'Saved. The owner can run it from the Workflows screen, with `cleo run`, or you can with run_workflow.',
      };
    },
  });

  registry.define({
    name: 'run_workflow',
    description: 'Start one of the owner\'s workflows with the given inputs. Answers with the run id; the run continues on its own.',
    tier: 2,
    input: z.object({
      name: z.string().min(2).max(40),
      args: z.record(z.string(), z.string().max(4000)).default({}),
    }),
    run: async ({ name, args }) => {
      const stored = book.get(name);
      if (!stored) {
        const known = book.list().map((w) => w.name);
        return { started: false, reason: known.length ? `No workflow called "${name}". There is: ${known.join(', ')}.` : `No workflow called "${name}", and none exist yet.` };
      }
      const bound = checkArgs(stored.workflow, args);
      if (!bound.ok) return { started: false, fields: bound.fields, reason: `Some inputs are missing: ${Object.values(bound.fields).join(' ')}` };
      const started = engine.start({ workflow: stored.workflow, version: stored.version, args: bound.args, trigger: 'chat' });
      void started.settled;
      return { started: true, runId: started.run.id, note: 'It is running. The owner can watch it on the Workflows screen.' };
    },
  });
}
