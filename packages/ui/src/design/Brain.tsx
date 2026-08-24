import { useEffect, useRef, type ReactElement } from 'react';

import type { OrbState } from './Orb.js';
import { GLYPHS } from './glyphs.js';

/**
 * The brain — Home, and very nearly the whole of it (D-45, D-49).
 *
 * The previous version was a fixed constellation: hand-placed nodes, authored
 * edges, animation limited to opacity and a travelling dash. It read as a
 * *diagram* of a brain rather than as something thinking.
 *
 * This one is alive. Sixty-odd nodes drift continuously inside a brain-shaped
 * field, and the edges are not authored at all — they are recomputed every frame
 * from proximity, so connections form and dissolve as nodes wander past one
 * another. Nothing is choreographed; the wiring is emergent, which is why it
 * never repeats.
 *
 * Scattered through it are Egyptian glyphs — ankh, wedjat, djed, was, sun,
 * scarab, the feather of Ma'at — as nodes that are marks rather than dots. A
 * constellation of circles is any AI product's hero; the same constellation with
 * a wedjat in it is unmistakably this one.
 *
 * ## Why React never sees a frame
 *
 * The nodes and the edge elements are created once, and the animation loop
 * writes `cx`, `cy`, `d` and `opacity` straight onto the DOM through refs.
 * Sixty nodes and up to a hundred and fifty edges reconciled at 60fps would be
 * tens of thousands of virtual-DOM diffs a second for a decoration. This way it
 * costs a few hundred attribute writes and stays smooth while a chat streams
 * beside it.
 *
 * The edges are a **pool**, allocated once and reused. Creating and destroying
 * paths as connections come and go would garbage-collect its way through every
 * frame.
 *
 * ## It is still showing something
 *
 * Drift speed, connection reach and signal count all follow what is actually
 * running: an idle workspace is slow and loosely wired, a busy one quick and
 * dense. All three move together, because any one alone is too subtle to read
 * from across a room. State drives hue, and every state is also written in words
 * beside the shape (D-19 §4).
 *
 * Under `prefers-reduced-motion` the loop lays out a single frame and stops. The
 * states stay distinct by hue and density, because reduced motion must not also
 * mean reduced information.
 */

export interface BrainProps {
  state: OrbState;
  /** How much is happening. Drives tempo, reach and signal count. */
  running?: number;
}

interface Node {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Base radius; the drawn one breathes around it. */
  r: number;
  /** Phase offset, so nodes do not pulse in lockstep. */
  phase: number;
  /** Index into GLYPHS, or -1 for a plain node. */
  glyph: number;
}

/** The field the nodes live in, in viewBox units. */
const W = 1000;
const H = 620;

const NODE_COUNT = 92;
const GLYPH_COUNT = 7;
/** Enough for a dense moment; unused ones are hidden rather than removed. */
const EDGE_POOL = 220;

/**
 * Is this point inside the brain?
 *
 * **Two** ellipses, not one. A single ellipse spread across the full width read
 * as a starfield rather than a brain — the bilobed silhouette is the whole of
 * what makes the shape legible, and it only appears if the hemispheres are
 * separate objects with a fissure between them.
 *
 * The underside is cut flat, because an ellipse bottom reads as an egg. Nodes
 * are turned back at the boundary, so the shape holds without anything being
 * pinned to it.
 */
function inside(x: number, y: number): boolean {
  if (y > H * 0.88) return false;

  // The medial fissure. Without it the lobes fuse into one lump at the waist,
  // which is exactly the ellipse this replaced.
  const fromMid = Math.abs(x - W / 2);
  if (fromMid < 26 && y < H * 0.66) return false;

  for (const cx of [W * 0.335, W * 0.665]) {
    const nx = (x - cx) / (W * 0.315);
    const ny = (y - H * 0.46) / (H * 0.44);
    if (nx * nx + ny * ny <= 1) return true;
  }
  return false;
}

/**
 * The starting layout.
 *
 * Deterministic on purpose. A hero that is subtly different on every load is
 * charming once and unsettling afterwards, so the pseudo-random source is seeded
 * rather than `Math.random`.
 */
