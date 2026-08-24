import { describe, it, expect } from 'vitest';

import { paletteActions, urlIn, stripReminderPhrasing } from '../src/palette-actions.js';

/**
 * What ⌘K offers to do (D-49).
 *
 * It used to filter the same twelve destinations already listed down the left
 * side — a keyboard shortcut for looking at a menu. A workspace needs the other
 * thing: capture without navigating, because the cost of keeping a link or a
 * thought should be one keystroke, not "find the screen, find the field, come
 * back to what you were doing".
 */

const kinds = (q: string): string[] => paletteActions(q).map((a) => a.kind);

describe('finding a link in what was typed', () => {
  it('spots one on its own', () => {
    expect(urlIn('https://example.com/pricing')).toBe('https://example.com/pricing');
  });

  it('spots one in a sentence', () => {
    expect(urlIn('keep this https://example.com/a for later')).toBe('https://example.com/a');
  });

  it('is not fooled by things that merely look like one', () => {
    expect(urlIn('example.com')).toBeNull();
    expect(urlIn('file:///etc/passwd')).toBeNull();
    expect(urlIn('javascript:alert(1)')).toBeNull();
  });
});

describe('a pasted link', () => {
  it('offers to keep it, then to watch it', () => {
    // Keeping is overwhelmingly what a pasted link is for, so it goes first.
    expect(kinds('https://example.com/a')).toEqual(['link', 'watch']);
  });

  it('does not also offer to ask about it', () => {
    // Three options for one paste is a menu. The link actions are what a URL is.
    expect(kinds('https://example.com/a')).not.toContain('ask');
  });
});

describe('a phrase', () => {
  it('offers to ask her', () => {
    expect(kinds('what is on my calendar tomorrow')).toContain('ask');
  });

  it('reads "remind me to X" as a reminder about X', () => {
    const [first] = paletteActions('remind me to call the plumber');
    expect(first!.kind).toBe('remind');
    // Not "remind me to call the plumber" — the phrasing is the instruction,
    // not part of the thing being remembered.
    expect(first!.payload).toBe('call the plumber');
  });

  it('understands the other ways people say it', () => {
    for (const phrasing of [
      'remind me about the boiler',
      'remember to call back',
      "don't let me forget the invoice",
    ]) {
      expect(paletteActions(phrasing)[0]!.kind).toBe('remind');
    }
  });

  it('puts asking first when the phrasing did not say remind', () => {
    /**
     * Offering "remind me" above every sentence typed would put a second,
     * wrong-looking option under every query. It is still offered, below.
     */
    const actions = paletteActions('summarise my week');
    expect(actions[0]!.kind).toBe('ask');
    expect(actions.map((a) => a.kind)).toContain('remind');
  });

  it('offers nothing for an empty query', () => {
    expect(paletteActions('   ')).toEqual([]);
  });
});

describe('stripping the phrasing', () => {
  it('leaves text that never had any alone', () => {
    expect(stripReminderPhrasing('call the plumber')).toBe('call the plumber');
  });

  it('does not strip a word that merely starts the same way', () => {
    // "remembering the milk" is a thing to be reminded of, not a phrasing.
    expect(stripReminderPhrasing('remembering the milk')).toBe('remembering the milk');
  });
});
