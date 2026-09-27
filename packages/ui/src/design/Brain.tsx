import { useEffect, useRef, type ReactElement } from 'react';

import type { OrbState } from './Orb.js';
import { GLYPHS } from './glyphs.js';
import { gloss } from '../ui/egypt.js';

/**
 * The brain — the whole of Home (D-45 as amended, D-49).
 *
 * Fifth build. Each previous one was wrong in a way only the screen could show:
 * a static diagram, then a field with no focus, then a flat disc with a core.
 * This one is **volumetric** — the nodes live in a three-dimensional ellipsoid
 * that turns, and what you see is a perspective projection of it.
 *
 * ## The 3D is real, not a texture
 *
 * Every node has an `(x, y, z)` on an ellipsoid shell. The field rotates about
 * its vertical axis with a slight tilt, and each frame projects through a
 * pinhole: `scale = FOCAL / (FOCAL + z)`. Near nodes come out larger, brighter
 * and further from centre; far ones shrink toward the vanishing point and fade.
 * Edges inherit the depth of their dimmer end, so the far side of the volume
 * recedes as a whole rather than as a set of independently bright lines.
 *
 * No library. A 3D graph package would bring WebGL, a scene graph and a few
 * hundred kilobytes to draw what is four lines of arithmetic here — and it would
 * not inherit the design system's tokens or its two themes, which is most of
 * what makes this look like Cleopatra rather than like a demo.
 *
 * Painter's algorithm is deliberately **not** used. Sorting 340 elements by
 * depth and reordering the DOM every frame costs more than it buys when the
 * marks are small and translucent; size, opacity and brightness carry the depth
 * on their own.
 *
 * ## Denser and brighter in the middle
 *
 * Radius is `u^0.85` rather than `sqrt(u)`. Area-uniform sampling looks
 * *correct* and reads as flat, because a real mass has more of everything near
 * its centre. Node size and opacity also fall off with radius, so the core is
 * where the eye lands from across a room.
 *
 * ## It answers to the cursor
 *
 * The pointer tilts the volume — the rotation eases toward wherever you are, so
 * moving the mouse turns the object rather than dragging a parallax layer. A
 * click sends a ring outward from where you clicked: nodes brighten and swell as
 * it passes and settle behind it.
 *
 * ## Colour
 *
 * Gold, with faience, nile and terracotta threaded through it — the design
 * system's own secondary ramps, which are turquoise, lapis and carnelian, the
 * three stones an Egyptian goldsmith actually worked in. Using them is more
 * faithful to D-45's brief than gold alone, not less (D-45 as amended).
 */

export interface BrainProps {
  state: OrbState;
  /** How much is happening. Drives tempo, reach and signal count. */
  running?: number;
}

interface Node {
  /** Position on the ellipsoid, before rotation. */
  x: number;
  y: number;
  z: number;
  /** Orbital rates about the vertical axis and in the vertical plane. */
  va: number;
  vy: number;
  /** Distance from centre, 0..1. Drives size, brightness and density. */
  rad: number;
  r: number;
  phase: number;
  /** Index into GLYPHS, or -1. */
  glyph: number;
  /** Index into the tone palette. */
  tone: number;
}

const W = 1600;
const H = 860;
const CX = W / 2;
const CY = H / 2;

/** Semi-axes of the volume the nodes live in. */
const XR = 700;
const YR = 330;
const ZR = 430;

/** Pinhole distance. Larger is a longer lens: less perspective, less drama. */
const FOCAL = 900;

/** How far the cursor's local effect carries, in viewBox units. */
const CURSOR_REACH = 190;

const NODE_COUNT = 360;
const GLYPH_COUNT = 12;
export const EDGE_POOL = 760;
const SPOKES = 44;
/** Gold, then the three stones. Mostly gold — the others are accents. */
const TONES = 5;

