/**
 * Automation lifecycle (Blueprint §3, §8).
 *
 * Three behaviours that together stop a proactive agent becoming noise:
 *
 *   **Feedback curation.** A briefing that does not learn becomes noise within two
 *   weeks. Thumbs on a digest item adjust what the next run includes.
 *
 *   **Auto-pause.** If the owner has not opened a recurring job's output in N
 *   runs, pause it and say so. Self-cleaning proactivity: the alternative is a
 *   growing pile of jobs nobody reads, each one making the ones that matter
 *   harder to notice.
 *
 *   **A cap on active jobs.** Gemini caps at 10; a personal build should feel the
 *   same pressure to prune. A cap that can be raised silently is not a cap, so
 *   raising it is a deliberate act with a number attached.
 */

export interface JobFeedback {
  topic: string;
  /** +1 more of this, -1 less. */
  signal: 1 | -1;
  at: Date;
}

export interface JobHealth {
  jobId: string;
  name: string;
  runsSinceOpened: number;
  paused: boolean;
  pausedReason?: string;
}

export const AUTO_PAUSE_AFTER_UNOPENED = 5;
export const MAX_ACTIVE_JOBS = 10;

export interface TopicWeight {
  topic: string;
  /** Above 1 means include more; below means less. Zero means drop it. */
  weight: number;
}

/**
 * Folds feedback into weights.
 *
 * Recent signals count more, because preferences change and a thumbs-down from
 * March should not still be suppressing something in September. Weight is floored
 * at zero rather than going negative — "never show me this" is a real preference,
 * but "show me the opposite of this" is not a thing a digest can act on.
 */
export function weighTopics(feedback: JobFeedback[], now: Date): TopicWeight[] {
  const byTopic = new Map<string, number>();
  const THIRTY_DAYS = 30 * 24 * 3_600_000;

  for (const item of feedback) {
    const ageMs = now.getTime() - item.at.getTime();
    const recency = Math.max(0.2, 1 - ageMs / THIRTY_DAYS);
    byTopic.set(item.topic, (byTopic.get(item.topic) ?? 1) + item.signal * recency * 0.5);
  }

  return [...byTopic.entries()]
    .map(([topic, weight]) => ({ topic, weight: Math.max(0, Number(weight.toFixed(3))) }))
    .sort((a, b) => b.weight - a.weight);
}

/** Topics the next digest should skip entirely. */
export function suppressedTopics(weights: TopicWeight[]): string[] {
  return weights.filter((w) => w.weight === 0).map((w) => w.topic);
}

export interface PauseDecision {
  pause: boolean;
  /** Owner-facing, and it must say what to do to bring it back. */
  message?: string;
}

export function shouldAutoPause(health: JobHealth): PauseDecision {
  if (health.paused) return { pause: false };
  if (health.runsSinceOpened < AUTO_PAUSE_AFTER_UNOPENED) return { pause: false };

  return {
    pause: true,
    message:
      `I have paused "${health.name}" — its last ${health.runsSinceOpened} runs went ` +
      `unopened. Nothing is lost; say the word and I will start it again.`,
  };
}

export interface CapDecision {
  allowed: boolean;
  message?: string;
}

export function canAddJob(activeCount: number): CapDecision {
  if (activeCount < MAX_ACTIVE_JOBS) return { allowed: true };
  return {
    allowed: false,
    message:
      `You already have ${MAX_ACTIVE_JOBS} active automations, which is as many as I ` +
      `will run without you deciding otherwise. Pause one you no longer read, or tell ` +
      `me to raise the limit.`,
  };
}

/**
 * Completion events, so automations can chain (Blueprint §8).
 *
 * A chain is declared by the owner, never inferred. An agent that decides for
 * itself which job should trigger which other job builds a graph nobody
 * understands and cannot be talked out of.
 */
export interface JobChain {
  whenFinished: string;
  thenRun: string;
  /** Only chain when the first job actually produced something. */
  onlyIfProduced: boolean;
}

export function resolveChains(
  chains: JobChain[],
  finishedJobId: string,
  producedOutput: boolean,
): string[] {
  return chains
    .filter((c) => c.whenFinished === finishedJobId)
    .filter((c) => !c.onlyIfProduced || producedOutput)
    .map((c) => c.thenRun);
}
