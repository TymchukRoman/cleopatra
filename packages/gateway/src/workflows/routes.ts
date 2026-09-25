import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Workflow, WORKFLOW_TEMPLATES, WORKFLOW_NAME, validateWorkflow } from '@cleo/shared';
import type { WorkflowStore } from '../store/workflows.js';
import type { WorkflowBook } from './book.js';
import { WorkflowEngine, checkArgs } from './engine.js';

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
}

export function registerWorkflowRoutes(app: FastifyInstance, deps: WorkflowRouteDeps): void {
  const { book, engine, store } = deps;

  app.get('/api/workflows', async () => ({ workflows: book.list() }));

  app.get('/api/workflows/schema', async () => ({
    // Zod 4 generates this itself, from the schema that validates (D-31's argument).
    schema: z.toJSONSchema(Workflow as never) as Record<string, unknown>,
  }));

  app.get('/api/workflows/templates', async () => ({ templates: WORKFLOW_TEMPLATES }));

  app.post('/api/workflows/validate', async (req) => {
    const body = req.body as { spec?: unknown } | undefined;
    const v = validateWorkflow(body?.spec);
    return { problems: v.problems, approvalsNeeded: v.ok ? v.staticPayloads.map((p) => p.node) : [] };
  });

  app.get('/api/workflows/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const stored = book.get(name);
    if (!stored) return reply.code(404).send({ error: 'No workflow by that name.' });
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
    if (!book.remove(name)) return reply.code(404).send({ error: 'No workflow by that name.' });
    return { ok: true };
  });

  app.post('/api/workflows/:name/run', async (req, reply) => {
    const { name } = req.params as { name: string };
    const stored = book.get(name);
    if (!stored) return reply.code(404).send({ error: 'No workflow by that name.' });
    const body = req.body as { args?: Record<string, string>; trigger?: unknown } | undefined;
    const bound = checkArgs(stored.workflow, body?.args ?? {});
    if (!bound.ok) return reply.code(400).send({ error: 'Some inputs are missing.', fields: bound.fields });
    const trigger = body?.trigger === 'cli' ? 'cli' : body?.trigger === 'chat' ? 'chat' : 'ui';
    const started = engine.start({ workflow: stored.workflow, version: stored.version, args: bound.args, trigger });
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
    return { run };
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

  app.post('/api/workflow-runs/:id/stop', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!engine.stop(id)) return reply.code(404).send({ error: 'That run is not running.' });
    return { ok: true };
  });
}
