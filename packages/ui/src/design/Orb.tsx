import type { ReactElement } from 'react';

/**
 * The presence orb (Design §2, roadmap 5.3, `ideas.md` F3).
 *
 * It was deleted when the neon system went (D-45) and nothing replaced what it
 * encoded, which the decision recorded as a cost. This is that cost paid back —
 * rebuilt in the design system's own language rather than restored as it was.
 *
 * The old orb was a glowing lapis sphere: luminosity carrying meaning against a
 * near-black void. That does not survive the new palette or the papyrus theme,
 * where a bloom tuned for a dark ground reads as a smudge. So the object is not
 * a sphere any more — it is **a sun disc**, which is the vocabulary the system
 * already uses in its empty states, and which is Egyptian structurally rather
 * than decoratively: a ring, a disc, and a wash behind them.
 *
 * How the two themes differ is the whole of `ideas.md` F2:
 *
 *   **Obsidian** — the wash is emissive. Light against dark is the only thing
 *   that carries emphasis on a dark ground, so the disc glows outward.
 *
 *   **Papyrus** — the wash tightens into a shadow and the ring carries the
 *   weight instead. Luminosity cannot signal on a bright ground; contrast and
 *   line weight can. A glow re-tuned rather than re-used is the difference
 *   between a light mode and an inverted dark one.
 *
 * Five states, and every one of them is also written in words beside the orb
 * (D-19 §4): colour and motion are never the only channel. Under
 * `prefers-reduced-motion` all the motion stops and the states stay distinct,
 * which is why each one differs in more than tempo.
 */

export type OrbState = 'idle' | 'thinking' | 'awaiting' | 'failed' | 'offline';

/** The words. Never optional — this is the accessible channel, not a tooltip. */
export const ORB_WORDS: Record<OrbState, { label: string; detail: string }> = {
  idle: {
    label: 'At rest',
    detail: 'Nothing running. She is watching and will speak when there is something worth saying.',
  },
  thinking: {
    label: 'Working',
    detail: 'Something is running right now.',
  },
  awaiting: {
    label: 'Waiting on you',
    detail: 'A decision is open. Nothing proceeds until you answer it.',
  },
  failed: {
    label: 'Something is wrong',
    detail: 'A capability that was working has stopped.',
  },
  offline: {
    label: 'Not running',
    detail: 'The gateway is not answering. Start it with `cleo start`.',
  },
};

export interface OrbProps {
  state: OrbState;
  size?: number | undefined;
  /** Hero on Home, small in the topbar. The header instance is a link. */
  onSelect?: (() => void) | undefined;
}

export function Orb({ state, size = 148, onSelect }: OrbProps): ReactElement {
  const words = ORB_WORDS[state];

  const disc = (
    <span className="orb" data-state={state} style={{ width: size, height: size }}>
      {/* The wash. One element, themed two ways — see the header. */}
      <span className="orb__wash" aria-hidden="true" />

      <svg className="orb__disc" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        {/* The outer ring: a broken circle, so rotation is visible at all. A
            continuous ring turning looks exactly like a ring not turning. */}
        <circle className="orb__ring" cx="50" cy="50" r="44" pathLength={100} />
        <circle className="orb__core" cx="50" cy="50" r="27" />
        {/* Rays, at the cardinals only. Sixteen of them would be a sun clip-art;
            four reads as a mark. */}
        <g className="orb__rays">
          <path d="M50 2v7M50 91v7M2 50h7M91 50h7" />
        </g>
      </svg>
    </span>
  );

  if (!onSelect) {
    return (
      <span className="orb-wrap" role="img" aria-label={`${words.label}. ${words.detail}`}>
        {disc}
      </span>
    );
  }

  return (
    <button
      type="button"
      className="orb-wrap orb-wrap--button"
      onClick={onSelect}
      // The state in words, for anyone who cannot see the disc at all.
      aria-label={`${words.label}. ${words.detail}`}
      title={words.label}
    >
      {disc}
    </button>
  );
}

/**
 * What the orb should be showing.
 *
 * Ordered by what outranks what: a decision waiting beats work in flight, and
 * both beat a broken capability, because the top two are things only the owner
 * can move and the third is a thing to read about later.
 */
export function orbState(input: {
  online: boolean;
  pendingApprovals: number;
  running: number;
  failed: number;
}): OrbState {
  if (!input.online) return 'offline';
  if (input.pendingApprovals > 0) return 'awaiting';
  if (input.running > 0) return 'thinking';
  if (input.failed > 0) return 'failed';
  return 'idle';
}
