/**
 * Steerable long-running tasks (Blueprint §8).
 *
 * The ChatGPT-agent interaction model at small scale: while a long job runs you
 * can ask what it is doing, inject a clarification it picks up without losing
 * progress, or stop it and keep the partial output.
 *
 * The design point that makes this work is that **notes queue rather than
 * interrupt**. A note delivered mid-tool-call would either be dropped or corrupt
 * the call; delivered at the next turn boundary it is simply more context. So
 * "steer" means "leave a message for the next turn", not "interrupt now".
 */

export interface SteeringNote {
  text: string;
  at: Date;
  delivered: boolean;
}

export interface ProgressStep {
  what: string;
  at: Date;
}

export type RunControl = 'continue' | 'stop';

export class SteerableRun {
  private readonly notes: SteeringNote[] = [];
  private readonly steps: ProgressStep[] = [];
  private control: RunControl = 'continue';
  private partial = '';

  constructor(
    readonly taskId: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Queued for the next turn boundary, never delivered mid-call. */
  steer(text: string): void {
    this.notes.push({ text, at: new Date(this.now()), delivered: false });
  }

  /** Called at each turn boundary. Returns notes to fold into the next prompt. */
  collectNotes(): string[] {
    const pending = this.notes.filter((n) => !n.delivered);
    for (const note of pending) note.delivered = true;
    return pending.map((n) => n.text);
  }

  recordStep(what: string): void {
    this.steps.push({ what, at: new Date(this.now()) });
  }

  /** Checkpointed as it goes, so stopping still leaves something usable. */
  recordPartial(text: string): void {
    this.partial = text;
  }

  stop(): void {
    this.control = 'stop';
  }

  shouldStop(): boolean {
    return this.control === 'stop';
  }

  /** What `/status` answers while the job is still running. */
  progress(): { steps: ProgressStep[]; elapsedMs: number; pendingNotes: number; currentStep: string | null } {
    const first = this.steps[0];
    return {
      steps: [...this.steps],
      elapsedMs: first ? this.now() - first.at.getTime() : 0,
      pendingNotes: this.notes.filter((n) => !n.delivered).length,
      currentStep: this.steps.at(-1)?.what ?? null,
    };
  }

  /** Partial output survives a stop — that is the point of checkpointing. */
  partialOutput(): string {
    return this.partial;
  }
}
