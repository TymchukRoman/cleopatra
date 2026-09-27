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
    // Nefer — beauty, and the heart-and-windpipe it is drawn from.
    name: 'nefer',
    d: 'M12 8.5v11.5 M8.5 20h7 M12 8.5a3 3 0 0 1-3-3V4.6a3 3 0 0 1 6 0v.9a3 3 0 0 1-3 3z',
  },
  {
    // Ka — the double, drawn as two upraised arms.
    name: 'ka',
    d: 'M6 20V9.5a2.2 2.2 0 0 1 4.4 0V13 M18 20V9.5a2.2 2.2 0 0 0-4.4 0V13 M10.4 13h3.2',
  },
  {
    // Shen — the cartouche's ancestor: a loop of rope, meaning encircled.
    name: 'shen',
    d: 'M12 4.5a5.5 6.2 0 1 0 0 12.4 5.5 6.2 0 0 0 0-12.4z M7.5 19h9 M9 16.9v2.1 M15 16.9v2.1',
  },
  {
    // Lotus — rebirth each morning, which is roughly what a digest is.
    name: 'lotus',
    d: 'M12 19V11 M12 11c-3 0-4.8-2.2-5-5 2.6.3 4.4 1.9 5 5z'
      + ' M12 11c3 0 4.8-2.2 5-5-2.6.3-4.4 1.9-5 5z M12 11c0-3.2.9-5.2 2-6.6'
      + ' M8 19h8',
  },
  {
    // Feather of Ma'at — truth. A single plume, which reads well small.
    name: 'maat',
    d: 'M12 20V6.5 M12 6.5c-2.6 1.2-4 3.4-4 6.5 M12 6.5c2.6 1.2 4 3.4 4 6.5'
      + ' M12 4.2c-1 .8-1.6 1.6-1.8 2.3 M12 4.2c1 .8 1.6 1.6 1.8 2.3',
  },
  {
    // Shabti — the figure that answers when it is called (D-77). Mummiform,
    // arms crossed, standing on its plinth. The best object Egypt has for what
    // an automation actually is, so it earned a place among the other eleven.
    name: 'shabti',
    d: 'M8.6 8.4c0-3 1.5-5 3.4-5s3.4 2 3.4 5 M12 3.4v5'
      + ' M8.6 8.4c-.6 4-.8 8.4-.4 12.2h7.6c.4-3.8.2-8.2-.4-12.2z'
      + ' M9.2 12.4h5.6 M9.6 14.4h4.8 M12 16.6v4 M7.2 20.6h9.6',
  },
];
