import type Database from 'better-sqlite3';
import type { WorkflowRun, RunPlan } from '@cleo/shared';

/**
 * The workflow tables (D-149, spec §4).
 *
 * A class of its own rather than sixty more lines in `store.ts`, but
 * constructed by `Store` with the same handle — the single-writer rule is
 * about who holds the connection, not which file the SQL is in.
 */

export interface WorkflowRow {
  name: string; spec: string; version: number; source: string; createdAt: string; updatedAt: string;
}

export interface GrantRow {
  workflow: string; nodeId: string; hash: string; approvalId: string;
  status: 'pending' | 'granted' | 'refused'; createdAt: string;
}

const now = (): string => new Date().toISOString();

/** A workflow draft as it is kept (D-151, round 3); `result` is the author's answer. */
export interface DraftRow {
  id: string; kind: 'create' | 'change'; workflow: string | null; prompt: string;
  status: 'working' | 'ready' | 'failed' | 'stopped'; steps: string[];
  result: unknown; error: string | null; startedAt: string; endedAt: string | null; taken: boolean;
}

function rowToWorkflow(r: Record<string, unknown>): WorkflowRow {
  return {
    name: String(r['name']), spec: String(r['spec']), version: Number(r['version']),
    source: String(r['source']), createdAt: String(r['created_at']), updatedAt: String(r['updated_at']),
  };
}

/**
 * A column of our own JSON; corrupt reads as empty rather than throwing
 * (error-safety audit, round 3). Boot reads every running row to mark it
 * interrupted, and one cut-short row made every start fail.
 */
function json<T>(text: unknown, empty: T): T {
  if (typeof text !== 'string' || text === '') return empty;
  try { const v = JSON.parse(text) as unknown; return v === null || typeof v !== 'object' ? empty : v as T; } catch { return empty; }
}

function rowToRun(r: Record<string, unknown>): WorkflowRun {
  return {
    id: String(r['id']), name: String(r['name']), version: Number(r['version']),
    trigger: String(r['trigger']) as WorkflowRun['trigger'],
    args: json<Record<string, string>>(r['args'], {}),
    status: String(r['status']) as WorkflowRun['status'],
    nodes: json<WorkflowRun['nodes']>(r['nodes'], {}),
    error: (r['error'] as string | null) ?? null,
    awaitingNode: (r['awaiting_node'] as string | null) ?? null,
    awaitingApprovalId: (r['awaiting_approval_id'] as string | null) ?? null,
    pausedMs: Number(r['paused_ms'] ?? 0),
    startedAt: String(r['started_at']),
    endedAt: (r['ended_at'] as string | null) ?? null,
    plan: json<RunPlan | null>(r['plan'], null),
  };
}

/** How many saves of one workflow are kept. */
const VERSIONS_KEPT = 30;

function rowToGrant(r: Record<string, unknown>): GrantRow {
  return {
    workflow: String(r['workflow']), nodeId: String(r['node_id']), hash: String(r['hash']),
    approvalId: String(r['approval_id']), status: String(r['status']) as GrantRow['status'],
    createdAt: String(r['created_at']),
  };
}

export class WorkflowStore {
  constructor(private readonly db: Database.Database) {}

  put(input: { name: string; spec: string; source: string }): WorkflowRow {
    const existing = this.get(input.name);
    const at = now();
    this.db.prepare(`
      INSERT INTO workflows (name, spec, version, source, created_at, updated_at)
      VALUES (@name, @spec, @version, @source, @createdAt, @updatedAt)
      ON CONFLICT(name) DO UPDATE SET
        spec = excluded.spec, version = excluded.version,
        source = excluded.source, updated_at = excluded.updated_at
    `).run({
      name: input.name, spec: input.spec, version: (existing?.version ?? 0) + 1,
      source: input.source, createdAt: existing?.createdAt ?? at, updatedAt: at,
    });
    const saved = this.get(input.name)!;
    // History (round 2): every save, the last thirty per workflow.
    this.db.prepare('INSERT OR REPLACE INTO workflow_versions (name, version, spec, source, saved_at) VALUES (?, ?, ?, ?, ?)')
      .run(saved.name, saved.version, saved.spec, saved.source, at);
    this.db.prepare('DELETE FROM workflow_versions WHERE name = ? AND version <= ?').run(saved.name, saved.version - VERSIONS_KEPT);
    return saved;
  }

  listVersions(name: string): { version: number; source: string; savedAt: string }[] {
    return (this.db.prepare('SELECT version, source, saved_at FROM workflow_versions WHERE name = ? ORDER BY version DESC').all(name) as Record<string, unknown>[])
      .map((r) => ({ version: Number(r['version']), source: String(r['source']), savedAt: String(r['saved_at']) }));
  }

