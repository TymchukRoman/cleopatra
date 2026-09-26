import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { DraftStopped, type DraftRequest, type DraftResult } from './author.js';
import type { ActivityBook } from '../activity/activity.js';
import type { WorkflowBook } from './book.js';
import type { DraftRow, WorkflowStore } from '../store/workflows.js';

/**
 * Drafts in the background (workflow author spec §6).
 *
 * A draft takes the local model a minute or three, so the screen asks for
 * one, then looks again; the card on Home narrates it meanwhile. The editor's
 * Save is still where anything becomes the owner's (D-151).
 *
 * Written down as it goes (owner report, round 3): a draft is the server's
 * work, and no screen's refresh or close may lose it. A made one waits in the
 * Workflows list until it is saved or dismissed, however long that takes; one
 * that was being made when she stopped is kept as stopped, not forgotten.
 */

export type DraftStatus = 'working' | 'ready' | 'failed' | 'stopped';

export interface DraftView {
  id: string;
  status: DraftStatus;
  kind: 'create' | 'change';
  /** The workflow being changed, for a change. */
  workflow: string | null;
  prompt: string;
  steps: string[];
  startedAt: string;
  endedAt: string | null;
  result: DraftResult | null;
  error: string | null;
}

export interface DraftBookDeps {
  author: { draft(req: DraftRequest): Promise<DraftResult> };
  activities?: Pick<ActivityBook, 'start' | 'step' | 'finish' | 'fail'> | undefined;
  /** Where drafts are kept; in memory only without one (tests). */
  store?: Pick<WorkflowStore, 'putDraft' | 'listDrafts' | 'deleteDraft'> | undefined;
  now?: () => number;
}

/** Finished drafts kept at most; the oldest go first. */
const KEEP = 50;
/** A change the editor has taken is applied there; it goes after this. */
const TAKEN_CHANGE_MS = 30 * 60_000;
export const MAX_PROMPT = 2_000;

/** `taken`: a ready draft the screen has fetched, so it is not offered again. */
interface Entry { view: DraftView; controller: AbortController; at: number; taken: boolean }

export class DraftBook {
  private readonly drafts = new Map<string, Entry>();
  constructor(private readonly deps: DraftBookDeps) {
    for (const row of deps.store?.listDrafts() ?? []) {
      const { taken, result, ...rest } = row;
      // Written by this book from an author answer; read back as that.
      const view: DraftView = { ...rest, result: (result ?? null) as DraftResult | null };
      const entry: Entry = { view, controller: new AbortController(), at: Date.parse(row.endedAt ?? row.startedAt) || this.now(), taken };
      if (view.status === 'working') {
        view.status = 'stopped';
        view.error = 'Stopped when Cleo restarted. Try again.';
        view.endedAt = new Date(this.now()).toISOString();
        this.save(entry);
      }
      this.drafts.set(view.id, entry);
    }
  }

  private now(): number { return this.deps.now?.() ?? Date.now(); }

  private save(e: Entry): void {
    this.deps.store?.putDraft({ ...e.view, steps: [...e.view.steps], taken: e.taken } satisfies DraftRow);
  }

  private forget(id: string): void {
    this.drafts.delete(id);
    this.deps.store?.deleteDraft(id);
  }

  /**
   * A change the editor has taken goes after thirty minutes; then the oldest
   * finished beyond fifty. A made workflow waits for its owner.
   */
  private prune(): void {
    const now = this.now();
    for (const [id, e] of this.drafts) {
      if (e.view.kind === 'change' && e.taken && now - e.at > TAKEN_CHANGE_MS) this.forget(id);
    }
    const finished = [...this.drafts.entries()].filter(([, e]) => e.view.status !== 'working');
    for (const [id] of finished.slice(0, Math.max(0, finished.length - KEEP))) this.forget(id);
  }

  start(req: { prompt: string; current?: unknown; name?: string | null }): { draft: DraftView } | { busy: string } {
    this.prune();
    if ([...this.drafts.values()].some((e) => e.view.status === 'working')) {
      return { busy: 'Cleo is already drafting one. Wait for it, or stop it.' };
    }
    const id = randomUUID();
    const kind = req.current === undefined ? 'create' : 'change';
    const name = req.name ?? null;
    const view: DraftView = {
      id, status: 'working', kind, workflow: name, prompt: req.prompt, steps: [],
      startedAt: new Date(this.now()).toISOString(), endedAt: null, result: null, error: null,
    };
    const entry: Entry = { view, controller: new AbortController(), at: this.now(), taken: false };
    this.drafts.set(id, entry);
    this.save(entry);
    const card = this.deps.activities?.start({
      kind: 'workflow', label: kind === 'change' ? `Changing ${name ?? 'a workflow'} from a prompt` : 'Drafting a workflow from a prompt',
      taskId: `workflow-draft:${id}`,
    });
    void this.run(entry, req, card?.id ?? null);
    return { draft: { ...view, steps: [...view.steps] } };
  }

