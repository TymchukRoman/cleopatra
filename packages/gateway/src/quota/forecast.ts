/**
 * Saying what is left, not what was spent (ledger #154).
 *
 * D-65 gave the owner what the week cost. That is a fact, and it changes
 * nothing: by the time it is read the money is gone. The version that changes a
 * decision is "at this rate you run out on Thursday" — the same data pointed
 * forwards.
 *
 * **Never a gate (D-08).** This forecasts and reports. Nothing consults it to
 * decide whether work may proceed, and it must not start: the quota governor
 * already reads real window state from `rate_limit_event`, and a projection is
 * a guess about the future rather than a measurement of now.
 *
 * ## It refuses to guess early
 *
 * Two minutes into a window, any usage extrapolates to a catastrophic rate.
 * "You run out in an hour" every Monday morning is how a forecast becomes
 * something the owner learns to skip — and then the real warning is skipped
 * too. Below `MIN_ELAPSED` of the window it says it is not confident and stops.
 */

export interface WindowUse {
  /** 0 to 1, how much of the window's allowance is gone. */
  usedFraction: number;
  windowStart: number;
  resetsAt: number;
  now: number;
}

export interface Forecast {
  /** Where the fraction lands at the reset, if the pace holds. */
  projected: number;
  runsOut: boolean;
  /** When it hits 1, or null when it does not. */
  runsOutAt: number | null;
  /** False when too little of the window has passed to say anything. */
  confident: boolean;
}

/** A tenth of the window, or an hour, whichever is longer. */
const MIN_ELAPSED_FRACTION = 0.1;
const MIN_ELAPSED_MS = 60 * 60_000;

const NOT_SURE: Forecast = {
  projected: 0, runsOut: false, runsOutAt: null, confident: false,
};

export function forecastWindow(use: WindowUse): Forecast {
  const total = use.resetsAt - use.windowStart;
  const elapsed = use.now - use.windowStart;
  const remaining = use.resetsAt - use.now;

  // A window that ends before it starts, or has already reset, is a clock
  // disagreeing with itself rather than a forecast worth making.
  if (total <= 0 || elapsed <= 0 || remaining <= 0) return NOT_SURE;

  if (elapsed < Math.max(total * MIN_ELAPSED_FRACTION, MIN_ELAPSED_MS)) return NOT_SURE;

  const perMs = use.usedFraction / elapsed;
  const projected = use.usedFraction + perMs * remaining;

  if (projected <= 1 || perMs <= 0) {
    return { projected, runsOut: false, runsOutAt: null, confident: true };
  }

  const msToLimit = (1 - use.usedFraction) / perMs;
  return {
    projected,
    runsOut: true,
    // Already spent: it ran out now rather than at some point in the past.
    runsOutAt: Math.max(use.now, use.now + msToLimit),
    confident: true,
  };
}

/**
 * The forecast in a sentence, or null when there is nothing worth saying.
 *
 * Silence is the usual answer, and deliberately so — the digest's own rule
 * (`digest.ts`). A quota line every morning is furniture; one that appears the
 * week you are actually going to run short is a warning.
 */
export function describeForecast(use: WindowUse): string | null {
  const out = forecastWindow(use);
  if (!out.confident || !out.runsOut || out.runsOutAt === null) return null;

  const when = new Date(out.runsOutAt);
  const hours = Math.round((out.runsOutAt - use.now) / 3_600_000);

  // Under a day, the hour is the useful unit; past that, the day is.
  const words = hours <= 24
    ? `in about ${Math.max(1, hours)} hour${hours === 1 ? '' : 's'}`
    : `on ${when.toLocaleDateString('en-GB', { weekday: 'long' })}`;

  return `At this week's pace the quota runs out ${words}, before it resets.`;
}
