/**
 * One run per name at a time (gateway audit A3).
 *
 * A scheduled job that is still running when its next firing comes skips that
 * firing, and "Run now" on a running job is refused, rather than two copies of
 * one job racing (a watch sweep sending every alert twice, a one-off firing
 * every minute while it is still running).
 */
export class InFlight {
  private readonly running = new Set<string>();

  busy(name: string): boolean {
    return this.running.has(name);
  }

  /** False when `name` was already running and `work` was not started. */
  async run(name: string, work: () => Promise<void>): Promise<boolean> {
    if (this.running.has(name)) return false;
    this.running.add(name);
    try {
      await work();
      return true;
    } finally {
      this.running.delete(name);
    }
  }
}