  private async run(entry: Entry, req: { prompt: string; current?: unknown }, card: string | null): Promise<void> {
    const { view, controller } = entry;
    const settle = (status: DraftStatus): void => { view.status = status; view.endedAt = new Date(this.now()).toISOString(); entry.at = this.now(); this.save(entry); };
    try {
      const result = await this.deps.author.draft({
        prompt: req.prompt, ...(req.current === undefined ? {} : { current: req.current }), signal: controller.signal,
        onStep: (text) => { view.steps.push(text); this.save(entry); if (card) this.deps.activities?.step(card, text); },
      });
      view.result = result;
      settle('ready');
      if (card) {
        this.deps.activities?.finish(card, { detail: result.ok
          ? 'Ready to look at. Nothing is saved until you save it.'
          : `Ready to look at, with ${result.problems.length} problem${result.problems.length === 1 ? '' : 's'} it could not fix.` });
      }
    } catch (err) {
      const stopped = err instanceof DraftStopped || controller.signal.aborted;
      view.error = stopped ? 'Stopped.' : err instanceof Error ? err.message : String(err);
      settle(stopped ? 'stopped' : 'failed');
      if (card) this.deps.activities?.fail(card, view.error);
    }
  }

  get(id: string, opts: { take?: boolean } = {}): DraftView | null {
    this.prune();
    const e = this.drafts.get(id);
    if (!e) return null;
    if (opts.take && e.view.status === 'ready' && !e.taken) { e.taken = true; this.save(e); }
    return { ...e.view, steps: [...e.view.steps] };
  }

  /** The workflows being made, and made, newest first: what the Workflows list shows (round 3). */
  list(): DraftView[] {
    this.prune();
    return [...this.drafts.values()]
      .filter((e) => e.view.kind === 'create')
      .sort((a, b) => b.view.startedAt.localeCompare(a.view.startedAt))
      .map((e) => ({ ...e.view, steps: [...e.view.steps] }));
  }

  /** Saved, or not wanted: stopped first if it is still being made. */
  dismiss(id: string): boolean {
    const e = this.drafts.get(id);
    if (!e) return false;
    if (e.view.status === 'working') e.controller.abort();
    this.forget(id);
    return true;
  }

  /**
   * The draft a screen should pick up again (review, 2026-09-26): the newest
   * for that screen that is still being made, or ready and not yet taken.
   * Leaving the Workflows screen mid-draft lost it, and every new one was
   * refused until it ended.
   */
  latest(which: { kind: 'create' } | { kind: 'change'; workflow: string }): DraftView | null {
    this.prune();
    for (const e of [...this.drafts.values()].reverse()) {
      if (e.view.kind !== which.kind) continue;
      if (which.kind === 'change' && e.view.workflow !== which.workflow) continue;
      if (e.view.status === 'working' || (e.view.status === 'ready' && !e.taken)) return { ...e.view, steps: [...e.view.steps] };
    }
    return null;
  }

  stop(id: string): boolean {
    const e = this.drafts.get(id);
    if (!e || e.view.status !== 'working') return false;
    e.controller.abort();
    return true;
  }
}

/**
 * The draft routes. Session routes only: `/api/workflow-drafts` is outside
 * the operator token's prefixes, and nothing here joins the run-token set
 * (D-01, D-02). They save nothing.
 */
export function registerDraftRoutes(app: FastifyInstance, deps: { drafts: DraftBook; book: Pick<WorkflowBook, 'get'> }): void {
  app.post('/api/workflow-drafts', async (req, reply) => {
    const body = (req.body ?? {}) as { prompt?: unknown; name?: unknown; spec?: unknown };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (prompt === '') return reply.code(400).send({ error: 'Say what the workflow should do.' });
    if (prompt.length > MAX_PROMPT) return reply.code(400).send({ error: `That is more than ${MAX_PROMPT} characters; say it shorter.` });
    let current: unknown;
    let name: string | null = null;
    if (typeof body.name === 'string' && body.name !== '') {
      name = body.name;
      current = body.spec ?? deps.book.get(body.name)?.workflow;
      if (current === undefined) return reply.code(404).send({ error: 'No workflow by that name.' });
    }
    const started = deps.drafts.start({ prompt, ...(current === undefined ? {} : { current }), name });
    if ('busy' in started) return reply.code(409).send({ error: started.busy });
    return reply.code(202).send({ draft: started.draft });
  });

  app.get('/api/workflow-drafts', async (req) => {
    const q = req.query as { workflow?: string; all?: string };
    // Every workflow being made or made, for the Workflows list (round 3).
    if (q.all) return { drafts: deps.drafts.list() };
    return { draft: deps.drafts.latest(q.workflow ? { kind: 'change', workflow: q.workflow } : { kind: 'create' }) };
  });

  app.get('/api/workflow-drafts/:id', async (req, reply) => {
    // A ready draft fetched by id has been taken: it is not offered again.
    const draft = deps.drafts.get((req.params as { id: string }).id, { take: true });
    if (!draft) return reply.code(404).send({ error: 'No draft by that id: it was saved or dismissed.' });
    return { draft };
  });

  // Saved, or not wanted: gone from the list, stopped first if still being made (round 3).
  app.post('/api/workflow-drafts/:id/dismiss', async (req, reply) => {
    if (!deps.drafts.dismiss((req.params as { id: string }).id)) return reply.code(404).send({ error: 'No draft by that id.' });
    return { ok: true };
  });

  app.delete('/api/workflow-drafts/:id', async (req, reply) => {
    if (!deps.drafts.stop((req.params as { id: string }).id)) return reply.code(404).send({ error: 'No draft by that id is being made.' });
    return { ok: true };
  });
}
