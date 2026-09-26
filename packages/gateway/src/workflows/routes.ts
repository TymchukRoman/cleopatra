import type { FastifyInstance } from 'fastify';
import { workflowFiles } from './files.js';
import { z } from 'zod';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Workflow, WORKFLOW_TEMPLATES, WORKFLOW_NAME } from '@cleo/shared';
import type { WorkflowStore } from '../store/workflows.js';
import type { WorkflowBook } from './book.js';
import { WorkflowEngine, checkArgs, RunProblem } from './engine.js';

/**
 * The workflow routes (spec §5), registered from `gateway.ts` in one line.
 *
 * The first feature whose routes live outside `gateway.ts`. Session routes,
 * every one; the operator token reaches them through the hooks in the gateway,
 * not through anything here.
 */
export interface WorkflowRouteDeps {
  book: WorkflowBook;
  engine: WorkflowEngine;
  store: WorkflowStore;
  approvalFlow: { deliver(approvalId: string): Promise<void> };
  runsDir: string;
  /** Where Save to the Library writes, for the files a workflow made (round 3). */
  workspace?: string | undefined;
}

const RunBody = z.object({
  args: z.record(z.string(), z.unknown()).optional(),
  trigger: z.unknown().optional(),
  stopAfter: z.string().max(40).optional(),
}).passthrough();

/**
 * Inputs are text. A JSON caller that sends `5` or `true` means "5" and
 * "true"; an object or a list is a mistake, named by field rather than
 * carried into a template as "[object Object]".
 */
export function textArgs(raw: Record<string, unknown>): { args: Record<string, string>; wrong: Record<string, string> } {
  const args: Record<string, string> = {}; const wrong: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') args[k] = String(v);
    else wrong[k] = 'An input is text, a number or true/false.';
  }
  return { args, wrong };
}

