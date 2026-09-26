import { z } from 'zod';
import { Workflow, resultText } from '@cleo/shared';
import type { ToolRegistry } from '../mcp/tools.js';
import type { RevertBook } from '../tiers/revert.js';
import type { WorkflowBook } from './book.js';
import { WorkflowEngine, checkArgs } from './engine.js';
import type { DraftRequest, DraftResult } from './author.js';
import { finishedText } from './run-command.js';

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
  'Templates are references only: {{ inputs.name }}, {{ nodes.<id>.output|number|exitCode|file }}, {{ nodes.<repeat>.outputs|numbers|count }}, {{ run.id }}, {{ run.startedAt }}, {{ workflow.name }}, {{ now }} (an ISO instant), {{ today }} (the local date, 2026-09-26) and {{ time }} (the local hour and minute, 08:30). No functions.',
  'Trust: http nodes and prompt nodes with profile web or sandbox produce untrusted output; a script or tool that reads one does too. A shell node or a host prompt may never reference an untrusted value — the save is refused.',
  'Approval: a shell script or a write to an endpoint whose text is fixed and dangerous is approved once by the owner when the workflow is saved; a step whose text contains a template is approved at run time, and the run waits.',
  'A step inside a repeat cannot wait for approval; keep its text static.',
  'Conditions are typed: ok, failed, contains, lacks, above, below, changed, input. Nothing else. "changed" is true when the node\'s output differs from its output in the last run where it worked, and on the first run: use it to say something only when it is new.',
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
  /** The workflow author (D-151), for change_workflow. */
  author?: { draft(req: DraftRequest): Promise<DraftResult> } | undefined;
  /**
   * Where the result of a run started from chat goes when it outlasts the
   * turn: an answer the owner is waiting for, so not held by quiet hours
   * (round 3). notifyOwner when absent.
   */
  notifyResult?: (text: string) => Promise<void>;
  /** How long run_workflow waits to answer with the result itself; a minute. */
  resultWaitMs?: number;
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
      'Prefer build_workflow, which drafts it from the owner\'s words; use this one only with a whole spec in hand. ' +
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

  /**
   * Change a workflow in the owner's words, from chat or Telegram (D-151,
   * ledger 333): the same author as Change with AI on the page, with its
   * checks, saved as a new version the owner can undo. A change that needs a
   * new endpoint is not made here: registering an address is the owner's
   * call, made on the page where it is listed with Try before Save.
   */
  registry.define({
    name: 'change_workflow',
    description:
      'Change one of the owner\'s workflows the way they asked, in their words ("run it weekly", "also send it to me on Telegram"). ' +
      'The change is drafted and checked as a save would be, saved as a new version, reported, and can be undone. ' +
      'Use list_workflows to find the name. Pass the owner\'s words as they are.',
    tier: 2,
    input: z.object({
      name: z.string().min(2).max(40),
      change: z.string().min(1).max(2000).describe('What the owner wants changed, in their words.'),
    }),
    run: async ({ name, change }) => {
      const stored = book.get(name);
      if (!stored) {
        const known = book.list().map((w) => w.name);
        return { changed: false, reason: known.length ? `No workflow called "${name}". There is: ${known.join(', ')}.` : 'There are no workflows yet.' };
      }
      if (!deps.author) return { changed: false, reason: 'Changing a workflow needs a model to draft with, and none is set up here.' };
      let result: DraftResult;
      try {
        result = await deps.author.draft({ prompt: change, current: stored.workflow, signal: AbortSignal.timeout(15 * 60_000) });
      } catch (err) {
        return { changed: false, reason: err instanceof Error ? err.message : String(err) };
      }
      if (result.endpoints.length > 0) {
        return {
          changed: false,
          reason: `That change reads from an address that is not registered (${result.endpoints.map((e) => `${e.name}: GET ${e.url}`).join('; ')}). ` +
            'Registering one is the owner\'s call: ask them to use Change with AI on the workflow\'s page, where it is listed with Try before Save.',
        };
      }
      if (!result.ok) {
        return {
          changed: false,
          problems: result.problems.map((p) => (p.node ? `Node ${p.node}: ${p.message}` : p.message)),
          note: 'Nothing was saved. Tell the owner what went wrong, or try again with the change put another way.',
        };
      }
      if (result.changes.length === 0) return { changed: false, reason: 'The draft came back the same as the workflow already is; nothing was saved.' };
      const out = book.save(result.workflow, 'chat');
      if (!out.ok) return { changed: false, problems: out.problems.map((p) => (p.node ? `Node ${p.node}: ${p.message}` : p.message)) };

      const previous = stored.version;
      const handle = reverts.record<{ name: string; version: number }>({
        receipt: { name, version: previous },
        describes: `Put the "${name}" workflow back as it was (version ${previous})`,
        revert: async ({ name: n, version }) => { book.restore(n, version); },
      });
      const needsApproval = out.approvals.map((a) => String((a.payload as { node?: string }).node ?? ''));
      await notifyOwner(
        `⛭ Changed workflow "${name}":\n${result.changes.map((c) => `• ${c}`).join('\n')}` +
        (result.assumptions.length > 0 ? `\nAssumed: ${result.assumptions.join('; ')}` : '') +
        (needsApproval.length > 0 ? `\n\n${needsApproval.length} step${needsApproval.length === 1 ? '' : 's'} need${needsApproval.length === 1 ? 's' : ''} your approval before it can run.` : ''),
      );
      return {
        changed: true, name, version: out.version, changes: result.changes, assumptions: result.assumptions, needsApproval, revertId: handle.id,
        note: 'Saved as a new version. Tell the owner what changed; it can be undone.',
      };
    },
  });

  /**
   * Make a workflow in the owner's words (D-151, round 3): the author drafts
   * it from a short brief, where create_workflow asks the chat model for the
   * whole spec against the whole schema, which a local model cannot do in
   * reasonable time. Checked as a save is, saved as new, undone by deleting
   * it. One that needs a new endpoint is not made here, as with a change.
   */
  registry.define({
    name: 'build_workflow',
    description:
      'Make a new workflow the owner asked for, from their words ("send me the weather every morning at seven"). ' +
      'It is drafted and checked as a save would be, saved, reported with whatever was assumed, and can be undone. ' +
      'Pass the owner\'s words as they are. Never make one the owner did not ask for.',
    tier: 2,
    input: z.object({
      request: z.string().min(1).max(2000).describe('What the owner wants the workflow to do, in their words.'),
      why: z.string().min(1).max(400).describe('Why this is worth keeping. The owner reads this.'),
    }),
    run: async ({ request, why }) => {
      if (!deps.author) return { created: false, reason: 'Making a workflow needs a model to draft with, and none is set up here.' };
      let result: DraftResult;
      try {
        result = await deps.author.draft({ prompt: request, signal: AbortSignal.timeout(15 * 60_000) });
      } catch (err) {
        return { created: false, reason: err instanceof Error ? err.message : String(err) };
      }
      if (result.endpoints.length > 0) {
        return {
          created: false,
          reason: `That workflow reads from an address that is not registered (${result.endpoints.map((e) => `${e.name}: GET ${e.url}`).join('; ')}). ` +
            'Registering one is the owner\'s call: ask them to use Describe a workflow on the Workflows screen, where it is listed with Try before Save.',
        };
      }
      if (!result.ok) {
        return {
          created: false,
          problems: result.problems.map((p) => (p.node ? `Node ${p.node}: ${p.message}` : p.message)),
          note: 'Nothing was saved. Tell the owner what went wrong, or try again with the request put another way.',
        };
      }
      const out = book.save(result.workflow, 'chat', { create: true });
      if (!out.ok) return { created: false, problems: out.problems.map((p) => (p.node ? `Node ${p.node}: ${p.message}` : p.message)) };

      const handle = reverts.record<{ name: string }>({
        receipt: { name: out.workflow.name },
        describes: `Delete the "${out.workflow.name}" workflow`,
        revert: async ({ name }) => { book.remove(name); },
      });
      const needsApproval = out.approvals.map((a) => String((a.payload as { node?: string }).node ?? ''));
      await notifyOwner(
        `⛭ New workflow "${out.workflow.name}" — ${out.workflow.description}\n${why}` +
        (result.assumptions.length > 0 ? `\nAssumed: ${result.assumptions.join('; ')}` : '') +
        (needsApproval.length > 0 ? `\n\n${needsApproval.length} step${needsApproval.length === 1 ? '' : 's'} need${needsApproval.length === 1 ? 's' : ''} your approval before it can run.` : ''),
      );
      return {
        created: true, name: out.workflow.name, version: out.version, assumptions: result.assumptions, needsApproval, revertId: handle.id,
        note: 'Saved. Tell the owner what it does, what was assumed, and that it can be undone.',
      };
    },
  });

  registry.define({
    name: 'run_workflow',
    description: 'Run one of the owner\'s workflows with the given inputs. Answers with its result when it finishes within a minute; a longer one answers that it is running, and its result reaches the owner as a notification.',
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
      // Most runs are seconds long, and the owner asked in order to hear the
      // answer (round 3): wait for it, up to a minute, and say it. One that
      // takes longer answers where the owner will see it when it is done.
      let timer: NodeJS.Timeout | undefined;
      const finished = await Promise.race([
        started.settled,
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deps.resultWaitMs ?? 60_000); }),
      ]);
      clearTimeout(timer);
      if (finished) {
        return {
          started: true, runId: started.run.id, status: finished.status,
          result: finished.status === 'done' ? resultText(finished, stored.workflow) : finishedText(name, finished, stored.workflow),
          note: 'Tell the owner the result.',
        };
      }
      const send = deps.notifyResult ?? notifyOwner;
      void started.settled.then((run) => send(finishedText(name, run, stored.workflow))).catch(() => { /* the run row carries it */ });
      return { started: true, finished: false, runId: started.run.id, note: 'It is still running. Its result arrives as a notification when it finishes.' };
    },
  });
}
