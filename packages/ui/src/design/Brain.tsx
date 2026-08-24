import { useMemo, type ReactElement } from 'react';
import type { OrbState } from './Orb.js';

/**
 * The brain — Home's centrepiece (D-45, D-49).
 *
 * Asked for three times, and worth saying why the first two attempts produced a
 * 148px sun disc instead: the reference for "AI brain" is a glowing tangle of
 * nodes and synapses on a dark ground, and that is precisely the neon vocabulary
 * D-45 retired. So each time, the design system won and the request lost.
 *
 * That was the wrong reading. What D-45 retired was **lapis-on-void and bloom
 * for its own sake**, not luminosity — its own words are "the same instinct
 * reached through restraint". Royal gold on obsidian *is* warm light on a dark
 * ground, which is exactly what the references are made of. The brain can be
 * cinematic and in-system at once; it just has to be built from the tokens
 * rather than from a stock palette.
 *
 * ## What it actually is
 *
 * Not an anatomical brain. A **neural constellation** — nodes on two hemispheres
 * joined by synapses, with a bright stem where they meet. Read from across the
 * room it is unmistakably a brain; read up close it is geometry, which is the
 * same trick the sun disc plays and the reason it does not look like clip-art.
 *
 * Every node position is fixed, not random. A layout regenerated on each render
 * would flicker on every state change, and one regenerated per mount would mean
 * the product looked slightly different every morning — charming once, then
 * unsettling.
 *
 * ## It is showing something
 *
 * The brain is not an ornament that happens to move. Signal density follows
 * `running`: an idle workspace has one slow pulse crossing it, a busy one lights
 * several paths at once. State drives hue and tempo the way it does on the orb,
 * and the same five states are written in words beside it (D-19 §4) — colour and
 * motion are never the only channel.
 *
 * Under `prefers-reduced-motion` every animation stops and the states stay
 * distinct, which is why they differ in more than tempo.
 */

export interface BrainProps {
  state: OrbState;
  /** How much is happening. Drives how many synapses carry a signal. */
  running?: number;
  /** Hero by default; smaller where it is a mark rather than the subject. */
  size?: number;
}

interface Node {
  x: number;
  y: number;
  /** Bigger nodes read as hubs and give the shape a hierarchy. */
  r: number;
}

/**
 * The constellation.
 *
 * Hand-placed rather than generated: a brain is a silhouette before it is a
 * graph, and a force layout produces a pleasing blob that is not one. The left
 * hemisphere is mirrored to the right with a deliberate imperfection so it reads
 * as organic rather than as a Rorschach blot.
 */
const LEFT: Node[] = [
  // The rim, walked from the crown down to the stem. These carry the silhouette,
  // and the silhouette is what makes it a brain rather than a sphere — the first
  // attempt placed nodes on a circle and read as a wireframe globe.
  { x: 47, y: 10, r: 2.2 },
  { x: 36, y: 8, r: 2.6 },
  { x: 25, y: 13, r: 1.9 },
  { x: 16, y: 22, r: 2.3 },
  { x: 11, y: 34, r: 1.8 },
  { x: 12, y: 46, r: 2.5 },
  { x: 18, y: 57, r: 1.9 },
  { x: 28, y: 65, r: 2.2 },
  { x: 39, y: 69, r: 1.7 },
  // The interior. Fewer than the rim, so the shape stays a shape and does not
  // fill in to a disc.
  { x: 33, y: 23, r: 3.0 },
  { x: 25, y: 36, r: 1.8 },
  { x: 40, y: 32, r: 2.0 },
  { x: 31, y: 48, r: 2.8 },
  { x: 39, y: 56, r: 1.8 },
  { x: 22, y: 48, r: 1.6 },
];

/**
 * Edges, by index. The rim is walked in order; the interior is stitched across
 * it so the two do not read as separate rings.
 */