export function registerWorkflowRoutes(app: FastifyInstance, deps: WorkflowRouteDeps): void {
  const { book, engine, store } = deps;

  app.get('/api/workflows', async () => ({ workflows: book.list() }));

  app.get('/api/workflows/schema', async () => ({
    // Zod 4 generates this itself, from the schema that validates (D-31's argument).
    schema: z.toJSONSchema(Workflow as never) as Record<string, unknown>,
  }));

  app.get('/api/workflows/templates', async () => ({ templates: WORKFLOW_TEMPLATES }));

  // What a workflow saved to the Library, newest first, for its page (round 3).
  app.get('/api/workflows/:name/files', async (req, reply) => {
    const { name } = req.params as { name: string };
    if (!book.list().some((w) => w.name === name)) return reply.code(404).send({ error: 'No workflow by that name.' });
    return { files: deps.workspace ? workflowFiles(deps.workspace, name) : [] };
  });

  app.post('/api/workflows/validate', async (req) => {
    const body = req.body as { spec?: unknown } | undefined;
    // Through the book, so it says everything a save would: a call is judged
    // by what the called workflow is now, and an endpoint must be registered.
    const v = book.check(body?.spec);
    return { problems: v.ok ? [] : v.problems, approvalsNeeded: v.ok ? v.staticPayloads.map((p) => p.node) : [] };
  });

  app.get('/api/workflows/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const stored = book.get(name);
    if (!stored) {
      const problems = book.problemsWith(name);
      if (problems && problems.length > 0) {
        // With the spec as stored, so the editor can open it with its
        // problems marked, and Change with AI can mend it (D-151).
        let spec: unknown = null;
        try { spec = JSON.parse(store.get(name)?.spec ?? 'null'); } catch { spec = null; }
        return reply.code(422).send({ error: 'This workflow no longer validates. Fix what is marked and save it again, or delete it.', problems, spec });
      }
      return reply.code(404).send({ error: 'No workflow by that name.' });
    }
    return { ...stored, lastRun: store.listRuns(name, 1)[0] ?? null };
  });

  app.put('/api/workflows/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const body = req.body as { spec?: unknown; source?: unknown; create?: unknown } | undefined;
    const spec = body?.spec as { name?: unknown } | undefined;
    if (!WORKFLOW_NAME.test(name) || spec?.name !== name) {
      return reply.code(400).send({ error: 'The name in the address and the name in the spec must agree.', problems: [] });
    }
    const source = body?.source === 'cli' ? 'cli' : body?.source === 'chat' ? 'chat' : 'ui';
    const out = book.save(spec, source, { create: body?.create === true });
    if (!out.ok && out.taken) return reply.code(409).send({ error: `A workflow called "${name}" already exists.`, problems: out.problems });
    if (!out.ok) return reply.code(400).send({ error: 'That workflow has problems.', problems: out.problems });
    for (const approval of out.approvals) void deps.approvalFlow.deliver(approval.id);
    return { workflow: out.workflow, version: out.version, approvals: out.approvals, grants: out.grants };
  });

  app.delete('/api/workflows/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const runIds = store.runIds(name);
    if (!book.remove(name)) return reply.code(404).send({ error: 'No workflow by that name.' });
    // The rows went with the workflow; their directories go too.
    for (const id of runIds) rmSync(join(deps.runsDir, id), { recursive: true, force: true });
    return { ok: true };
  });

  /* ── history (round 2) ── */
  app.get('/api/workflows/:name/versions', async (req, reply) => {
    const { name } = req.params as { name: string };
    if (!store.get(name)) return reply.code(404).send({ error: 'No workflow by that name.' });
    return { versions: book.versions(name) };
  });

  app.get('/api/workflows/:name/versions/:version', async (req, reply) => {
    const { name, version } = req.params as { name: string; version: string };
    const found = book.version(name, Number(version));
    if (!found) return reply.code(404).send({ error: 'No save by that number.' });
    return found;
  });

  app.post('/api/workflows/:name/versions/:version/restore', async (req, reply) => {
    const { name, version } = req.params as { name: string; version: string };
    const out = book.restore(name, Number(version));
    if (!out) return reply.code(404).send({ error: 'No save by that number.' });
    if (!out.ok) return reply.code(400).send({ error: 'That save no longer validates.', problems: out.problems });
    for (const approval of out.approvals) void deps.approvalFlow.deliver(approval.id);
    return { workflow: out.workflow, version: out.version, approvals: out.approvals, grants: out.grants };
  });

  app.post('/api/workflows/:name/run', async (req, reply) => {
    const { name } = req.params as { name: string };
    const stored = book.get(name);
    if (!stored) return reply.code(404).send({ error: 'No workflow by that name.' });
    const body = RunBody.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'That is not a run request.', fields: {} });
    const { args, wrong } = textArgs(body.data.args ?? {});
    if (Object.keys(wrong).length > 0) return reply.code(400).send({ error: 'Some inputs are missing.', fields: wrong });
    const bound = checkArgs(stored.workflow, args);
    if (!bound.ok) return reply.code(400).send({ error: 'Some inputs are missing.', fields: bound.fields });
    const trigger = body.data.trigger === 'cli' ? 'cli' : body.data.trigger === 'chat' ? 'chat' : 'ui';
    // Up to a node (round 2): the node must be one of this workflow.
    const stopAfter = typeof body.data.stopAfter === 'string' ? body.data.stopAfter : undefined;
    if (stopAfter !== undefined && !stored.workflow.nodes.some((n) => n.id === stopAfter && n.kind !== 'start')) {
      return reply.code(400).send({ error: `There is no node "${stopAfter}" to run up to.`, fields: {} });
    }
    const started = engine.start({ workflow: stored.workflow, version: stored.version, args: bound.args, trigger, ...(stopAfter ? { plan: { stopAfter } } : {}) });
    void started.settled;
    return reply.code(202).send({ run: started.run, activityId: `workflow-run:${started.run.id}` });
  });

  app.get('/api/workflows/:name/runs', async (req) => {
    const { name } = req.params as { name: string };
    return { runs: store.listRuns(name, 50) };
  });

  app.get('/api/workflow-runs/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const run = store.getRun(id);
    if (!run) return reply.code(404).send({ error: 'No run by that id.' });
    return { run: { ...run, currentNode: engine.currentNode(id) } };
  });

  /** The whole output, when the row kept only the first 8 KB. */
  app.get('/api/workflow-runs/:id/output/:node', async (req, reply) => {
    const { id, node } = req.params as { id: string; node: string };
    const run = store.getRun(id);
    const result = run?.nodes[node];
    if (!run || !result) return reply.code(404).send({ error: 'No such node result.' });
    const full = join(deps.runsDir, id, `${node}.output.txt`);
    return { output: existsSync(full) ? readFileSync(full, 'utf8') : result.output, file: result.file };
  });

  /** Again from a node of a finished run (round 2). */
  app.post('/api/workflow-runs/:id/rerun', async (req, reply) => {
    const { id } = req.params as { id: string };
    const from = (req.body as { from?: unknown } | undefined)?.from;
    const old = store.getRun(id);
    if (!old) return reply.code(404).send({ error: 'No run by that id.' });
    const stored = book.get(old.name);
    if (!stored) return reply.code(404).send({ error: 'That workflow no longer exists.' });
    if (typeof from !== 'string') return reply.code(400).send({ error: 'Say which node to run again from.' });
    try {
      const started = engine.rerun(id, from, stored.workflow, stored.version);
      void started.settled;
      return reply.code(202).send({ run: started.run, activityId: `workflow-run:${started.run.id}` });
    } catch (err) {
      if (err instanceof RunProblem) return reply.code(409).send({ error: err.message });
      throw err;
    }
  });

  app.post('/api/workflow-runs/:id/stop', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!engine.stop(id)) return reply.code(404).send({ error: 'That run is not running.' });
    return { ok: true };
  });
}
