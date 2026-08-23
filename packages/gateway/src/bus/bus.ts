/**
 * Internal pub/sub (Blueprint §1).
 *
 * Features subscribe to events instead of calling each other. The rule that earns
 * its keep: one subscriber throwing must not stop the others, because the emitter
 * has no idea who is listening and should not be able to be broken by them.
 */

export interface EventMap {
  'task.queued': { taskId: string; source: string };
  'task.started': { taskId: string };
  'task.finished': { taskId: string; result?: unknown };
  'task.failed': { taskId: string; error: string };
  'task.deferred': { taskId: string; reason: string };
  'approval.needed': { taskId: string; approvalId: string };
  'message.received': { channel: string; taskId: string };
  'capability.changed': { id: string };
}

export type EventName = keyof EventMap;
type Handler<E extends EventName> = (payload: EventMap[E]) => void;
export type Unsubscribe = () => void;

export class EventBus {
  private readonly handlers = new Map<EventName, Set<(p: never) => void>>();
  private readonly onError: (e: unknown, event: EventName) => void;

  constructor(onError?: (e: unknown, event: EventName) => void) {
    this.onError =
      onError ??
      ((e, event) => {
        // Deliberately not rethrown. Swallowing is wrong too, so it is reported.
        console.error(JSON.stringify({ event: 'bus_subscriber_error', on: event, error: String(e) }));
      });
  }

  on<E extends EventName>(event: E, handler: Handler<E>): Unsubscribe {
    let set = this.handlers.get(event);
    if (!set) { set = new Set(); this.handlers.set(event, set); }
    set.add(handler as (p: never) => void);
    return () => { set.delete(handler as (p: never) => void); };
  }

  emit<E extends EventName>(event: E, payload: EventMap[E]): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        (handler as Handler<E>)(payload);
      } catch (err) {
        this.onError(err, event);
      }
    }
  }
}
