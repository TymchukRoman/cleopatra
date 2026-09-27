/**
 * What a run cost and why it ran the way it did (D-08, D-49).
 *
 * Three complaints with one cause. The router picks a model and an engine on
 * rules nobody can see; the CLI reports a cost that is recorded and never shown;
 * and a run that stopped early says "failed" whether it was denied, ran out of
 * turns, or could not reach a provider. All three are the same missing object —
 * nothing wrote down what happened, so nothing could say it afterwards.
 *
 * ## Cost is recorded, never a gate
 *
 * D-08 is explicit: budgets are turns, tokens and wall-clock, never dollars. So
 * this carries `costUsd` for display and nothing consults it before running.
 * It is also *imputed* — the CLI reports a subscription run's notional price,
 * and reports one for a local run too, where it is pure fiction. A local run
 * therefore records `null`, because showing the owner a number for something
 * that cost them nothing is worse than showing them nothing.
 */

export interface RunReceipt {
  /** Which engine actually answered. */
  engine: string;
  model: string;
  effort: string;
  /** The router's own sentence. Why this model, in words. */
  why: string;
  turns: number;
  tokens: number;
  /** Imputed by the CLI, and null for a local run where it means nothing. */
  costUsd: number | null;
  /** `end`, `max_turns`, `max_tokens`, `timeout`, `error`, `quota`, … */
  stoppedBy: string;
  /**
   * What of the owner's fed the answer (ledger #112).
   *
   * The receipt said how she answered and never what she answered *from*, so a
   * reply grounded in three of the owner's documents looked exactly like one
   * the model invented. An empty list is a real and useful answer.
   */
  sources?: { kind: string; ref: string }[];
  /**
   * Which profile the run was given (D-60).
   *
   * The D-02 boundary, and the thing that decides what she could actually do.
   * It was carried on `TurnOutcome` and shown nowhere — so when a run answered
   * "I cannot monitor that", the reason was a profile choice the owner had no
   * way to see. That is exactly how `chooseProfile` sending every "watch this
   * page" to `web-research` stayed invisible while its tests passed.
   *
   * Optional: activities that never route (a backup, a link being filed) have
   * no profile, and inventing one would be worse than leaving it out.
   */
  profile?: string;
}

/**
 * Why a run ended, in a sentence the owner can act on.
 *
 * Every one of these used to surface as "failed", which is true and useless: it
 * conflates "I was denied permission", "I ran out of room to think" and "there
 * was no model to talk to", and those want three different responses from the
 * person reading them.
 */
export function describeStop(stoppedBy: string, error?: string | null): string {
  switch (stoppedBy) {
    case 'end':
      return 'Finished.';
    case 'max_turns':
      return 'Stopped at its turn ceiling — it was still working. Ask again with more room, '
        + 'or break the task into smaller pieces.';
    case 'max_tokens':
      return 'Stopped at its token ceiling. The task needed more context than it was given.';
    case 'timeout':
      return 'Stopped on the wall clock. It was taking longer than the budget allowed.';
    case 'stopped':
      return 'Stopped at your request. Whatever it had written is kept.';
    case 'toolset':
      return 'Refused to start — the CLI offered a tool it should not have. '
        + 'Run `cleo doctor`: the deny list is out of date with this CLI version.';
    case 'quota':
      return 'Not started — the quota window is exhausted. The local engine uses none of it.';
    case 'no-provider':
      return 'Not started — no model could be reached. Check the engine in Settings.';
    case 'denied':
      return 'Stopped because you denied the request it was waiting on.';
    case 'awaiting-approval':
      return 'Paused, waiting for you to approve or deny a request.';
    case 'error':
      return error ? `Failed: ${error}` : 'Failed for a reason it did not report.';
    default:
      return error ?? `Stopped (${stoppedBy}).`;
  }
}

/** Whether an outcome is a genuine problem or an ordinary ceiling. */
export function isFault(stoppedBy: string): boolean {
  // `toolset` is a genuine fault and the loudest kind: the lock did not engage,
  // so every run is refused until the deny list is brought up to date (D-31).
  return stoppedBy === 'error' || stoppedBy === 'no-provider' || stoppedBy === 'toolset';
}

/**
 * The receipt as one line, for a card that has room for one.
 *
 * The engine is named only when it is not the default. "Thinking with
 * claude-opus-5" and "thinking with qwen3:14b" are different enough facts that
 * conflating them hides the one the owner just chose — but writing
 * "(claude-subscription)" after every ordinary run is furniture.
 */
export function describeReceipt(receipt: RunReceipt): string {
  const where = receipt.engine === 'claude-subscription' ? '' : ` on ${receipt.engine}`;
  const parts = [`${receipt.model}${where}`, `${receipt.turns} turns`];

  if (receipt.tokens > 0) parts.push(`${receipt.tokens.toLocaleString()} tokens`);
  // Sub-cent runs are the common case, and "$0.00" reads as free rather than small.
  if (receipt.costUsd !== null && receipt.costUsd > 0) {
    parts.push(receipt.costUsd < 0.01 ? '<$0.01' : `$${receipt.costUsd.toFixed(2)}`);
  }
  /**
   * And what it drew on (ledger #112).
   *
   * Counted rather than listed: the receipt is one line under a card, and four
   * filenames in it would push the model and the token count off the end. The
   * names are on the card itself, where there is room.
   *
   * Silent when nothing was used — which is most answers, and is exactly the
   * fact worth being able to see.
   */
  const used = receipt.sources?.length ?? 0;
  if (used > 0) parts.push(`${used} source${used === 1 ? '' : 's'}`);

  return parts.join(' · ');
}
