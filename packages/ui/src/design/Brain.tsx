import { useEffect, useRef, type ReactElement } from 'react';

import type { OrbState } from './Orb.js';
import { GLYPHS } from './glyphs.js';

/**
 * The brain — the whole of Home (D-45, D-49).
 *
 * Third build, and the first two are worth naming because each was wrong in a
 * way that only showed on screen. The first was hand-placed nodes and authored
 * edges: a *diagram* of a brain. The second made it live — drifting nodes,
 * edges recomputed from proximity — but it was a field with no focus, so the eye
 * had nowhere to land and it read as wallpaper.
 *
 * This one has a **core**. A bright nucleus at the centre with concentric rings,
 * and everything else orbits it: each node carries an angle and a radius rather
 * than a position, so the whole field turns around the middle. Inner nodes sweep
 * faster than outer ones, the way an accretion disc does, which is what stops
 * the rotation reading as a single rigid object being spun.
 *
 * That one change is what turns it from a texture into a thing with a centre.
 *
 * ## Scale
 *
 * A hundred and sixty nodes and a pool of four hundred edges, across the full
 * width of the screen. The previous version was legible and small; this is meant
 * to be the room's centrepiece, and density is most of what makes it feel like
 * thought rather than decoration.
 *
 * Egyptian glyphs ride the same orbits as marks rather than dots — ankh, wedjat,
 * djed, was, sun disc, scarab, the feather of Ma'at. Drawn as paths, never typed:
 * a hieroglyph font that may not be installed is a hero that renders as tofu.
 *
 * ## Why React never sees a frame
 *
 * The elements are created once and the loop writes `cx`, `cy`, `d`, `opacity`
 * and `transform` straight onto the DOM through refs. A hundred and sixty nodes
 * and four hundred edges reconciled at 60fps would be tens of thousands of
 * virtual-DOM diffs a second for a decoration. The edges are a pool, allocated
 * once and reused, because creating and destroying paths as connections come and
 * go would garbage-collect its way through every frame.
 *
 * ## It is still showing something
 *
 * Orbit speed, connection reach and signal count follow what is actually
 * running: an idle workspace turns slowly and is loosely wired, a busy one is
 * quick and dense. State drives hue, and every state is also written in words
 * beneath the shape (D-19 §4).
 *
 * Under `prefers-reduced-motion` the loop lays out one frame and stops. The
 * states stay distinct by hue and density, because reduced motion must not also
 * mean reduced information.
 */

export interface BrainProps {
  state: OrbState;
  /** How much is happening. Drives tempo, reach and signal count. */
  running?: number;
}

interface Node {
  /** Angle about the core, in radians. */
  a: number;
  /** Distance from the core, in viewBox units before the field's stretch. */
  rad: number;
  /** Angular velocity, scaled by radius in the loop. */
  va: number;
  /** Radial drift, reversed at the field's edges so nodes breathe in and out. */
  vr: number;
  r: number;
  phase: number;
  /** Index into GLYPHS, or -1 for a plain node. */
  glyph: number;
}

/** The field, in viewBox units. Wide, because the screen is. */
const W = 1600;
const H = 760;
const CX = W / 2;
const CY = H / 2;

/** The field is an ellipse: nodes are placed in polar and stretched to it. */
const XR = 760;
const YR = 350;

/** Nothing orbits inside this — the core lives there. */
const INNER = 0.11;
const OUTER = 1;

const NODE_COUNT = 340;
const GLYPH_COUNT = 11;
/** Enough for a dense moment; unused ones are hidden rather than removed. */
export const EDGE_POOL = 760;
/** Inner nodes wired back to the middle, so the core is part of the graph. */
const SPOKES = 40;

/**
 * The starting layout.
 *
 * Deterministic on purpose. A hero that is subtly different on every load is
 * charming once and unsettling afterwards, so the pseudo-random source is
 * seeded rather than `Math.random`.
 */
