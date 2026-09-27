/**
 * Comparing several things against criteria you chose (D-84, ledger #237).
 *
 * `make_table` renders a table and `offer_options` presents a shortlist, and
 * neither *structures* a comparison: the criteria live in the prompt, the
 * weights live in the model's head, and re-running the question next week
 * produces a different answer for reasons nobody can see. "Compare these six,
 * on these criteria, with these weights" is the shape of nearly every decision
 * worth writing down, and it was not expressible.
 *
 * ## The weights are the owner's, and visible
 *
 * That is the whole point and the reason this is arithmetic here rather than a
 * paragraph from a model. A weighted total nobody can inspect is a number that
 * launders a preference into a fact.
 *
 * ## And it says when the answer is close
 *
 * The most useful output is not the winner — it is **whether the winner would
 * still win if the weights were slightly different**. A decision that flips on
 * a 10% change in one weight is a decision the owner should make themselves,
 * and a matrix that reports it as a clean victory is worse than no matrix,
 * because it has laundered a coin toss into a recommendation.
 */

export interface Criterion {
  key: string;
  label: string;
  /** Relative importance. Any positive scale; they are normalised. */
  weight: number;
  /**
   * True when a lower score is better — price, latency, distance.
   *
   * Without this every matrix silently rewards the most expensive option, and
   * the mistake is invisible because the arithmetic is right.
   */
  lowerIsBetter?: boolean | undefined;
}

export interface Option {
  id: string;
  label: string;
  /** One score per criterion key. A missing one is treated as unknown. */
  scores: Record<string, number>;
}

export interface Scored {
  id: string;
  label: string;
  /** 0–1. Comparable across matrices because the weights are normalised. */
  total: number;
  /** What each criterion contributed, so a total can be taken apart. */
  parts: { key: string; label: string; contribution: number }[];
  /** Criteria this option has no score for. Named, never guessed at. */
  missing: string[];
}

export interface Verdict {
  ranked: Scored[];
  /**
   * How far ahead the winner is, 0–1. Null when there is nothing to compare.
   */
  margin: number | null;
  /**
   * True when the top two are close enough that the weights are deciding it.
   *
   * The honest headline of most real comparisons.
   */
  close: boolean;
  /** Anything the matrix could not properly score, said out loud. */
  caveats: string[];
}

/** Below this share of the range, the weights are choosing, not the options. */
const CLOSE = 0.05;

/**
 * Below this relative spread, a criterion barely separates the options.
 *
 * Min–max normalisation stretches whatever range it is given to the full 0–1,
 * which is correct and misleading in the same breath: £100 against £110 becomes
 * a landslide on price, because one of them *is* the cheapest. The arithmetic
 * is right and the impression is wrong, which is the exact failure this whole
 * module claims to prevent — so it is said out loud rather than smoothed away.
 */
const FLAT = 0.1;

/**
 * Normalise one criterion's scores across the options to 0–1.
 *
 * Per criterion rather than globally: price in thousands and a rating out of
 * five cannot share a scale, and normalising globally makes the big-numbered
 * criterion the only one that matters however it was weighted.
 */
function normalise(values: number[], lowerIsBetter: boolean): number[] {
  const low = Math.min(...values);
  const high = Math.max(...values);
  // Every option equal on this criterion: it separates nothing, so it
  // contributes equally rather than dividing by zero.
  if (high === low) return values.map(() => 0.5);
  return values.map((v) => (lowerIsBetter ? (high - v) / (high - low) : (v - low) / (high - low)));
}

export function decide(options: Option[], criteria: Criterion[]): Verdict {
  const caveats: string[] = [];

  const usable = criteria.filter((c) => Number.isFinite(c.weight) && c.weight > 0);
  if (usable.length !== criteria.length) {
    caveats.push('Criteria with no weight were left out.');
  }
  if (options.length === 0 || usable.length === 0) {
    return { ranked: [], margin: null, close: false, caveats };
  }

  const totalWeight = usable.reduce((sum, c) => sum + c.weight, 0);

  // Per-criterion normalisation, over the options that actually have a score.
  const normalised = new Map<string, Map<string, number>>();
  for (const criterion of usable) {
    const have = options.filter((o) => Number.isFinite(o.scores[criterion.key]));
    if (have.length === 0) {
      caveats.push(`Nothing was scored for "${criterion.label}".`);
      continue;
    }
    const values = have.map((o) => o.scores[criterion.key]!);
    const low = Math.min(...values);
    const high = Math.max(...values);

    /**
     * A criterion whose values barely differ still gets the full 0–1 range,
     * so its influence is larger than it looks. Said, not corrected — the
     * owner may well mean a £10 difference to be decisive, and quietly
     * damping it would be this module making the decision.
     */
    const spread = Math.max(Math.abs(high), Math.abs(low)) === 0
      ? 0
      : (high - low) / Math.max(Math.abs(high), Math.abs(low));
    if (high !== low && spread < FLAT) {
      caveats.push(
        `"${criterion.label}" barely differs across these (${low}–${high}), `
        + 'so it counts for more here than the numbers suggest.',
      );
    }

    const scaled = normalise(values, criterion.lowerIsBetter ?? false);
    normalised.set(criterion.key, new Map(have.map((o, i) => [o.id, scaled[i]!])));
  }

  const ranked: Scored[] = options.map((option) => {
    const parts: Scored['parts'] = [];
    const missing: string[] = [];
    let total = 0;

    for (const criterion of usable) {
      const scale = normalised.get(criterion.key)?.get(option.id);
      if (scale === undefined) {
        missing.push(criterion.label);
        continue;
      }
      const contribution = (criterion.weight / totalWeight) * scale;
      total += contribution;
      parts.push({ key: criterion.key, label: criterion.label, contribution });
    }

    return { id: option.id, label: option.label, total, parts, missing };
  }).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));

  for (const option of ranked) {
    if (option.missing.length > 0) {
      caveats.push(`${option.label} has no score for ${option.missing.join(', ')}.`);
    }
  }

  const margin = ranked.length < 2 ? null : ranked[0]!.total - ranked[1]!.total;
  const close = margin !== null && margin < CLOSE;
  if (close) {
    caveats.push(
      'The top two are close enough that the weights are deciding this, not the options.',
    );
  }

  return { ranked, margin, close, caveats };
}

/**
 * Whether the winner survives the weights being wrong.
 *
 * Each criterion's weight is doubled and halved in turn; if any of those flips
 * the top place, the result is not robust and the owner is told which criterion
 * is carrying it. This is the part a table cannot show and the part that
 * decides whether the matrix is advice or arithmetic.
 */
export function fragility(options: Option[], criteria: Criterion[]): {
  robust: boolean; carriedBy: string[];
} {
  const base = decide(options, criteria).ranked[0]?.id;
  if (!base) return { robust: true, carriedBy: [] };

  const carriedBy: string[] = [];
  for (const criterion of criteria) {
    for (const factor of [0.5, 2]) {
      const shifted = criteria.map((c) =>
        (c.key === criterion.key ? { ...c, weight: c.weight * factor } : c));
      if (decide(options, shifted).ranked[0]?.id !== base) {
        carriedBy.push(criterion.label);
        break;
      }
    }
  }
  return { robust: carriedBy.length === 0, carriedBy };
}
