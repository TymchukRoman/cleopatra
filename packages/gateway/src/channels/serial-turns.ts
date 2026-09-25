/**
 * Turns, one at a time, off the channel's own update loop (gateway audit A5).
 *
 * grammY awaits each update's handler before it reads the next. A turn can
 * take minutes, so a `/killswitch` or an Approve press sent while one ran
 * waited for it to end, which is exactly when neither is any use. Turns are
 * chained here instead: they keep their order among themselves (a second
 * message is still answered after the first), and the handler returns at once
 * so commands and buttons are read as they arrive.
 */
export class SerialTurns {
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly onError: (err: unknown) => void) {}

  enqueue(turn: () => Promise<void>): void {
    this.tail = this.tail.then(turn).catch((err: unknown) => { this.onError(err); });
  }

  /** Resolves when everything enqueued so far has settled. */
  idle(): Promise<void> {
    return this.tail;
  }
}

/** Slash commands never reach a model and must work mid-turn; they skip the queue. */
export function answersAtOnce(text: string): boolean {
  return text.trimStart().startsWith('/');
}