function makeNodes(): Node[] {
  const nodes: Node[] = [];
  let seed = 20260824;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  /**
   * Placed on a golden-angle spiral, not at random.
   *
   * Random angles clump — the first pass left a visible hole right of centre and
   * a crowded left, which reads as a rendering fault rather than as a field.
   * Phyllotaxis (the arrangement sunflower seeds use) covers a disc about as
   * evenly as anything can, and `sqrt` on the radius spreads them over the
   * disc's *area* so the rim is not thinner than the middle.
   *
   * A little jitter on top, or the regularity itself becomes the thing you see.
   */
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < NODE_COUNT; i += 1) {
    const rad = INNER + Math.sqrt((i + 0.5) / NODE_COUNT) * (OUTER - INNER)
      + (rnd() - 0.5) * 0.05;

    nodes.push({
      a: i * GOLDEN + (rnd() - 0.5) * 0.22,
      rad,
      // Inner orbits sweep faster, the way an accretion disc does. A constant
      // angular velocity turns the whole field as one rigid object.
      va: (0.00035 + rnd() * 0.0004) * (rnd() > 0.5 ? 1 : -1),
      vr: (rnd() - 0.5) * 0.0009,
      // Smaller than before, and there are twice as many. What makes the field
      // read as thought is how many there are, not how big each one is — bigger
      // dots at this count would be a bag of marbles.
      r: 1.5 + rnd() * 3.1,
      phase: rnd() * Math.PI * 2,
      glyph: i % 31 === 9 && nodes.filter((n) => n.glyph >= 0).length < GLYPH_COUNT
        ? nodes.filter((n) => n.glyph >= 0).length
        : -1,
    });
  }
  return nodes;
}

/** Tempo and density, from what is actually happening. */
function energy(state: OrbState, running: number): { speed: number; reach: number; signals: number } {
  if (state === 'offline') return { speed: 0, reach: 56, signals: 0 };
  if (state === 'failed') return { speed: 0.3, reach: 54, signals: 1 };
  if (state === 'awaiting') return { speed: 0.6, reach: 68, signals: 4 };

  /**
   * Working looks and behaves like working.
   *
   * Idle turns slowly, is loosely wired and carries a few signals. Under load it
   * sweeps three times faster, reaches far enough that the field visibly knits
   * together, and lights up an order of magnitude more paths. All three move at
   * once because any one of them alone is too subtle to notice from across a
   * room — which was the note.
   */
  const load = Math.min(running, 6) / 6;
  return {
    speed: 0.7 + load * 2.6,
    reach: 62 + load * 30,
    signals: 4 + Math.round(load * 26),
  };
}

