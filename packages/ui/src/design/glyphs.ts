/**
 * Egyptian glyphs, drawn as paths (D-45).
 *
 * Scattered through the brain's graph as a handful of nodes that are marks
 * rather than dots. They are the immersion: a constellation of circles is any
 * AI product's hero, and the same constellation with an ankh and a wedjat in it
 * is unmistakably this one.
 *
 * Drawn rather than typed. The Unicode hieroglyph block exists, but a font that
 * may not be installed is a hero that renders as tofu on someone else's machine,
 * and these have to scale to a few pixels and stay legible.
 *
 * Each is authored in a 24×24 box, centred on (12, 12), so the renderer can
 * place one by translating to a node's position and scaling — no per-glyph
 * offsets to keep straight.
 */

export interface Glyph {
  name: string;
  /** Stroked, not filled: at this size a filled mark becomes a blob. */
  d: string;
}

export const GLYPHS: Glyph[] = [
  {
    // Ankh — life. The most recognisable mark in the set, so it gets used most.
    name: 'ankh',
    d: 'M12 13v9 M7.5 15.5h9 M12 3.2a3.4 3.4 0 0 1 0 6.8 3.4 3.4 0 0 1 0-6.8z',
  },
  {
    // Wedjat, the eye of Horus — watching, which is half of what she does.
    name: 'wedjat',
    d: 'M3.5 12c3-4 6-5.6 9-5.6s6 1.6 8 4.4c-2.4 3.6-5 5.2-8 5.2s-6-1.6-9-4z'
      + ' M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z'
      + ' M11 17.2l-1.6 3.6 M14.5 17l2.2 2.6',
  },
  {
    // Djed — stability. Four bars on a column; reads as structure at any size.
    name: 'djed',
    d: 'M12 4v16 M8 6.5h8 M8 9h8 M8 11.5h8 M9 20h6',
  },
  {
    // Was sceptre — dominion. A forked staff with an angled head.
    name: 'was',
    d: 'M12 7.5V20 M9 20h6 M12 7.5l-3-3.5 M12 7.5l3-2',
  },
  {
    // The sun disc over the horizon — the motif the empty states already use.
    name: 'sun',
    d: 'M12 12.5a4 4 0 1 0 0-.01z M4 18h16 M12 3v3 M5.8 6.4l2 2 M18.2 6.4l-2 2',
  },
  {
    // Scarab — becoming. A body, a head and two legs; deliberately simple.
    name: 'scarab',
    d: 'M12 7.5c2.6 0 4.2 2.4 4.2 5.4S14.4 18 12 18s-4.2-2.1-4.2-5.1S9.4 7.5 12 7.5z'
      + ' M12 7.5V18 M7.8 10.5L4.5 8.5 M16.2 10.5l3.3-2 M7.8 15l-3.3 2 M16.2 15l3.3 2',
  },
  {
    // Feather of Ma'at — truth. A single plume, which reads well small.
    name: 'maat',
    d: 'M12 20V6.5 M12 6.5c-2.6 1.2-4 3.4-4 6.5 M12 6.5c2.6 1.2 4 3.4 4 6.5'
      + ' M12 4.2c-1 .8-1.6 1.6-1.8 2.3 M12 4.2c1 .8 1.6 1.6 1.8 2.3',
  },
];
