import { describe, it, expect } from 'vitest';
import { parseLinks, buildGraph, orphans, hubs, broken } from '../src/library/notelinks.js';

/**
 * Notes that refer to each other (ledger #113).
 *
 * Nothing in the Library referred to anything else. A note about a trip and the
 * receipts from it were unconnected files in a flat list, so the only way to
 * find one from the other was to remember both existed.
 *
 * Two syntaxes, because both are already in the files: `[[wiki links]]`, which
 * is what every notes tool writes, and ordinary markdown links to a relative
 * path. Anything absolute or off-site is somebody else's document and is not a
 * note-to-note edge.
 */

describe('reading the links out of a note', () => {
  it('finds a wiki link', () => {
    expect(parseLinks('see [[kraków trip]] for the dates')).toEqual(['kraków trip']);
  });

  it('finds several, and keeps them in order', () => {
    expect(parseLinks('[[one]] then [[two]]')).toEqual(['one', 'two']);
  });

  it('finds a relative markdown link and drops its extension', () => {
    expect(parseLinks('see [the trip](krakow-trip.md)')).toEqual(['krakow-trip']);
  });

  it('ignores anything off-site — that is a source, not a note', () => {
    expect(parseLinks('see [docs](https://example.com/a) and [x](/etc/passwd)')).toEqual([]);
  });

  it('ignores an image embed, which is an asset rather than a reference', () => {
    expect(parseLinks('![a photo](photo.png)')).toEqual([]);
  });

  it('does not read a link out of a fenced code block', () => {
    /**
     * A note explaining the syntax would otherwise link to whatever it used as
     * an example, and the graph fills with edges nobody wrote.
     */
    const text = 'real [[one]]\n\n```\nnot [[two]]\n```\n';
    expect(parseLinks(text)).toEqual(['one']);
  });

  it('does not list the same target twice', () => {
    expect(parseLinks('[[one]] and again [[one]]')).toEqual(['one']);
  });

  it('trims and lowercases, so "Kraków Trip" and "kraków trip" are one note', () => {
    expect(parseLinks('[[  Kraków Trip  ]]')).toEqual(['kraków trip']);
  });

  it('finds nothing in a note that links to nothing', () => {
    expect(parseLinks('just some prose')).toEqual([]);
  });
});

describe('the graph across the Library', () => {
  const files = [
    { path: 'trip.md', text: 'flights in [[receipts]], packing in [[list]]' },
    { path: 'receipts.md', text: 'from the [[trip]]' },
    { path: 'list.md', text: 'nothing links out of here' },
    { path: 'stray.md', text: 'nor here' },
  ];

  it('records what a note points at', () => {
    const graph = buildGraph(files);
    expect(graph.get('trip')?.outgoing).toEqual(['receipts', 'list']);
  });

  it('records what points back at it, which is the half nobody writes by hand', () => {
    const graph = buildGraph(files);
    expect(graph.get('receipts')?.incoming).toEqual(['trip']);
    expect(graph.get('list')?.incoming).toEqual(['trip']);
  });

  it('handles two notes that point at each other without looping', () => {
    const graph = buildGraph(files);
    expect(graph.get('trip')?.incoming).toEqual(['receipts']);
    expect(graph.get('receipts')?.outgoing).toEqual(['trip']);
  });

  it('keeps an edge to a note that does not exist yet', () => {
    /**
     * Writing `[[somewhere]]` before that note exists is how these tools are
     * used — the link is the intention. Dropping it would silently lose it.
     */
    const graph = buildGraph([{ path: 'a.md', text: '[[not written yet]]' }]);
    expect(graph.get('a')?.outgoing).toEqual(['not written yet']);
    expect(graph.get('not written yet')?.incoming).toEqual(['a']);
    expect(graph.get('not written yet')?.exists).toBe(false);
  });

  it('marks which notes are real files and which are only referred to', () => {
    const graph = buildGraph(files);
    expect(graph.get('trip')?.exists).toBe(true);
  });

  it('names the notes nothing points at', () => {
    // Not a defect — most notes are unlinked — but it is the list you want
    // when tidying, and it cannot be got any other way.
    expect(orphans(buildGraph(files))).toEqual(['stray']);
  });

  it('says nothing about an empty Library rather than failing', () => {
    const graph = buildGraph([]);
    expect(graph.size).toBe(0);
    expect(orphans(graph)).toEqual([]);
  });
});

describe('the shape of what is written down', () => {
  const files = (...pairs: [string, string][]): { path: string; text: string }[] =>
    pairs.map(([path, text]) => ({ path, text }));

  it('names the notes most often referred to', () => {
    // The hubs are the answer to "what is this collection about", which is a
    // question a flat file list cannot be asked.
    const graph = buildGraph(files(
      ['a.md', 'see [[kraków]] and [[boiler]]'],
      ['b.md', 'see [[kraków]]'],
      ['c.md', 'see [[kraków]]'],
      ['kraków.md', 'the trip'],
      ['boiler.md', 'the boiler'],
    ));
    const found = hubs(graph);
    expect(found[0]).toMatchObject({ name: 'kraków', incoming: 3 });
    expect(found[1]!.name).toBe('boiler');
  });

  it('leaves out a note nothing points at', () => {
    // A hub list padded with zero-reference notes is a list of every note.
    const graph = buildGraph(files(['a.md', 'nothing'], ['b.md', 'nothing']));
    expect(hubs(graph)).toEqual([]);
  });

  it('finds a link pointing at a note that does not exist', () => {
    /**
     * The one genuinely actionable list here. Writing the link before the note
     * is how these tools are used, so a broken link is usually an intention —
     * and there is no other way to see the ones you never got back to.
     */
    const graph = buildGraph(files(['a.md', 'see [[the boiler service]]']));
    expect(broken(graph)).toEqual([{ name: 'the boiler service', from: ['a'] }]);
  });

  it('says everyone who points at a missing note, not just the first', () => {
    const graph = buildGraph(files(
      ['a.md', '[[ghost]]'], ['b.md', '[[ghost]]'],
    ));
    expect(broken(graph)[0]!.from.sort()).toEqual(['a', 'b']);
  });

  it('does not call a real note broken', () => {
    const graph = buildGraph(files(['a.md', '[[b]]'], ['b.md', 'here']));
    expect(broken(graph)).toEqual([]);
  });

  it('has a defined answer for an empty library', () => {
    const graph = buildGraph([]);
    expect(hubs(graph)).toEqual([]);
    expect(broken(graph)).toEqual([]);
  });
});
