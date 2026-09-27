import { type ReactElement } from 'react';
import {
  FLOOD, HER_NAME, NUMERAL_MARKS, civilDate, civilLine, decanOfYear,
  gloss, numeral, SEASON_MEANS, type FloodStep,
} from './egypt.js';
import { GLYPHS } from '../design/glyphs.js';

/**
 * The drawn half of D-77 — the marks the app wears.
 *
 * Everything here is stroked in `currentColor` at a light weight, the way
 * `motifs.tsx` is, so a mark inherits whatever tone the surface around it is
 * using and no colour literal ever enters the app's own code (D-45).
 *
 * **Why this file and not `design/`.** The design system in `../design` is
 * vendored: its README says not to edit it to change the app, and re-vendoring
 * has to stay a readable diff. These are the app's own ornaments, so they live
 * on the app's side of that line. `glyphs.ts` is the exception already
 * documented there — it was authored for this product under D-45, not supplied.
 *
 * **Decorative, never a control.** Same rule the motifs are held to: nothing in
 * here is clickable, and every one is `aria-hidden` with the meaning carried in
 * text beside it. A sun that sometimes means "morning" and sometimes means
 * "press here" teaches people to press suns.
 */

function Ink({ children, width, height, box, className }: {
  children: React.ReactNode;
  width: number;
  height: number;
  box: string;
  className?: string | undefined;
}): ReactElement {
  return (
    <svg
      className={className}
      width={width}
      height={height}
      viewBox={box}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/* ─────────────────────────────── her name ─────────────────────────────── */

/**
 * The eleven signs, in the order the obelisk has them.
 *
 * Each is authored in an 18-wide, 26-tall box sitting on a shared baseline, so
 * the row can be laid out by translation alone. They are silhouettes, not
 * facsimiles — at 24px a faithful vulture is a smudge, and a legible one that
 * is plainly a bird is the better lie.
 */
const SIGN_PATHS: Record<string, string> = {
  /* N29 — a slope of sand: a flat-topped mound with the rise on the left. The
     first version curled and read as a hook, which is a different sign. */
  N29: 'M2.5 20.5h14.5 M2.5 20.5V16c0-3.6 2.4-5.8 5.6-5.8H17v10.3',
  /* E23 — a lion lying down. A long low body, the head up at the front, the
     tail out behind. The first version was a stroke with a blob on it: at this
     size a lion has to be given its length or it is not an animal at all. */
  E23: 'M1.5 18.5h14.6 M2.6 18.5v-2.6c0-1.9 1.5-3.2 3.4-3.2h6.1'
    + ' M12.1 12.7V8.9 M12.1 8.9l4.4-1.9-4.4-1.7'
    + ' M1.5 18.5c-1.4.4-1.9 1.7-1.5 3',
  // M17 — a flowering reed.
  M17: 'M9 22V9 M9 9c-2.4-3-1.6-6.4 0-8 1.6 1.6 2.4 5 0 8',
  // V4 — a lasso: a loop with the rope running down.
  V4: 'M9 5a4.4 4.4 0 1 0 .01 0z M9 13.8V22',
  // Q3 — a reed mat, standing.
  Q3: 'M4 6h11v15H4z',
  // G1 — the Egyptian vulture, standing.
  G1: 'M5 21h8 M7 21v-4 M11 21v-4 M5.5 17c-.6-4 2.2-7 6-7.4l3.4-2.6 M14.9 7l2.6.8-2.2 1.6',
  // D46 — a hand, flat, thumb beneath.
  D46: 'M2 12h11.5c3 0 3 4.4 0 4.4H2z M4.5 12V8.4',
  // D21 — a mouth.
  D21: 'M2 14c3.4-3.4 11.6-3.4 15 0-3.4 3.4-11.6 3.4-15 0z',
  // X1 — a loaf of bread, flat side down.
  X1: 'M2.5 17h14 M2.5 17a7 4.6 0 0 1 14 0',
  // H8 — an egg. The sign that says this name belongs to a woman.
  H8: 'M9.5 5.5c3.4 0 5.4 3.4 5.4 7s-2 6.6-5.4 6.6-5.4-3-5.4-6.6 2-7 5.4-7z',
};

/**
 * Cleopatra's cartouche.
 *
 * The oval is a shen — a loop of rope with no end, so that everything inside it
 * is encircled and protected — pulled long to fit a name, and tied off with a
 * bar at the end. That is literally what a cartouche is, and it is why this
 * product calls its approval prompt one: a thing inside the rope is named, and
 * nothing acts on it unnamed (D-11).
 */
export function HerCartouche({ height = 44 }: { height?: number }): ReactElement {
  const step = 24;
  const left = 20;
  const width = left * 2 + HER_NAME.length * step + 14;

  return (
    <Ink className="her-name" width={width * (height / 56)} height={height}
         box={`0 0 ${width} 56`}>
      {/* The rope, and the knot that closes it. The bar sits on the loop's end
          and is shorter than it is tall — drawn full height and a few pixels
          clear, it read as a separate mark standing next to the cartouche. */}
      <rect x="4" y="5" width={width - 22} height="46" rx="23" strokeWidth={1.8} />
      <path d={`M${width - 18} 13v30`} strokeWidth={1.8} />

      {HER_NAME.map((sign, i) => (
        <g key={`${sign.gardiner}-${i}`} transform={`translate(${left + i * step}, 15)`}>
          <path d={SIGN_PATHS[sign.gardiner]!} transform="scale(0.86)" />
        </g>
      ))}
    </Ink>
  );
}

/** Her name in the transliteration Egyptologists write, for the line beneath. */
export const HER_NAME_READ = HER_NAME.map((s) => s.sound).filter((s) => s !== '—').join('-');

/* ──────────────────────────────── shabti ──────────────────────────────── */

/**
 * A shabti — the figure buried to answer for you.
 *
 * They were inscribed with Book of the Dead spell 6, which has the figure reply
 * when it is called on: "Here am I," you shall say. A tomb might hold one for
 * every day of the year and thirty-six overseers for them.
 *
 * It is the best object Egypt has for what an automation actually is: a thing
 * you write the instructions on once, put away, and which answers whenever it
 * is counted on — including on the days you are not there.
 */
export function Shabti({ size = 24 }: { size?: number }): ReactElement {
  return (
    <Ink width={size} height={size} box="0 0 24 24">
      {/* The wig, and the face inside it. */}
      <path d="M8.5 8.5c0-3 1.5-5 3.5-5s3.5 2 3.5 5" />
      <path d="M12 3.5v5" />
      {/* The body, wrapped, tapering to the plinth. */}
      <path d="M8.5 8.5c-.6 4-.8 8.5-.4 12.5h7.8c.4-4 .2-8.5-.4-12.5z" />
      {/* The arms crossed over the chest, each holding a hoe. */}
      <path d="M9 12.5h6 M9.4 14.5h5.2" />
      {/* The column of text down the front — every shabti carries the spell. */}
      <path d="M12 16.5v4" />
      <path d="M7 21h10" />
    </Ink>
  );
}

/* ───────────────────────────── one of the eleven ───────────────────────── */

/**
 * Any of the signs the brain scatters, drawn on its own.
 *
 * The same eleven, from the same file, so the vocabulary is one vocabulary. An
 * empty Watches screen showing the wedjat is showing the mark that is already
 * drifting through Home's graph, which is the difference between a house style
 * and a pile of clip art.
 *
 * Carries its gloss as a `title` for the same reason the brain's do — the mark
 * is decorative and the tooltip is the reward for wondering.
 */
export function GlyphMark({ name, size = 20 }: { name: string; size?: number }): ReactElement | null {
  const glyph = GLYPHS.find((g) => g.name === name);
  if (!glyph) return null;
  const said = gloss(name);
  return (
    <svg
      className="glyph-mark"
      width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth={1.5}
      strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false"
    >
      {said && <title>{`${said.name} — ${said.means}.`}</title>}
      <path d={glyph.d} />
    </svg>
  );
}

/* ──────────────────────────────── frieze ──────────────────────────────── */

/**
 * A khekher frieze — the row of bound reed-bundles that runs along the top of a
 * tomb-chapel wall, where the wall meets the ceiling.
 *
 * It is the most quietly Egyptian thing in the whole visual language: not a
 * symbol of anything, just what a decorated wall *ends with*. Which is exactly
 * the job wanted here — it caps a panel, and it is the one ornament that has no
 * meaning to accidentally teach.
 *
 * Rendered as a pattern rather than repeated nodes so a wide panel costs the
 * same as a narrow one.
 */
export function Frieze({ id = 'khekher' }: { id?: string }): ReactElement {
  return (
    /* No `viewBox`, deliberately. With one, the tile scales with the panel and a
       wide card stretches each bundle into a dragonfly — which is exactly what
       the first attempt did. Without one, the pattern's units are screen pixels
       and a bundle is 11px wide wherever it lands. */
    <svg className="frieze" width="100%" height="26"
         fill="none" stroke="currentColor" strokeWidth={1.2}
         strokeLinecap="round" aria-hidden="true" focusable="false">
      <defs>
        <pattern id={id} width="22" height="26" patternUnits="userSpaceOnUse">
          {/* The bundle: a stem, the tie bound round it, and the head splayed
              into three. Twice this dense it was hatching — a repeat is only
              ornament while you can still see what one of them is. */}
          <path d="M11 26v-11" />
          <path d="M6.6 15.2h8.8" />
          <path d="M11 15 4.4 4 M11 15l6.6-11 M11 15V2.6" />
          <path d="M4.4 4a3 3 0 0 1 2.2-2.2 M17.6 4a3 3 0 0 0-2.2-2.2" />
        </pattern>
      </defs>
      <rect width="100%" height="26" fill={`url(#${id})`} stroke="none" />
    </svg>
  );
}

/* ────────────────────────────── nilometer ─────────────────────────────── */

/**
 * The quota window as a flood.
 *
 * A nilometer is a well cut down to the river with the cubits marked on its
 * wall; the reading set the year's taxes because it *was* the year's harvest.
 * A rate-limit window is the same shape of fact — it fills, is drawn down, and
 * refills on a schedule nobody at the well controls — and "the flood is low"
 * lands in a way "43% remaining" does not.
 *
 * **It is given a reading, not a number to convert.** The engine reports a
 * status and a reset time and no percentage at all, and the caller uses
 * `floodForStatus` to turn that into a rung. Handing this component a fraction
 * would let a future caller invent one — see the note there.
 *
 * The drawing is `aria-hidden` and the reading is in the text beside it, which
 * is the only arrangement that works for someone who cannot see the column.
 */
export function Nilometer({ step, size = 46 }: {
  step: FloodStep; size?: number;
}): ReactElement {
  const top = FLOOD.at(-1)!.cubits;
  const bottom = FLOOD[0]!.cubits - 1;
  // The water, as a share of the graduated part of the shaft.
  const filled = (step.cubits - bottom) / (top - bottom);
  const FLOOR = 37;
  const HEAD = 5;
  const surface = FLOOR - filled * (FLOOR - HEAD);

  return (
    /* Drawn as a well with water in it, not a scale with a needle.
       The first attempt put a line down the middle of the shaft and rungs
       across it, which read as a window frame — six of them side by side were
       indistinguishable. A filled body of water against cut steps is legible at
       a glance, which is the entire job. */
    <Ink className="nilometer" width={size * 0.6} height={size} box="0 0 24 40">
      {/* The shaft: two walls and a floor, open at the top. */}
      <path d="M5 2v35h14V2" strokeWidth={1.5} />

      {/* The cubits, cut into the left wall. The one being read runs across. */}
      {FLOOD.map((rung, i) => {
        const y = FLOOR - ((rung.cubits - bottom) / (top - bottom)) * (FLOOR - HEAD);
        const here = rung.cubits === step.cubits;
        return (
          <path
            key={rung.cubits}
            d={here ? `M5 ${y.toFixed(1)}h14` : `M5 ${y.toFixed(1)}h5`}
            strokeWidth={here ? 1.5 : 0.9}
            opacity={here ? 1 : 0.4}
          />
        );
      })}

      {/* The water: a body, and a lit surface on top of it. */}
      <rect
        className="nilometer__body"
        x="5.7" y={surface} width="12.6" height={Math.max(0, FLOOR - surface)}
        stroke="none"
      />
      <path
        className="nilometer__water"
        d={`M5.7 ${surface.toFixed(1)}h12.6`}
        strokeWidth={2}
      />
    </Ink>
  );
}

/* ────────────────────────────── the numerals ──────────────────────────── */

/**
 * A number written the way a scribe wrote it: a mark per power of ten, repeated,
 * stacked in rows of three.
 *
 * Additive, unpositional, and with no zero — nine coils beside nine heel bones
 * is 990, and there was never a sign for "none here" because you write a
 * quantity by drawing that many things. `numeral(0)` is empty, and this renders
 * nothing rather than inventing a nought.
 *
 * The real number is always beside it in Arabic digits. This is an ornament on
 * a fact, never a replacement for one — a dashboard that made you count strokes
 * would be a joke played on its owner.
 */
export function Numerals({ n, size = 13 }: { n: number; size?: number }): ReactElement | null {
  const parts = numeral(n);
  if (parts.length === 0) return null;

  // Each group is at most nine marks: three across, up to three rows.
  const groups = parts.map((part) => {
    const rows = Math.ceil(part.count / 3);
    return { part, rows, width: Math.min(3, part.count) };
  });
  const cols = groups.reduce((sum, g) => sum + g.width, 0);
  const rows = Math.max(...groups.map((g) => g.rows));

  const CELL = 12;
  const ROW = 17;

  return (
    <Ink className="numerals" width={(cols * CELL * size) / ROW} height={(rows * ROW * size) / ROW}
         box={`0 0 ${cols * CELL} ${rows * ROW}`}>
      {groups.map((group, gi) => {
        const before = groups.slice(0, gi).reduce((sum, g) => sum + g.width, 0);
        return Array.from({ length: group.part.count }, (_, i) => {
          const row = Math.floor(i / 3);
          const col = i % 3;
          // Top-aligned. Bottom-aligning looked more like a number line and
          // read as a jumble: a single lotus dropped to the floor beside a
          // three-deep stack of coils, and the eye could not find the start.
          // Reading order is left to right, largest first; the rows within a
          // group are just how nine of a thing fit.
          const y = row * ROW;
          return (
            <g key={`${group.part.value}-${i}`}
               transform={`translate(${(before + col) * CELL}, ${y})`}>
              <path d={NUMERAL_MARKS[group.part.value]!.d} strokeWidth={1.2} />
            </g>
          );
        });
      })}
    </Ink>
  );
}

/* ──────────────────────────────── the date ────────────────────────────── */

/**
 * Today in the calendar Egypt actually ran on, for the topbar.
 *
 * Twelve months of thirty days in three seasons, plus five days over. It is a
 * genuinely different way of naming a day, it changes every day, and once a
 * year — in the first week of September — it does something no other calendar
 * does and stops having months at all.
 */
export function CivilDay({ at = new Date() }: { at?: Date }): ReactElement {
  const date = civilDate(at);
  const decan = decanOfYear(date);

  const title = date.epagomenal !== null
    ? `${date.epagomenal}'s day — one of the five days upon the year, which belong `
      + 'to no month. Twelve months of thirty days reach 360; these are the rest.'
    : `${civilLine(date)}, year ${date.year} — ${SEASON_MEANS[date.season!]}. `
      + `Decan ${decan} of 36: the ten-day week, counted by which stars rise.`;

  return (
    <span className="civil-day" title={title}>
      {date.epagomenal !== null ? `${date.epagomenal}'s day` : civilLine(date)}
    </span>
  );
}
