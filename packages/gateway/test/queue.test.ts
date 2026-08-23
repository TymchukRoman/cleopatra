import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Store } from '../src/store/store.js';
import { EventBus } from '../src/bus/bus.js';
import { TaskQueue } from '../src/queue/queue.js';

let store: Store;
let bus: EventBus;
let queue: TaskQueue;

beforeEach(() => {
  store = Store.open(':memory:');
  bus = new EventBus();
  queue = new TaskQueue(store, bus, { maxAttempts: 3, baseBackoffMs: 10 });
});

describe('EventBus', () => {
  it('delivers to subscribers of that event only', () => {
    const a = vi.fn(); const b = vi.fn();
    bus.on('task.finished', a);
    bus.on('approval.needed', b);
    bus.emit('task.finished', { taskId: 't1' });
    expect(a).toHaveBeenCalledOnce();
    expect(b).not.toHaveBeenCalled();
  });

  it('does not let one bad subscriber stop the others', () => {
    const good = vi.fn();
    bus.on('task.finished', () => { throw new Error('subscriber exploded'); });
    bus.on('task.finished', good);
    expect(() => bus.emit('task.finished', { taskId: 't1' })).not.toThrow();
    expect(good).toHaveBeenCalledOnce();
  });

  it('unsubscribes', () => {
    const fn = vi.fn();
    const off = bus.on('task.finished', fn);
    off();
    bus.emit('task.finished', { taskId: 't1' });
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('TaskQueue', () => {
  it('runs a handler and finishes the task', async () => {
    queue.handle('echo', async () => 'done');
    const t = queue.enqueue({ source: 'echo', payload: { text: 'hi' } });
    await queue.drain();
    expect(store.getTask(t.id)?.state).toBe('done');
  });

  it('is idempotent — the same dedupe key enqueues once', async () => {
    const seen = vi.fn();
    queue.handle('echo', async () => { seen(); });
    queue.enqueue({ source: 'echo', payload: {}, dedupeKey: 'k1' });
    queue.enqueue({ source: 'echo', payload: {}, dedupeKey: 'k1' });
    await queue.drain();
    expect(seen).toHaveBeenCalledOnce();
  });

  it('retries a failing handler up to the cap, then gives up', async () => {
    const attempt = vi.fn(async () => { throw new Error('nope'); });
    queue.handle('flaky', attempt);
    const t = queue.enqueue({ source: 'flaky', payload: {} });
    await queue.drain();
    expect(attempt).toHaveBeenCalledTimes(3);
    expect(store.getTask(t.id)?.state).toBe('failed');
  });

  it('fails a task with no registered handler instead of spinning on it', async () => {
    const t = queue.enqueue({ source: 'nobody-handles-this', payload: {} });
    await queue.drain();
    expect(store.getTask(t.id)?.state).toBe('failed');
  });

  it('emits lifecycle events other features can subscribe to', async () => {
    const finished = vi.fn();
    bus.on('task.finished', finished);
    queue.handle('echo', async () => 'ok');
    queue.enqueue({ source: 'echo', payload: {} });
    await queue.drain();
    expect(finished).toHaveBeenCalledOnce();
  });

  it('honours a gate that defers work rather than failing it (D-09)', async () => {
    queue.handle('echo', async () => 'ok');
    queue.setAdmissionGate(() => ({ admit: false, reason: 'below reserve floor' }));
    const t = queue.enqueue({ source: 'echo', payload: {} });
    await queue.drain();
    expect(store.getTask(t.id)?.state).toBe('deferred_quota');
  });

  it('picks deferred work back up once the gate opens', async () => {
    queue.handle('echo', async () => 'ok');
    queue.setAdmissionGate(() => ({ admit: false, reason: 'x' }));
    const t = queue.enqueue({ source: 'echo', payload: {} });
    await queue.drain();
    queue.setAdmissionGate(() => ({ admit: true }));
    queue.requeueDeferred();
    await queue.drain();
    expect(store.getTask(t.id)?.state).toBe('done');
  });

  it('recovers orphaned in-flight tasks after a crash', async () => {
    // A task left mid-run by a hard kill must not sit invisible forever.
    const t = queue.enqueue({ source: 'echo', payload: {} });
    store.transition(t.id, 'routing');
    store.transition(t.id, 'running');
    const recovered = queue.recoverOrphans();
    expect(recovered).toBe(1);
    expect(store.getTask(t.id)?.state).toBe('failed');
  });
});