function makeNodes(): Node[] {
  const nodes: Node[] = [];
  let seed = 20260824;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < NODE_COUNT; i += 1) {
    /**
     * Denser toward the middle.
     *
     * `sqrt(u)` spreads points evenly over a volume, which is *correct* and
     * reads as flat — a real mass has more of everything near its centre. The
     * lower exponent pulls the population inward.
     */
    const rad = 0.09 + Math.pow(rnd(), 0.85) * 0.91;

    // A direction, sampled so the shell is not banded at the poles.
    const theta = rnd() * Math.PI * 2;
    const phi = Math.acos(2 * rnd() - 1);

    nodes.push({
      x: Math.sin(phi) * Math.cos(theta) * rad,
      y: Math.cos(phi) * rad,
      z: Math.sin(phi) * Math.sin(theta) * rad,
      va: (0.0006 + rnd() * 0.0011) * (rnd() > 0.5 ? 1 : -1),
      vy: (rnd() - 0.5) * 0.0007,
      rad,
      // Smaller further out, so the middle carries the mass.
      r: (1.4 + rnd() * 3.0) * (1.35 - rad * 0.5),
      phase: rnd() * Math.PI * 2,
      glyph: i % 31 === 9 && nodes.filter((n) => n.glyph >= 0).length < GLYPH_COUNT
        ? nodes.filter((n) => n.glyph >= 0).length
        : -1,
      /**
       * Mostly gold.
       *
       * The stones are accents; an even split across five hues would be a
       * fruit salad rather than a goldsmith's palette.
       */
      tone: rnd() < 0.72 ? (rnd() < 0.5 ? 0 : 1) : 2 + Math.floor(rnd() * (TONES - 2)),
    });
  }
  return nodes;
}

/**
 * How alive the field is, from what is actually running.
 *
 * The gap between resting and working was too small to notice. Resting is now
 * genuinely quiet — a third of the old drift, half the lit paths, a slow breath
 * — so that working can be loud without either state looking wrong. An ambient
 * object that is always at seven-tenths has no way to tell you anything.
 */
function energy(state: OrbState, running: number): {
  speed: number; reach: number; signals: number; breath: number;
} {
  if (state === 'offline') return { speed: 0, reach: 48, signals: 0, breath: 0 };
  if (state === 'failed') return { speed: 0.16, reach: 46, signals: 1, breath: 0.008 };
  if (state === 'awaiting') return { speed: 0.3, reach: 58, signals: 3, breath: 0.02 };

  const load = Math.min(running, 6) / 6;
  return {
    // Resting drifts; working sweeps. Ten times over, not a nudge.
    speed: 0.24 + load * 2.9,
    reach: 52 + load * 34,
    signals: 2 + Math.round(load * 30),
    // The pulse itself slows down at rest, which is most of what makes the
    // quiet state read as quiet rather than as merely dimmer.
    breath: 0.012 + load * 0.026,
  };
}