function makeNodes(): Node[] {
  const nodes: Node[] = [];
  let seed = 20260824;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  let placedGlyphs = 0;
  let guard = 0;
  while (nodes.length < NODE_COUNT && guard < 40000) {
    guard += 1;
    const x = rnd() * W;
    const y = rnd() * H;
    if (!inside(x, y)) continue;

    /**
     * Kept apart.
     *
     * Pure rejection sampling clumps — the first pass had a crowded left lobe
     * and a sparse right one, which reads as a rendering fault rather than as a
     * shape. A minimum separation spreads them without needing a relaxation
     * pass, and it is relaxed as the field fills so the loop always terminates.
     */
    const spacing = nodes.length < NODE_COUNT * 0.8 ? 52 : 28;
    if (nodes.some((o) => Math.hypot(o.x - x, o.y - y) < spacing)) continue;

    // Glyphs spread through the set rather than clustered at the front.
    const takeGlyph = nodes.length % 9 === 4 && placedGlyphs < GLYPH_COUNT;
    nodes.push({
      x, y,
      vx: (rnd() - 0.5) * 0.36,
      vy: (rnd() - 0.5) * 0.36,
      r: 2.6 + rnd() * 4.4,
      phase: rnd() * Math.PI * 2,
      glyph: takeGlyph ? placedGlyphs : -1,
    });
    if (takeGlyph) placedGlyphs += 1;
  }
  return nodes;
}

/** Tempo and density, from what is actually happening. */
function energy(state: OrbState, running: number): { speed: number; reach: number; signals: number } {
  if (state === 'offline') return { speed: 0, reach: 112, signals: 0 };
  if (state === 'failed') return { speed: 0.32, reach: 104, signals: 1 };
  if (state === 'awaiting') return { speed: 0.55, reach: 130, signals: 3 };

  const load = Math.min(running, 6) / 6;
  return { speed: 0.7 + load * 1.3, reach: 124 + load * 36, signals: 2 + Math.round(load * 8) };
}

