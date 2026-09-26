import type { CapabilityId, CapabilityReport, CapabilityState } from '@cleo/shared';

/**
 * The one place that decides what works (D-37).
 *
 * D-36 requires Cleopatra to start with zero credentials configured. That stays true
 * only if there is a single mechanism answering "is this usable?" — otherwise the
 * question gets re-answered ad hoc at every call site, and one of those answers
 * eventually becomes a `throw` on startup.
 *
 * Two rules this enforces that are easy to lose:
 *
 *   1. `unconfigured` is not a failure. A fresh install is *new*, not broken, and
 *      `summary().healthy` stays true with every capability unconfigured.
 *   2. A probe that throws is caught and reported as `failed`. A broken capability
 *      must never be able to take the gateway down with it.
 */

export type Probe = () => CapabilityState;

interface Entry {
  id: CapabilityId;
  label: string;
  probe: Probe;
}

export interface CapabilitySummary {
  ready: number;
  unconfigured: number;
  degraded: number;
  failed: number;
  /** False only when something *configured* is broken. */
  healthy: boolean;
}

export class CapabilityRegistry {
  private readonly entries = new Map<CapabilityId, Entry>();

  register(id: CapabilityId, label: string, probe: Probe): void {
    this.entries.set(id, { id, label, probe });
  }

  get(id: CapabilityId): CapabilityReport {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`Capability not registered: ${id}`);

    let state: CapabilityState;
    try {
      state = entry.probe();
    } catch (err) {
      // A capability that cannot even answer the question is broken, not fatal.
      state = { status: 'failed', reason: err instanceof Error ? err.message : String(err) };
    }

    // No `checkedAt`: this function knows when it was *called*, not when the
    // capability was probed — and the cached ones differ (D-59).
    return { id: entry.id, label: entry.label, state };
  }

  /** Probes are re-run on every read, so fixing a credential needs no restart. */
  all(): CapabilityReport[] {
    return [...this.entries.keys()].map((id) => this.get(id));
  }

  has(id: CapabilityId): boolean {
    return this.entries.has(id);
  }

  /** Of the reports given, or of a fresh read; a route that has both reads once (round 3). */
  summary(reports: CapabilityReport[] = this.all()): CapabilitySummary {
    const counts = { ready: 0, unconfigured: 0, degraded: 0, failed: 0 };
    for (const report of reports) counts[report.state.status] += 1;
    return { ...counts, healthy: counts.failed === 0 };
  }
}