  getVersion(name: string, version: number): { version: number; spec: string; source: string; savedAt: string } | null {
    const r = this.db.prepare('SELECT * FROM workflow_versions WHERE name = ? AND version = ?').get(name, version) as Record<string, unknown> | undefined;
    return r ? { version: Number(r['version']), spec: String(r['spec']), source: String(r['source']), savedAt: String(r['saved_at']) } : null;
  }

  get(name: string): WorkflowRow | null {
    const r = this.db.prepare('SELECT * FROM workflows WHERE name = ?').get(name) as Record<string, unknown> | undefined;
    return r ? rowToWorkflow(r) : null;
  }

  list(): WorkflowRow[] {
    return (this.db.prepare('SELECT * FROM workflows ORDER BY name').all() as Record<string, unknown>[]).map(rowToWorkflow);
  }

  /** The workflow, its runs and its grants. The schedule automation is the book's job. */
  remove(name: string): boolean {
    return this.db.transaction(() => {
      const ids = (this.db.prepare('SELECT id FROM workflow_runs WHERE name = ?').all(name) as { id: string }[]).map((r) => r.id);
      for (const id of ids) this.forgetSessions(id);
      this.db.prepare('DELETE FROM workflow_runs WHERE name = ?').run(name);
      this.db.prepare('DELETE FROM workflow_grants WHERE workflow = ?').run(name);
      this.db.prepare('DELETE FROM workflow_versions WHERE name = ?').run(name);
      return this.db.prepare('DELETE FROM workflows WHERE name = ?').run(name).changes > 0;
    })();
  }

  putRun(run: WorkflowRun): void {
    this.db.prepare(`
      INSERT INTO workflow_runs (
        id, name, version, trigger, args, status, nodes, error,
        awaiting_node, awaiting_approval_id, paused_ms, started_at, ended_at, plan
      ) VALUES (
        @id, @name, @version, @trigger, @args, @status, @nodes, @error,
        @awaitingNode, @awaitingApprovalId, @pausedMs, @startedAt, @endedAt, @plan
      )
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status, nodes = excluded.nodes, error = excluded.error,
        awaiting_node = excluded.awaiting_node, awaiting_approval_id = excluded.awaiting_approval_id,
        paused_ms = excluded.paused_ms, ended_at = excluded.ended_at
    `).run({
      id: run.id, name: run.name, version: run.version, trigger: run.trigger,
      args: JSON.stringify(run.args), status: run.status, nodes: JSON.stringify(run.nodes),
      error: run.error, awaitingNode: run.awaitingNode, awaitingApprovalId: run.awaitingApprovalId,
      pausedMs: run.pausedMs, startedAt: run.startedAt, endedAt: run.endedAt,
      plan: run.plan ? JSON.stringify(run.plan) : null,
    });
  }