export function Brain({ state, running = 0 }: BrainProps): ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const nodesRef = useRef<Node[]>(makeNodes());
  const dotRefs = useRef<(SVGCircleElement | null)[]>([]);
  const glyphRefs = useRef<(SVGGElement | null)[]>([]);
  const edgeRefs = useRef<(SVGPathElement | null)[]>([]);
  const coreRef = useRef<SVGGElement | null>(null);
  const ringRefs = useRef<(SVGCircleElement | null)[]>([]);
  const energyRef = useRef(energy(state, running));
  energyRef.current = energy(state, running);

  /** Where the pointer is, in -1..1 over the host. Eased toward in the loop. */
  const pointerRef = useRef({ x: 0, y: 0, active: false });
  /** Ripples from clicks: a projected origin and the frame it started on. */
  const ripplesRef = useRef<{ x: number; y: number; born: number }[]>([]);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const host = hostRef.current;
    const nodes = nodesRef.current;

    const xs = new Float32Array(nodes.length);
    const ys = new Float32Array(nodes.length);
    const ks = new Float32Array(nodes.length);   // projected scale: the depth cue
    // Last-written values, so unchanged attributes are not rewritten each frame.
    const lastLive: string[] = new Array(EDGE_POOL).fill('');
    const lastTone: number[] = new Array(EDGE_POOL).fill(-1);
    const lastHidden: boolean[] = new Array(EDGE_POOL).fill(false);
    let frame = 0;
    /**
     * Elapsed time in frame-equivalents at 60fps, not a frame counter.
     *
     * It *was* a counter — `t += 1` every frame — which quietly made animation
     * speed a function of frame rate. Dark mode runs at ~52fps because
     * `drop-shadow` on 360 nodes forces off-screen compositing; light mode sets
     * those filters to `none` and hits 60. So the same brain ran about 15%
     * faster in light mode, which is what was reported, and would have run at
     * half speed on a slower machine.
     *
     * Advancing by measured time makes the motion identical everywhere and is
     * the difference between an animation and a frame-rate readout.
     */
    let t = 0;
    let last = performance.now();

    const onMove = (e: PointerEvent): void => {
      if (!host) return;
      const box = host.getBoundingClientRect();
      pointerRef.current = {
        x: ((e.clientX - box.left) / box.width) * 2 - 1,
        y: ((e.clientY - box.top) / box.height) * 2 - 1,
        active: true,
      };
    };
    const onLeave = (): void => { pointerRef.current.active = false; };
    const onDown = (e: PointerEvent): void => {
      if (!host) return;
      const box = host.getBoundingClientRect();
      // Stored in viewBox units so the ripple can be compared against projected
      // node positions without converting every node back to screen space.
      ripplesRef.current.push({
        x: ((e.clientX - box.left) / box.width) * W,
        y: ((e.clientY - box.top) / box.height) * H,
        born: t,
      });
      if (ripplesRef.current.length > 4) ripplesRef.current.shift();
    };

    host?.addEventListener('pointermove', onMove);
    host?.addEventListener('pointerleave', onLeave);
    host?.addEventListener('pointerdown', onDown);

    const draw = (): void => {
      const { speed, reach, signals, breath: breathRate } = energyRef.current;

      const now = performance.now();
      /**
       * Clamped to four frames.
       *
       * A backgrounded tab resumes with a gap of seconds, and an unclamped step
       * would teleport every node across the field in one frame — which looks
       * like a crash, not a catch-up.
       */
      const dt = Math.min((now - last) / 16.667, 4);
      last = now;
      t += dt;

      /**
       * The pointer no longer turns the volume.
       *
       * Tilting the whole object toward the cursor made the brain feel like a
       * thing being dragged — every mouse movement anywhere on screen swung all
       * 360 nodes, which is a lot of motion to spend on a hover. It reacts
       * locally now: what is near the cursor lights up and eases aside, and the
       * rest of the field carries on.
       */
      const pointer = pointerRef.current;
      const px = pointer.active ? ((pointer.x + 1) / 2) * W : -9999;
      const py = pointer.active ? ((pointer.y + 1) / 2) * H : -9999;

      const spin = reduced ? 0 : t * 0.0016 * speed;
      const ax = 0.28;
      const ay = spin;
      const cosY = Math.cos(ay); const sinY = Math.sin(ay);
      const cosX = Math.cos(ax); const sinX = Math.sin(ax);

      const ripples = ripplesRef.current;

      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i]!;

        if (!reduced && speed > 0) {
          // Turn about the vertical axis in the node's own frame, so the volume
          // is not a rigid body — inner shells sweep faster.
          const a = (n.va * speed * dt) / Math.max(n.rad, 0.2);
          const c = Math.cos(a); const s = Math.sin(a);
          const nx = n.x * c - n.z * s;
          n.z = n.x * s + n.z * c;
          n.x = nx;
          n.y += n.vy * speed * dt;
          if (Math.abs(n.y) > n.rad) n.vy = -n.vy;
        }

        // Rotate into view, then project.
        const x1 = n.x * cosY - n.z * sinY;
        const z1 = n.x * sinY + n.z * cosY;
        const y1 = n.y * cosX - z1 * sinX;
        const z2 = n.y * sinX + z1 * cosX;

        const k = FOCAL / (FOCAL + z2 * ZR);
        const x = CX + x1 * XR * k;
        const y = CY + y1 * YR * k;
        ks[i] = k;

        const breath = 1 + Math.sin(t * breathRate + n.phase) * (0.14 + breathRate * 6);

        /**
         * Brightness falls off with distance from the centre and with depth.
         *
         * Two separate cues doing the same job: the middle is denser *and*
         * brighter, and the far side of the volume recedes. Either alone reads
         * as a flat disc with a hotspot.
         */
        let bright = (1.25 - n.rad * 0.55) * (0.45 + (k - 0.62) * 1.5);

        /**
         * Local response to the cursor.
         *
         * Within `CURSOR_REACH` a node brightens, swells a little and eases
         * away from the pointer — the displacement is applied at draw time and
         * never written back, so hovering cannot slowly deform the field.
         */
        let ox = 0;
        let oy = 0;
        let swell = 1;
        if (pointer.active) {
          const pdx = x - px;
          const pdy = y - py;
          const pd2 = pdx * pdx + pdy * pdy;
          if (pd2 < CURSOR_REACH * CURSOR_REACH) {
            const pd = Math.sqrt(pd2) || 1;
            const near = 1 - pd / CURSOR_REACH;
            bright += near * 0.9;
            swell = 1 + near * 0.55;
            const push = near * near * 26;
            ox = (pdx / pd) * push;
            oy = (pdy / pd) * push;
          }
        }

        // A click sends a ring out; nodes brighten and swell as it passes.
        for (let ri = 0; ri < ripples.length; ri += 1) {
          const age = t - ripples[ri]!.born;
          if (age > 90) continue;
          const d = Math.hypot(x - ripples[ri]!.x, y - ripples[ri]!.y);
          const front = age * 11;
          const band = Math.abs(d - front);
          if (band < 90) bright += (1 - band / 90) * (1 - age / 90) * 1.5;
        }
        bright = Math.max(0.05, Math.min(bright, 2));

        // Written after the cursor offset, so edges start where the dot is drawn.
        const dx0 = x + ox;
        const dy0 = y + oy;
        xs[i] = dx0; ys[i] = dy0;

        if (n.glyph >= 0) {
          const g = glyphRefs.current[n.glyph];
          if (g) {
            const s = (Math.max(n.r, 5.4) * 3.2 * breath * k * swell) / 12;
            g.setAttribute('transform',
              `translate(${dx0.toFixed(1)} ${dy0.toFixed(1)}) scale(${s.toFixed(3)}) translate(-12 -12)`);
            g.setAttribute('opacity', Math.min(bright * 0.7, 1).toFixed(3));
          }
        } else {
          const dot = dotRefs.current[i];
          if (dot) {
            dot.setAttribute('cx', dx0.toFixed(1));
            dot.setAttribute('cy', dy0.toFixed(1));
            dot.setAttribute('r', (n.r * breath * k * swell).toFixed(2));
            dot.setAttribute('opacity', Math.min(bright, 1).toFixed(3));
          }
        }
      }

      let e = 0;

      // Spokes, so the core is wired into the graph rather than floating in a
      // hole in the middle of it.
      for (let i = 0; i < nodes.length && e < SPOKES; i += 1) {
        if (nodes[i]!.rad > 0.4) continue;
        const path = edgeRefs.current[e];
        if (path) {
          lastHidden[e] = false;
          path.setAttribute('d', `M${CX} ${CY}L${xs[i]!.toFixed(1)} ${ys[i]!.toFixed(1)}`);
          path.setAttribute('opacity', (0.4 * (1 - nodes[i]!.rad / 0.4) * ks[i]!).toFixed(3));
          if (lastLive[e] !== 'false') { path.setAttribute('data-live', 'false'); lastLive[e] = 'false'; }
          if (lastTone[e] !== 0) { path.setAttribute('data-tone', '0'); lastTone[e] = 0; }
        }
        e += 1;
      }

      /**
       * Squared distance in the inner loop.
       *
       * 360 nodes is 64,000 pairs a frame, and `Math.hypot` guards against an
       * overflow nobody here can reach. The square root is only taken for pairs
       * that actually became an edge.
       */
      const reach2 = reach * reach;

      /**
       * Signals are counted among the proximity edges, not the whole pool.
       *
       * They were selected as `e % 13` over the pool index — but the spokes
       * occupy the first 44 slots and force `data-live` off, so every slot the
       * rule chose at rest fell inside that range and **no signal ever lit when
       * idle**. Working lit 13 of an intended 32 for the same reason. Counting
       * from the first proximity edge is the fix; found by measuring the lit
       * count rather than by looking at it, because two missing sparks in a
       * field of 360 is not something the eye reports.
       */
      let linked = 0;
      const every = 13;

      for (let i = 0; i < nodes.length && e < EDGE_POOL; i += 1) {
        for (let j = i + 1; j < nodes.length && e < EDGE_POOL; j += 1) {
          const dx = xs[i]! - xs[j]!;
          const dy = ys[i]! - ys[j]!;
          const d2 = dx * dx + dy * dy;
          if (d2 > reach2) continue;

          const path = edgeRefs.current[e];
          if (path) {
            lastHidden[e] = false;
            const dist = Math.sqrt(d2);
            const mx = (xs[i]! + xs[j]!) / 2 + dy * 0.06;
            const my = (ys[i]! + ys[j]!) / 2 - dx * 0.06;
            path.setAttribute('d',
              `M${xs[i]!.toFixed(1)} ${ys[i]!.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${xs[j]!.toFixed(1)} ${ys[j]!.toFixed(1)}`);
            // The dimmer end sets the depth, so the far side of the volume
            // recedes as one surface rather than as separate bright lines.
            const depth = Math.min(ks[i]!, ks[j]!);
            path.setAttribute('opacity',
              ((0.1 + 0.6 * (1 - dist / reach)) * (0.3 + (depth - 0.62) * 1.6)).toFixed(3));
            /**
             * Written only when they change.
             *
             * `setAttribute` costs the same whether or not the value differs,
             * and these two are stable for most edges across most frames —
             * 1,500 redundant writes a frame was several milliseconds of the
             * budget for nothing.
             */
            const live = linked % every === 0 && linked / every < signals ? 'true' : 'false';
            linked += 1;
            if (lastLive[e] !== live) { path.setAttribute('data-live', live); lastLive[e] = live; }
            // An edge takes the tone of its first end, so colour travels along
            // the graph instead of speckling it.
            const tone = nodes[i]!.tone;
            if (lastTone[e] !== tone) { path.setAttribute('data-tone', String(tone)); lastTone[e] = tone; }
          }
          e += 1;
        }
      }
      // Hiding a path that is already hidden is a write for nothing, and on a
      // quiet frame most of the pool is already hidden.
      for (; e < EDGE_POOL; e += 1) {
        if (lastHidden[e]) continue;
        edgeRefs.current[e]?.setAttribute('opacity', '0');
        lastHidden[e] = true;
      }

      const busy = Math.min(signals / 32, 1);
      const pulse = 1 + Math.sin(t * (0.012 + busy * 0.06)) * (0.07 + busy * 0.22);
      coreRef.current?.setAttribute('transform',
        `translate(${CX} ${CY}) scale(${pulse.toFixed(3)}) translate(${-CX} ${-CY})`);
      /**
       * The rings are orbits, not circles drawn on top.
       *
       * Flat rings over a volume cancel the depth the rest of the frame just
       * built — the eye reads them as a 2D overlay and the whole thing goes
       * flat. Each one is squashed by the cosine of its own tilt plus the
       * scene's, so they present as ellipses seen at an angle and swing as the
       * volume turns. Five of them at different tilts is an armillary, which is
       * both the strongest depth cue here and the right object for this product.
       */
      for (let i = 0; i < ringRefs.current.length; i += 1) {
        const ring = ringRefs.current[i];
        if (!ring) continue;
        const dir = i % 2 === 0 ? 1 : -1;
        const tilt = 0.34 + i * 0.26 + ax * (1 + i * 0.15);
        // Never fully edge-on: a ring at zero height is a line, and five lines
        // through the core is a scribble.
        const squash = Math.max(Math.abs(Math.cos(tilt)), 0.12);
        const spinDeg = (t * (0.1 + i * 0.045) * (1 + busy * 2.4) * dir) % 360;
        ring.setAttribute('transform',
          `translate(${CX} ${CY}) rotate(${spinDeg.toFixed(2)}) scale(1 ${squash.toFixed(3)}) translate(${-CX} ${-CY})`);
      }

      if (!reduced) frame = requestAnimationFrame(draw);
    };

    draw();
    return () => {
      cancelAnimationFrame(frame);
      host?.removeEventListener('pointermove', onMove);
      host?.removeEventListener('pointerleave', onLeave);
      host?.removeEventListener('pointerdown', onDown);
    };
  }, []);

  const nodes = nodesRef.current;

  return (
    <div className="brain" data-state={state} ref={hostRef} aria-hidden="true">
      <div className="brain__wash" />

      <svg className="brain__svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice">
        <g className="brain__edges">
          {Array.from({ length: EDGE_POOL }, (_, i) => (
            <path key={i} ref={(el) => { edgeRefs.current[i] = el; }} className="brain__edge" opacity="0" />
          ))}
        </g>

        <g ref={coreRef} className="brain__core">
          {[214, 168, 126, 90, 58].map((r, i) => (
            <circle
              key={r}
              ref={(el) => { ringRefs.current[i] = el; }}
              className="brain__ring"
              cx={CX} cy={CY} r={r}
              data-ring={i}
            />
          ))}
          <circle className="brain__halo" cx={CX} cy={CY} r={64} />
          <circle className="brain__nucleus" cx={CX} cy={CY} r={27} />
        </g>

        <g className="brain__nodes">
          {nodes.map((n, i) => (n.glyph >= 0 ? null : (
            <circle
              key={i}
              ref={(el) => { dotRefs.current[i] = el; }}
              className="brain__node"
              r={n.r}
              data-tone={n.tone}
              data-hub={n.r > 3.6 ? 'true' : undefined}
            />
          )))}
        </g>

        {/* Eleven of the marks in the graph are signs rather than dots, and
            every one of them now says what it is (D-77).

            They have been decorative since D-45 — an ankh and a wedjat in the
            constellation is what makes this hero unmistakably *this* product's
            rather than any AI dashboard's — but a decoration nobody can name is
            a decoration, and a decoration you can hover is an easter egg. The
            gloss is the sign's meaning *and* what it has to do with the app.

            `<title>` rather than a tooltip component: the brain is one canvas of
            360 animated marks, and eleven React popovers tracking transforms
            that are written imperatively every frame would be eleven bugs. The
            browser's own tooltip follows the element for free.

            The whole brain is `aria-hidden`, so this adds nothing to the
            accessibility tree — which is right. It is an ornament, and it says
            nothing a screen reader user is missing. */}
        <g className="brain__glyphs">
          {GLYPHS.slice(0, GLYPH_COUNT).map((glyph, i) => {
            const said = gloss(glyph.name);
            return (
              <g key={glyph.name} ref={(el) => { glyphRefs.current[i] = el; }} className="brain__glyph">
                {said && <title>{`${said.name} — ${said.means}. Here: ${said.here}.`}</title>}
                {/* A stroked mark is almost impossible to hover. This is the
                    target; it is never drawn. */}
                <circle cx="12" cy="12" r="13" fill="transparent" stroke="none" />
                <path d={glyph.d} />
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

/** Exported for the test that asserts density follows real work. */
export function signalCount(state: OrbState, running: number): number {
  return energy(state, running).signals;
}