const EDGES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 1], [9, 2], [9, 11], [11, 0],
  [10, 4], [10, 5], [10, 9], [10, 14], [14, 5], [14, 12],
  [12, 6], [12, 7], [12, 13], [13, 8], [13, 11], [12, 10],
];

/** Mirrored, with a small offset so the two halves are not identical. */
function mirror(node: Node, i: number): Node {
  // Reflected about the midline, then nudged: a perfectly symmetric constellation
  // reads as a Rorschach blot rather than as tissue.
  return { x: 100 - node.x + (i % 3 === 0 ? 1.6 : 0), y: node.y + (i % 4 === 0 ? 1.4 : 0), r: node.r };
}

/**
 * How many synapses carry a signal at once.
 *
 * Capped well below the edge count: every path lit is a fog, and the point is
 * that a busy workspace *looks* busier than a quiet one, which needs the quiet
 * one to be legibly sparse.
 */
export function signalCount(state: OrbState, running: number): number {
  if (state === 'offline') return 0;
  if (state === 'failed') return 1;
  if (state === 'awaiting') return 2;
  return Math.min(2 + running * 2, 10);
}

export function Brain({ state, running = 0, size = 300 }: BrainProps): ReactElement {
  const { nodes, edges } = useMemo(() => {
    const right = LEFT.map(mirror);
    const all = [...LEFT, ...right];

    const within = EDGES.flatMap(([a, b]) => [
      [a, b] as [number, number],
      [a + LEFT.length, b + LEFT.length] as [number, number],
    ]);
    // The stem: where the hemispheres meet, and the only place a synapse
    // crosses. Without it the shape reads as two shapes.
    const across: [number, number][] = [
      [0, LEFT.length + 0], [8, LEFT.length + 8], [9, LEFT.length + 9],
    ];
    return { nodes: all, edges: [...within, ...across] };
  }, []);

  const signals = signalCount(state, running);

  return (
    <span
      className="brain"
      data-state={state}
      style={{ width: size, height: size * 0.82 }}
    >
      {/* The wash: warm light behind the shape. This is the whole argument that
          gold on obsidian is the reference palette rather than a compromise. */}
      <span className="brain__wash" aria-hidden="true" />

      <svg
        className="brain__svg"
        viewBox="0 0 100 82"
        aria-hidden="true"
        focusable="false"
        preserveAspectRatio="xMidYMid meet"
      >
        <g className="brain__synapses">
          {edges.map(([a, b], i) => {
            const from = nodes[a]!;
            const to = nodes[b]!;
            /**
             * Curved, not straight.
             *
             * A straight-line graph reads as a circuit diagram; the arc is what
             * makes it read as tissue. The control point leans away from centre
             * so the curves fan outward rather than all bowing the same way.
             */
            const mx = (from.x + to.x) / 2;
            const my = (from.y + to.y) / 2;
            const lean = mx < 50 ? -4 : 4;

            return (
              <path
                key={`e${i}`}
                className="brain__synapse"
                d={`M${from.x} ${from.y} Q${mx + lean} ${my} ${to.x} ${to.y}`}
                // Staggered so signals do not pulse in lockstep, which reads as
                // a progress bar rather than as thought.
                style={{ animationDelay: `${(i % 7) * 0.42}s` }}
                data-live={i < signals ? 'true' : undefined}
              />
            );
          })}
        </g>

        <g className="brain__nodes">
          {nodes.map((node, i) => (
            <circle
              key={`n${i}`}
              className="brain__node"
              cx={node.x}
              cy={node.y}
              r={node.r}
              style={{ animationDelay: `${(i % 9) * 0.31}s` }}
              data-hub={node.r >= 2.4 ? 'true' : undefined}
            />
          ))}
        </g>

        {/* The stem — a short vertical the two hemispheres sit on. It is what
            keeps the constellation from floating. */}
        <path className="brain__stem" d="M50 74v6" />
      </svg>
    </span>
  );
}