  getRun(id: string): WorkflowRun | null {
    const r = this.db.prepare('SELECT * FROM workflow_runs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? rowToRun(r) : null;
  }

  listRuns(name: string, limit = 50): WorkflowRun[] {
    return (this.db.prepare('SELECT * FROM workflow_runs WHERE name = ? ORDER BY started_at DESC LIMIT ?')
      .all(name, Math.min(limit, 200)) as Record<string, unknown>[]).map(rowToRun);
  }

  runningRuns(): WorkflowRun[] {
    return (this.db.prepare("SELECT * FROM workflow_runs WHERE status = 'running'").all() as Record<string, unknown>[]).map(rowToRun);
  }

  runAwaiting(approvalId: string): WorkflowRun | null {
    const r = this.db.prepare("SELECT * FROM workflow_runs WHERE awaiting_approval_id = ? AND status = 'awaiting-approval'")
      .get(approvalId) as Record<string, unknown> | undefined;
    return r ? rowToRun(r) : null;
  }

  /** Older than `cutoff`, except the newest `keep` of each workflow. Returns the ids removed. */
  pruneRuns(cutoff: string, keep = 20): string[] {
    const rows = this.db.prepare(`
      SELECT id FROM workflow_runs r
      WHERE started_at < ? AND status NOT IN ('running', 'awaiting-approval')
        AND id NOT IN (
          SELECT id FROM workflow_runs r2 WHERE r2.name = r.name ORDER BY started_at DESC LIMIT ?
        )
    `).all(cutoff, keep) as { id: string }[];
    const ids = rows.map((r) => r.id);
    if (ids.length > 0) {
      const del = this.db.prepare('DELETE FROM workflow_runs WHERE id = ?');
      this.db.transaction(() => { for (const id of ids) { del.run(id); this.forgetSessions(id); } })();
    }
    return ids;
  }

  /**
   * A node's output in the latest run of a workflow that started before
   * `before` and in which that node worked (round 3, the `changed` check).
   * Twenty back at most: pruning keeps twenty of each workflow.
   */
  lastOutput(name: string, nodeId: string, before: string): { runId: string; output: string } | null {
    const rows = this.db.prepare(
      'SELECT id, nodes FROM workflow_runs WHERE name = ? AND started_at < ? ORDER BY started_at DESC LIMIT 20',
    ).all(name, before) as { id: string; nodes: string }[];
    for (const row of rows) {
      const r = json<WorkflowRun['nodes']>(row.nodes, {})[nodeId];
      if (r && !r.skipped && r.ok) return { runId: row.id, output: r.output };
    }
    return null;
  }

  /** Writes a draft as it stands, every time it changes (round 3). */
  putDraft(d: DraftRow): void {
    this.db.prepare(`
      INSERT INTO workflow_drafts (id, kind, workflow, prompt, status, steps, result, error, started_at, ended_at, taken)
      VALUES (@id, @kind, @workflow, @prompt, @status, @steps, @result, @error, @startedAt, @endedAt, @taken)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, steps = excluded.steps, result = excluded.result,
        error = excluded.error, ended_at = excluded.ended_at, taken = excluded.taken
    `).run({
      ...d, steps: JSON.stringify(d.steps), result: d.result === null || d.result === undefined ? null : JSON.stringify(d.result), taken: d.taken ? 1 : 0,
    });
  }

  /** Every kept draft, oldest first. */
  listDrafts(): DraftRow[] {
    return (this.db.prepare('SELECT * FROM workflow_drafts ORDER BY started_at, rowid').all() as Record<string, unknown>[]).map((r) => ({
      id: String(r['id']), kind: String(r['kind']) === 'change' ? 'change' : 'create',
      workflow: (r['workflow'] as string | null) ?? null, prompt: String(r['prompt']),
      status: String(r['status']) as DraftRow['status'], steps: json<string[]>(r['steps'], []),
      result: typeof r['result'] === 'string' ? json<unknown>(r['result'], null) : null,
      error: (r['error'] as string | null) ?? null, startedAt: String(r['started_at']),
      endedAt: (r['ended_at'] as string | null) ?? null, taken: Number(r['taken']) === 1,
    }));
  }

  deleteDraft(id: string): void {
    this.db.prepare('DELETE FROM workflow_drafts WHERE id = ?').run(id);
  }

  /** Run ids of one workflow, so a caller can remove their directories with the rows. */
  runIds(name: string): string[] {
    return (this.db.prepare('SELECT id FROM workflow_runs WHERE name = ?').all(name) as { id: string }[]).map((r) => r.id);
  }

  /**
   * The sessions a run's prompt nodes opened (`workflow:<run>:<node>`,
   * runners.ts). Nothing resumes them once the run is gone, and nothing else
   * ever pruned them. A range on the key uses its index; ';' follows ':'.
   */
  private forgetSessions(runId: string): void {
    this.db.prepare('DELETE FROM sessions WHERE key >= ? AND key < ?').run(`workflow:${runId}:`, `workflow:${runId};`);
  }

  putGrant(g: Omit<GrantRow, 'createdAt'>): void {
    this.db.prepare(`
      INSERT INTO workflow_grants (workflow, node_id, hash, approval_id, status, created_at)
      VALUES (@workflow, @nodeId, @hash, @approvalId, @status, @createdAt)
      ON CONFLICT(workflow, node_id) DO UPDATE SET
        hash = excluded.hash, approval_id = excluded.approval_id, status = excluded.status
    `).run({ ...g, createdAt: now() });
  }

  grant(workflow: string, nodeId: string): GrantRow | null {
    const r = this.db.prepare('SELECT * FROM workflow_grants WHERE workflow = ? AND node_id = ?')
      .get(workflow, nodeId) as Record<string, unknown> | undefined;
    return r ? rowToGrant(r) : null;
  }

  grantsFor(workflow: string): GrantRow[] {
    return (this.db.prepare('SELECT * FROM workflow_grants WHERE workflow = ? ORDER BY node_id').all(workflow) as Record<string, unknown>[]).map(rowToGrant);
  }

  grantByApproval(approvalId: string): GrantRow | null {
    const r = this.db.prepare('SELECT * FROM workflow_grants WHERE approval_id = ?').get(approvalId) as Record<string, unknown> | undefined;
    return r ? rowToGrant(r) : null;
  }

  deleteGrant(workflow: string, nodeId: string): void {
    this.db.prepare('DELETE FROM workflow_grants WHERE workflow = ? AND node_id = ?').run(workflow, nodeId);
  }
}
