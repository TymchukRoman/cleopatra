import type { ReactElement } from 'react';

/**
 * Home's numbers (Design §8).
 *
 * Form decisions, made before colour:
 *
 *   - **Stat tiles are not charts.** Quota, tasks today, active jobs and uptime
 *     are single headline values; a chart would add ink without adding meaning.
 *   - **The sparkline is ONE series**, so it needs no legend — the title names it —
 *     and it carries a direct label on the last point only, never on every point.
 *   - **The quota meter is a status fill**, not a categorical hue. It changes
 *     colour by threshold and always ships the number and a word beside it, so
 *     state is never conveyed by colour alone (Design §3).
 *
 * That form choice is also why there is no two-hue categorical palette here: the
 * validator flags dark-theme gold as too light for a categorical data role, and
 * the honest fix is not to darken the brand colour but to notice that lapis and
 * gold are never competing for identity inside one chart.
 *
 * Every number is real telemetry with a source (Design §1 rule 3). Nothing here
 * invents a value to fill a tile.
 */

export interface Stat {
  label: string;
  value: string;
  /** Where the number came from, for the click-through. */
  href: string;
  hint?: string;
}

export function StatTiles({ stats }: { stats: Stat[] }): ReactElement {
  return (
    <div className="tiles">
      {stats.map((s) => (
        <a className="tile" key={s.label} href={s.href}>
          <span className="tile-value">{s.value}</span>
          <span className="tile-label">{s.label}</span>
          {s.hint && <span className="tile-hint">{s.hint}</span>}
        </a>
      ))}
    </div>
  );
}

export type QuotaLevel = 'good' | 'warning' | 'serious';

export function quotaLevel(fraction: number): QuotaLevel {
  if (fraction >= 0.9) return 'serious';
  if (fraction >= 0.7) return 'warning';
  return 'good';
}

/** Words, not just a colour — the status is legible without seeing the hue. */
const QUOTA_WORD: Record<QuotaLevel, string> = {
  good: 'plenty left',
  warning: 'getting tight',
  serious: 'nearly spent',
};

export function QuotaMeter({ used, window: windowName, resetsIn }: {
  used: number; window: string; resetsIn: string;
}): ReactElement {
  const clamped = Math.max(0, Math.min(1, used));
  const level = quotaLevel(clamped);
  const percent = Math.round(clamped * 100);

  return (
    <div className="meter-block">
      <div className="meter-head">
        <span className="meter-title">{windowName} window</span>
        <span className="mono">
          {percent}% — {QUOTA_WORD[level]}
        </span>
      </div>
      <div
        className="meter"
        role="meter"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${windowName} quota used: ${percent} percent, ${QUOTA_WORD[level]}`}
      >
        <div className="meter-fill" data-level={level} style={{ width: `${percent}%` }} />
      </div>
      <div className="tile-hint">Resets {resetsIn}</div>
    </div>
  );
}

export interface SparkPoint {
  label: string;
  value: number;
}

/**
 * Seven-day run count. One series, 2px stroke, recessive baseline, last point
 * labelled directly.
 */
export function Sparkline({ points, title }: { points: SparkPoint[]; title: string }): ReactElement {
  if (points.length === 0) {
    return <div className="tile-hint">{title} — nothing yet.</div>;
  }

  const W = 320;
  const H = 56;
  const PAD = 4;
  const max = Math.max(1, ...points.map((p) => p.value));
  const step = points.length > 1 ? (W - PAD * 2) / (points.length - 1) : 0;

  const coords = points.map((p, i) => ({
    x: PAD + i * step,
    y: H - PAD - (p.value / max) * (H - PAD * 2),
    ...p,
  }));

  const path = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const last = coords.at(-1)!;
  const total = points.reduce((sum, p) => sum + p.value, 0);

  return (
    <figure className="spark-block">
      <figcaption className="meter-title">
        {title} <span className="mono">{total} total</span>
      </figcaption>
      <svg
        className="spark"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${title}: ${points.map((p) => `${p.label} ${p.value}`).join(', ')}`}
      >
        {/* Recessive baseline — present for reference, never competing with the data. */}
        <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} className="spark-axis" />
        <path d={path} className="spark-line" />
        <circle cx={last.x} cy={last.y} r="3.5" className="spark-dot" />
      </svg>
      {/* Direct label on the last point only, not a number on every point. */}
      <div className="tile-hint">
        {last.label}: <span className="mono">{last.value}</span>
      </div>
    </figure>
  );
}
