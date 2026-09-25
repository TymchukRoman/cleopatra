/**
 * An answer that is expensive to get and changes rarely (gateway audit B4).
 *
 * `claude auth status` starts a process and waits for it, up to five
 * seconds, and it was asked synchronously on every heartbeat and twice per
 * capabilities request, holding the whole gateway each time. Here it is asked
 * once at boot, synchronously, so the first screen is right; after that the
 * last answer is given at once and, when it is older than `ttlMs`, one
 * refresh runs in the background. A probe that throws answers `fallback`.
 */
export interface CachedProbeOptions<T> {
  sync: () => T;
  async: () => Promise<T>;
  ttlMs: number;
  fallback?: T;
  now?: () => number;
}

export class CachedProbe<T> {
  private known: { value: T; at: number } | null = null;
  private refreshing: Promise<void> | null = null;
  private readonly now: () => number;

  constructor(private readonly options: CachedProbeOptions<T>) {
    this.now = options.now ?? Date.now;
  }

  value(): T {
    if (!this.known) {
      let value: T;
      try { value = this.options.sync(); } catch { value = this.options.fallback as T; }
      this.known = { value, at: this.now() };
      return value;
    }
    if (this.now() - this.known.at > this.options.ttlMs && !this.refreshing) {
      this.refreshing = this.options.async()
        .catch(() => this.options.fallback as T)
        .then((value) => { this.known = { value, at: this.now() }; })
        .finally(() => { this.refreshing = null; });
    }
    return this.known.value;
  }

  /** Resolves when a background refresh, if any, has finished (for tests and shutdown). */
  async settled(): Promise<void> {
    await this.refreshing;
  }
}
