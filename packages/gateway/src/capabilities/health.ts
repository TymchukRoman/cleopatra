import type { CapabilityReport } from '@cleo/shared';

/**
 * A capability that broke after it was working (D-57).
 *
 * Every other kind of unattended failure in this product is watched. Jobs have
 * `Scheduler.unhealthy()` and a once-per-outage notification; watches count
 * consecutive failures and alarm on a threshold. Capabilities had neither: the
 * registry could say what was wrong *if asked*, and only the Settings screen
 * ever asked. Docker stopping takes out every watch, every fetch and all
 * browsing, and the first sign was watches failing often enough to be judged
 * broken — days later, and reported as a watch problem rather than the one
 * cause underneath them.
 *
 * ## Why `unconfigured` is not in here
 *
 * It is not a fault (D-36). A fresh install has eight of them and is working as
 * designed; the Onboarding list is where that belongs, and it is right to count
 * `degraded` as *satisfied* — for the question "did you connect a channel", a
 * channel that is configured and currently down is a yes. This asks a different
 * question: what was working and is not.
 */

export interface UnhealthyCapability {
  id: string;
  label: string;
  /** Why, in the capability's own words. Never empty. */
  reason: string;
}

export function unhealthyCapabilities(reports: CapabilityReport[]): UnhealthyCapability[] {
  const out: UnhealthyCapability[] = [];

  for (const report of reports) {
    const state = report.state;
    if (state.status !== 'degraded' && state.status !== 'failed') continue;

    out.push({
      id: report.id,
      label: report.label,
      // A state may carry no reason. Saying which one broke is still worth more
      // than saying nothing, so this never renders an empty line.
      reason: ('reason' in state && state.reason) || 'no reason recorded',
    });
  }
  return out;
}

/**
 * A stable summary of *which* capabilities are broken.
 *
 * Compared against the last one so the owner is told once per outage rather
 * than every heartbeat — the pattern `Scheduler` already uses for jobs, and for
 * the same reason: a warning repeated every five minutes gets muted along with
 * the channel carrying it.
 *
 * Keyed by id and sorted, deliberately. The registry's iteration order is not a
 * promise, and the *reasons* move on their own — `ollama is not answering on …`
 * changes with whether starting it has been tried (D-51). Fingerprinting the
 * sentence would re-alarm while nothing had actually changed.
 */
export function healthFingerprint(unhealthy: UnhealthyCapability[]): string {
  return unhealthy.map((c) => c.id).sort().join(',');
}
