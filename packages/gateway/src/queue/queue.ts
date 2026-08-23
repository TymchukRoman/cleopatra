import type { Store, TaskRow, CreateTaskInput } from '../store/store.js';
import type { EventBus } from '../bus/bus.js';

/**
 * Durable task queue (Concerns §12).
 *
 * Every piece of work becomes a row before it becomes a promise, so a crash loses
 * at most the in-flight attempt rather than the request. Delivery is at-least-once
 * and dedupe happens at creation, so handlers do not each have to remember whether
 * they already sent that reply.
 *
 * The admission gate is how the quota governor defers work *without failing it*
 * (D-09): a deferred task goes back in line rather than into the failure count.
 */

export type Handler = (task: TaskRow) => Promise<unknown>;

export interface AdmissionDecision {
  admit: boolean;
  reason?: string;
}

export interface QueueOptions {
  maxAttempts: number;
  baseBackoffMs: number;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class TaskQueue {
  private readonly handlers = new Map<string, Handler>();
  private gate: () => AdmissionDecision = () => ({ admit: true });

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly options: QueueOptions = { maxAttempts: 3, baseBackoffMs: 250 },
  ) {}

  handle(source: string, handler: Handler): void {
    this.handlers.set(source, handler);
  }

  setAdmissionGate(gate: () => AdmissionDecision): void {
    this.gate = gate;
  }

  enqueue(input: CreateTaskInput): TaskRow {
    const task = this.store.createTask(input);
    this.bus.emit('task.queued', { taskId: task.id, source: task.source });
    return task;
  }

  /**
   * A hard kill leaves tasks stranded in `running`. On startup they are failed
   * rather than left invisible — the retry path then decides whether to try again.
   */
  recoverOrphans(): number {
    let recovered = 0;
    for (const state of ['routing', 'running', 'steering'] as const) {
      for (const task of this.store.listTasks({ state })) {
        this.store.transition(task.id, 'failed', { reason: 'orphaned by restart' });
        recovered += 1;
      }
    }
    return recovered;
  }

  /** Deferred work returns to the line once the governor opens the gate. */
  requeueDeferred(): number {
    const deferred = this.store.listTasks({ state: 'deferred_quota' });
    for (const task of deferred) {
      this.store.transition(task.id, 'queued', { reason: 'gate reopened' });
    }
    return deferred.length;
  }

  /** Processes everything currently runnable. Returns how many tasks it settled. */
  async drain(): Promise<number> {
    let settled = 0;
    for (;;) {
      const next = this.store.listTasks({ state: 'queued' }).at(-1);
      if (!next) break;

      const decision = this.gate();
      if (!decision.admit) {
        this.store.transition(next.id, 'deferred_quota', { reason: decision.reason ?? 'gate closed' });
        this.bus.emit('task.deferred', { taskId: next.id, reason: decision.reason ?? 'gate closed' });
        continue;
      }

      await this.runOnce(next);
      settled += 1;
    }
    return settled;
  }

  private async runOnce(task: TaskRow): Promise<void> {
    const handler = this.handlers.get(task.source);

    if (!handler) {
      // Failing loudly beats spinning forever on work nothing can do.
      this.store.transition(task.id, 'routing', { reason: 'dequeued' });
      this.store.transition(task.id, 'failed', { reason: `no handler for source: ${task.source}` });
      this.bus.emit('task.failed', { taskId: task.id, error: `no handler for source: ${task.source}` });
      return;
    }

    for (let attempt = 1; attempt <= this.options.maxAttempts; attempt += 1) {
      const current = this.store.getTask(task.id);
      if (!current) return;

      if (current.state === 'queued') this.store.transition(task.id, 'routing', { reason: 'dequeued' });
      this.store.transition(task.id, 'running', { reason: `attempt ${attempt}` });
      this.store.incrementAttempts(task.id);
      this.bus.emit('task.started', { taskId: task.id });

      try {
        const result = await handler(current);
        this.store.transition(task.id, 'done', { reason: 'handler returned' });
        this.bus.emit('task.finished', { taskId: task.id, result });
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const exhausted = attempt >= this.options.maxAttempts;
        this.store.transition(task.id, 'failed', { reason: message });

        if (exhausted) {
          this.bus.emit('task.failed', { taskId: task.id, error: message });
          return;
        }
        // Bounded exponential backoff, then a legal failed -> queued retry.
        await sleep(this.options.baseBackoffMs * 2 ** (attempt - 1));
        this.store.transition(task.id, 'queued', { reason: `retry ${attempt + 1}` });
      }
    }
  }
}
