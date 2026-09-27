import { describe, it, expect } from 'vitest';
import { folderState, folderVerdict } from '../src/jobs/watch-folder.js';

/**
 * A folder on this machine (D-130).
 *
 * Every other watch mode is a URL. The inbox sweep (D-86) is a scheduled scan,
 * not a watch — so "tell me when something lands in this folder" was unavailable
 * on the one machine Cleo actually runs on, which is the machine the scanner
 * puts things on.
 *
 * The claim under test: **names and counts, never contents.** A file dropped
 * into a watched folder by anything other than the owner is untrusted, and a
 * watch that read it would be a channel straight past D-02.
 */

describe('the state of a folder', () => {
  it('is the count and the names, and nothing else', () => {
    const state = folderState(['b.pdf', 'a.pdf']);
    expect(state).toContain('2');
    expect(state).toContain('a.pdf');
  });

  it('does not change when the files are listed in a different order', () => {
    // A filesystem does not promise an order, and a watch that fired on
    // readdir's mood would fire constantly and mean nothing.
    expect(folderState(['a.pdf', 'b.pdf'])).toBe(folderState(['b.pdf', 'a.pdf']));
  });

  it('has a defined state for an empty folder', () => {
    expect(folderState([])).toBe('0:');
  });
});

describe('deciding whether it changed', () => {
  it('fires when a file appears', () => {
    const found = folderVerdict(['a.pdf', 'b.pdf'], folderState(['a.pdf']));
    expect(found.fired).toBe(true);
    expect(found.message).toContain('b.pdf');
  });

  it('names the new files, because which one it was is the whole message', () => {
    const found = folderVerdict(['a.pdf', 'new.pdf', 'other.pdf'], folderState(['a.pdf']));
    expect(found.message).toContain('new.pdf');
    expect(found.message).toContain('other.pdf');
  });

  it('does not fire when a file is removed', () => {
    /**
     * "Something landed" is the question. A file the owner filed or deleted
     * themselves firing an alert is the watch reporting the owner's own actions
     * back at them.
     */
    expect(folderVerdict(['a.pdf'], folderState(['a.pdf', 'b.pdf'])).fired).toBe(false);
  });

  it('does not fire on the first look', () => {
    // Otherwise a folder with two hundred files in it announces all of them the
    // moment the watch is made.
    expect(folderVerdict(['a.pdf', 'b.pdf'], null).fired).toBe(false);
  });

  it('does not fire when nothing changed', () => {
    expect(folderVerdict(['a.pdf'], folderState(['a.pdf'])).fired).toBe(false);
  });

  it('caps how many names it reads out', () => {
    const many = Array.from({ length: 40 }, (_, i) => `f${i}.pdf`);
    const found = folderVerdict(many, folderState([]));
    expect(found.message!.length).toBeLessThan(400);
    expect(found.message).toContain('40');
  });
});