export function Brain({ state, running = 0 }: BrainProps): ReactElement {
  const nodesRef = useRef<Node[]>(makeNodes());
  const dotRefs = useRef<(SVGCircleElement | null)[]>([]);
  const glyphRefs = useRef<(SVGGElement | null)[]>([]);
  const edgeRefs = useRef<(SVGPathElement | null)[]>([]);
  /** Read inside the loop, which starts once and must not close over stale props. */
  const energyRef = useRef(energy(state, running));
  energyRef.current = energy(state, running);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const nodes = nodesRef.current;
    let frame = 0;
    let t = 0;

    const draw = (): void => {
      const { speed, reach, signals } = energyRef.current;
      t += 1;

      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i]!;

        if (!reduced && speed > 0) {
          n.x += n.vx * speed;
          n.y += n.vy * speed;

          // Turned back at the boundary rather than wrapped: a node crossing the
          // silhouette and reappearing on the far side breaks the shape.
          if (!inside(n.x, n.y)) {
            n.vx = -n.vx;
            n.vy = -n.vy;
            n.x += n.vx * speed * 2;
            n.y += n.vy * speed * 2;
          }
          // A slow wander, so paths curve rather than bouncing forever in a box.
          n.vx += Math.sin(t * 0.004 + n.phase) * 0.006;
          n.vy += Math.cos(t * 0.005 + n.phase) * 0.006;
          const v = Math.hypot(n.vx, n.vy);
          if (v > 0.5) { n.vx = (n.vx / v) * 0.5; n.vy = (n.vy / v) * 0.5; }
        }

        // The pulse. Each node breathes on its own phase; together they read as
        // one slow respiration rather than a strobe.
        const breath = 1 + Math.sin(t * 0.02 + n.phase) * 0.24;

        if (n.glyph >= 0) {
          const g = glyphRefs.current[n.glyph];
          if (g) {
            // Floored: a glyph scaled off a small node's radius becomes an
            // illegible scratch, and these are the immersion.
            const s = (Math.max(n.r, 5.6) * 3.1 * breath) / 12;
            g.setAttribute('transform',
              `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)}) scale(${s.toFixed(3)}) translate(-12 -12)`);
            g.setAttribute('opacity', (0.55 + Math.sin(t * 0.02 + n.phase) * 0.3).toFixed(3));
          }
        } else {
          const dot = dotRefs.current[i];
          if (dot) {
            dot.setAttribute('cx', n.x.toFixed(1));
            dot.setAttribute('cy', n.y.toFixed(1));
            dot.setAttribute('r', (n.r * breath).toFixed(2));
          }
        }
      }

      /**
       * Edges from proximity, recomputed every frame.
       *
       * This is what makes connections form and dissolve on their own: nothing
       * decides to add or remove one, they are a function of where the nodes
       * currently are. Opacity falls off with distance, so a link fades in as it
       * forms rather than snapping into being.
       */
      let e = 0;
      for (let i = 0; i < nodes.length && e < EDGE_POOL; i += 1) {
        for (let j = i + 1; j < nodes.length && e < EDGE_POOL; j += 1) {
          const a = nodes[i]!;
          const b = nodes[j]!;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dist = Math.hypot(dx, dy);
          if (dist > reach) continue;

          /**
           * Nothing crosses the fissure except low down.
           *
           * The gap between the lobes is in the node layout, but edges were
           * sewing straight across it and the silhouette went back to being one
           * blob. Low crossings stay — that is the corpus callosum, and without
           * any the two halves drift apart into separate constellations.
           */
          if ((a.x - W / 2) * (b.x - W / 2) < 0 && (a.y + b.y) / 2 < H * 0.62) continue;

          const path = edgeRefs.current[e];
          if (path) {
            // Bowed off the midpoint: straight lines read as a circuit diagram,
            // arcs read as tissue.
            const mx = (a.x + b.x) / 2 + dy * 0.07;
            const my = (a.y + b.y) / 2 - dx * 0.07;
            path.setAttribute('d',
              `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
            path.setAttribute('opacity', (0.16 + 0.7 * (1 - dist / reach)).toFixed(3));
            // A few carry a travelling signal. Chosen by slot, so the set moves
            // as the graph rewires rather than staying on fixed pairs.
            path.setAttribute('data-live', e % 11 === 0 && e / 11 < signals ? 'true' : 'false');
          }
          e += 1;
        }
      }
      // Whatever the pool did not need this frame is hidden, not removed.
      for (; e < EDGE_POOL; e += 1) edgeRefs.current[e]?.setAttribute('opacity', '0');

      if (!reduced) frame = requestAnimationFrame(draw);
    };

    draw();
    return () => cancelAnimationFrame(frame);
  }, []);

  const nodes = nodesRef.current;

  return (
    <div className="brain" data-state={state} aria-hidden="true">
      {/* Behind the graph rather than on it: the wash is the light it sits in. */}
      <div className="brain__wash" />

      <svg className="brain__svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
        <g className="brain__edges">
          {Array.from({ length: EDGE_POOL }, (_, i) => (
            <path key={i} ref={(el) => { edgeRefs.current[i] = el; }} className="brain__edge" opacity="0" />
          ))}
        </g>

        <g className="brain__nodes">
          {nodes.map((n, i) => (n.glyph >= 0 ? null : (
            <circle
              key={i}
              ref={(el) => { dotRefs.current[i] = el; }}
              className="brain__node"
              cx={n.x} cy={n.y} r={n.r}
              data-hub={n.r > 5.4 ? 'true' : undefined}
            />
          )))}
        </g>

        {/* Above the graph, so a passing edge never draws through one. */}
        <g className="brain__glyphs">
          {GLYPHS.slice(0, GLYPH_COUNT).map((glyph, i) => (
            <g key={glyph.name} ref={(el) => { glyphRefs.current[i] = el; }} className="brain__glyph">
              <path d={glyph.d} />
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}

/** Exported for the test that asserts density follows real work. */
export function signalCount(state: OrbState, running: number): number {
  return energy(state, running).signals;
}