export function Brain({ state, running = 0 }: BrainProps): ReactElement {
  const nodesRef = useRef<Node[]>(makeNodes());
  const dotRefs = useRef<(SVGCircleElement | null)[]>([]);
  const glyphRefs = useRef<(SVGGElement | null)[]>([]);
  const edgeRefs = useRef<(SVGPathElement | null)[]>([]);
  const coreRef = useRef<SVGGElement | null>(null);
  const ringRefs = useRef<(SVGCircleElement | null)[]>([]);
  /** Read inside the loop, which starts once and must not close over stale props. */
  const energyRef = useRef(energy(state, running));
  energyRef.current = energy(state, running);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const nodes = nodesRef.current;
    const xs = new Float32Array(nodes.length);
    const ys = new Float32Array(nodes.length);
    let frame = 0;
    let t = 0;

    const draw = (): void => {
      const { speed, reach, signals } = energyRef.current;
      t += 1;

      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i]!;

        if (!reduced && speed > 0) {
          // Divided by radius: inner nodes sweep faster than outer ones, which
          // is what keeps the field from turning as one rigid disc.
          n.a += (n.va * speed) / Math.max(n.rad, 0.18);
          n.rad += n.vr * speed;
          if (n.rad < INNER || n.rad > OUTER) {
            n.vr = -n.vr;
            n.rad = Math.min(OUTER, Math.max(INNER, n.rad));
          }
        }

        const x = CX + Math.cos(n.a) * n.rad * XR;
        const y = CY + Math.sin(n.a) * n.rad * YR;
        xs[i] = x;
        ys[i] = y;

        // Each node breathes on its own phase; together they read as one slow
        // respiration rather than a strobe.
        const breath = 1 + Math.sin(t * 0.021 + n.phase) * 0.26;

        if (n.glyph >= 0) {
          const g = glyphRefs.current[n.glyph];
          if (g) {
            // Floored: a glyph scaled off a small node's radius becomes an
            // illegible scratch, and these are the immersion.
            const s = (Math.max(n.r, 6.2) * 3.4 * breath) / 12;
            g.setAttribute('transform',
              `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${s.toFixed(3)}) translate(-12 -12)`);
            g.setAttribute('opacity', (0.55 + Math.sin(t * 0.021 + n.phase) * 0.3).toFixed(3));
          }
        } else {
          const dot = dotRefs.current[i];
          if (dot) {
            dot.setAttribute('cx', x.toFixed(1));
            dot.setAttribute('cy', y.toFixed(1));
            dot.setAttribute('r', (n.r * breath).toFixed(2));
          }
        }
      }

      /**
       * Edges from proximity, recomputed every frame.
       *
       * Nothing decides to add or remove a connection — they are a function of
       * where the nodes currently are, so they form and dissolve as the field
       * turns. Opacity falls off with distance, so a link fades in as it forms
       * rather than snapping into being.
       */
      let e = 0;

      // The spokes first, so the core is wired into the graph rather than
      // floating in a hole in the middle of it.
      for (let i = 0; i < nodes.length && e < SPOKES; i += 1) {
        if (nodes[i]!.rad > 0.42) continue;
        const path = edgeRefs.current[e];
        if (path) {
          path.setAttribute('d', `M${CX} ${CY}L${xs[i]!.toFixed(1)} ${ys[i]!.toFixed(1)}`);
          path.setAttribute('opacity', (0.34 * (1 - nodes[i]!.rad / 0.42)).toFixed(3));
          path.setAttribute('data-live', 'false');
        }
        e += 1;
      }

      /**
       * Squared distance in the inner loop.
       *
       * Three hundred and forty nodes is fifty-eight thousand pairs a frame, and
       * `Math.hypot` is famously slow — it guards against overflow nobody here
       * can hit. The square root is only taken for the handful of pairs that
       * actually became an edge.
       */
      const reach2 = reach * reach;

      for (let i = 0; i < nodes.length && e < EDGE_POOL; i += 1) {
        for (let j = i + 1; j < nodes.length && e < EDGE_POOL; j += 1) {
          const dx = xs[i]! - xs[j]!;
          const dy = ys[i]! - ys[j]!;
          const d2 = dx * dx + dy * dy;
          if (d2 > reach2) continue;
          const dist = Math.sqrt(d2);

          const path = edgeRefs.current[e];
          if (path) {
            // Bowed off the midpoint: straight lines read as a circuit diagram,
            // arcs read as tissue.
            const mx = (xs[i]! + xs[j]!) / 2 + dy * 0.06;
            const my = (ys[i]! + ys[j]!) / 2 - dx * 0.06;
            path.setAttribute('d',
              `M${xs[i]!.toFixed(1)} ${ys[i]!.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${xs[j]!.toFixed(1)} ${ys[j]!.toFixed(1)}`);
            path.setAttribute('opacity', (0.14 + 0.66 * (1 - dist / reach)).toFixed(3));
            // A few carry a travelling signal. Chosen by slot, so the set moves
            // as the graph rewires rather than staying on fixed pairs.
            path.setAttribute('data-live', e % 13 === 0 && e / 13 < signals ? 'true' : 'false');
          }
          e += 1;
        }
      }
      // Whatever the pool did not need this frame is hidden, not removed.
      for (; e < EDGE_POOL; e += 1) edgeRefs.current[e]?.setAttribute('opacity', '0');

      // The core: rings turning against each other, and a nucleus that breathes.
      // The core beats harder when she is working, and the rings speed up with
      // it — the middle is where the eye already is, so it is where a change of
      // state is most likely to be seen.
      const busy = Math.min(signals / 30, 1);
      const pulse = 1 + Math.sin(t * (0.024 + busy * 0.05)) * (0.13 + busy * 0.16);
      coreRef.current?.setAttribute('transform',
        `translate(${CX} ${CY}) scale(${pulse.toFixed(3)}) translate(${-CX} ${-CY})`);
      for (let i = 0; i < ringRefs.current.length; i += 1) {
        const ring = ringRefs.current[i];
        if (!ring) continue;
        const dir = i % 2 === 0 ? 1 : -1;
        ring.setAttribute('transform',
          `rotate(${((t * (0.12 + i * 0.05) * (1 + busy * 2.4) * dir) % 360).toFixed(2)} ${CX} ${CY})`);
      }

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

      <svg className="brain__svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice">
        <g className="brain__edges">
          {Array.from({ length: EDGE_POOL }, (_, i) => (
            <path key={i} ref={(el) => { edgeRefs.current[i] = el; }} className="brain__edge" opacity="0" />
          ))}
        </g>

        {/* The core, under the nodes so a passing node reads as being in front
            of it rather than punched out of it. */}
        <g ref={coreRef} className="brain__core">
          {[196, 156, 118, 84, 56].map((r, i) => (
            <circle
              key={r}
              ref={(el) => { ringRefs.current[i] = el; }}
              className="brain__ring"
              cx={CX} cy={CY} r={r}
              pathLength={100}
              data-ring={i}
            />
          ))}
          <circle className="brain__halo" cx={CX} cy={CY} r={62} />
          <circle className="brain__nucleus" cx={CX} cy={CY} r={26} />
        </g>

        <g className="brain__nodes">
          {nodes.map((n, i) => (n.glyph >= 0 ? null : (
            <circle
              key={i}
              ref={(el) => { dotRefs.current[i] = el; }}
              className="brain__node"
              r={n.r}
              data-hub={n.r > 4.1 ? 'true' : undefined}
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
