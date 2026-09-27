import { randomUUID } from 'node:crypto';

/**
 * Revert, and why it is not Undo (D-14).
 *
 * Design §5 offers "undo over confirm" — execute immediately, show a 5–10 second
 * Undo. That is a presence-assuming pattern: it works when the owner is looking at
 * the screen, and a calendar event written at 03:00 has nobody watching a toast.
 *
 * So there are two mechanisms with two names:
 *
 *   Undo    the owner acts in the UI, 5–10s window, then it commits.
 *   Revert  Cleopatra acts unattended, and the control stays live for as long as
 *           the action remains reversible — not for ten seconds.
 *
 * The forcing function: a tier-2 tool must declare how to undo itself. "Reversible"
 * with no implemented reversal is tier 3 wearing a disguise, and `registerTier2`
 * refuses to accept one without an inverse.
 */

export type RevertState = 'available' | 'done' | 'expired' | 'impossible';

export interface RevertHandle {
  id: string;
  /** Owner-facing description of what would be undone. */
  describes: string;
  state: RevertState;
  createdAt: Date;
}

export interface ReversibleAction<T> {
  /** What happened, in the owner's words. */
  describes: string;
  /** Everything needed to undo it. */
  receipt: T;
  /** Performs the reversal. Throws if it cannot. */
  revert: (receipt: T) => Promise<void>;
  /** Null means reversible indefinitely. */
  reversibleForMs?: number;
}

export class NotReversible extends Error {
  constructor(tool: string) {
    super(
      `Tool "${tool}" was registered as tier 2 without an inverse. A tier-2 action ` +
        `must be undoable; if it cannot be undone it is tier 3 (D-14).`,
    );
    this.name = 'NotReversible';
  }
}

export class RevertBook {
  /**
   * In memory, and it cannot be otherwise (D-71).
   *
   * A handle holds the *inverse* as a closure — the function that puts the
   * thing back. A closure cannot be written to SQLite, so unlike `ApprovalBook`
   * (which restores from disk because a pending approval is data) an undo
   * cannot survive the process that recorded it.
   *
   * That is a real limit and the danger is silence: an empty Undo list reads
   * exactly like "nothing to undo" when it means "the thing you could have
   * undone died with the restart". The screen says which, which is the whole of
   * the fix that is available without changing what a tier-2 registration is.
   */
  private readonly handles = new Map<string, { handle: RevertHandle; action: ReversibleAction<unknown> }>();

  /** When this book was created — i.e. when the current process started. */
  private readonly since = new Date(this.nowOrDefault());

  constructor(private readonly now: () => number = Date.now) {}

  private nowOrDefault(): number {
    return (this.now ?? Date.now)();
  }

  /**
   * Since when this book can undo anything (D-71).
   *
   * Sent with the list so a screen can say "since she started" rather than
   * leaving an empty list to be read as "nothing happened".
   */
  recordingSince(): Date {
    return this.since;
  }

  /** Called after a tier-2 action succeeds. */
  record<T>(action: ReversibleAction<T>): RevertHandle {
    const handle: RevertHandle = {
      id: randomUUID(),
      describes: action.describes,
      state: 'available',
      createdAt: new Date(this.now()),
    };
    this.handles.set(handle.id, { handle, action: action as ReversibleAction<unknown> });
    return handle;
  }

  get(id: string): RevertHandle | undefined {
    const entry = this.handles.get(id);
    if (!entry) return undefined;

    // Expiry is evaluated lazily, so a handle that has aged out reports honestly
    // even if nothing swept it.
    const { handle, action } = entry;
    if (
      handle.state === 'available' &&
      action.reversibleForMs !== undefined &&
      this.now() - handle.createdAt.getTime() > action.reversibleForMs
    ) {
      handle.state = 'expired';
    }
    return handle;
  }

  async revert(id: string): Promise<void> {
    const entry = this.handles.get(id);
    if (!entry) throw new Error(`No such reversible action: ${id}`);

    const handle = this.get(id)!;
    if (handle.state !== 'available') {
      throw new Error(`That action can no longer be reverted (${handle.state}).`);
    }

    await entry.action.revert(entry.action.receipt);
    handle.state = 'done';
  }

  available(): RevertHandle[] {
    return [...this.handles.keys()].map((id) => this.get(id)!).filter((h) => h.state === 'available');
  }
}

/**
 * Guards the rule at registration time rather than at call time — a tool missing
 * its inverse should fail the build, not fail the night it is first used.
 */
export function registerTier2<T>(
  tool: string,
  action: Partial<ReversibleAction<T>>,
): ReversibleAction<T> {
  if (typeof action.revert !== 'function') throw new NotReversible(tool);
  if (!action.describes) throw new NotReversible(tool);
  return action as ReversibleAction<T>;
}
