import { describe, it, expect } from 'vitest';
import { speakable } from '../src/channels/speak.js';

/**
 * Cleopatra speaking (roadmap 5.9, D-23).
 *
 * The synthesis itself needs Windows and about a second, so it is exercised by
 * `cleo say` rather than here. What is worth pinning is the text handling —
 * because markdown read aloud verbatim is unbearable, and because this is the
 * one path that carries model output towards a shell.
 */

describe('what actually gets said', () => {
  it('does not read markdown punctuation out loud', () => {
    // "hash hash Morning digest star star" is not a sentence.
    const said = speakable('## Morning digest\n\n**Three** things _today_.');
    expect(said).toBe('Morning digest Three things today.');
  });

  it('turns bullets into pauses rather than symbols', () => {
    expect(speakable('- one\n- two')).toBe(', one , two');
  });

  it('says that code was omitted rather than reading it', () => {
    const said = speakable('Try this:\n```js\nconst x = 1;\n```\nThen restart.');
    expect(said).toContain('Code omitted');
    expect(said).not.toContain('const x');
  });

  it('reads a link’s words, not its URL', () => {
    expect(speakable('See [the docs](https://example.com/a/b/c).')).toBe('See the docs.');
  });

  it('stops well short of reading out a document', () => {
    expect(speakable('word '.repeat(5000)).length).toBeLessThanOrEqual(1_200);
  });

  it('is empty for something with nothing sayable in it', () => {
    // An empty string must not reach the synthesiser, which would otherwise
    // produce a zero-length file and a confusing send.
    expect(speakable('```\ncode\n```'.replace('code', ''))).toBe('Code omitted.');
    expect(speakable('   \n\n  ')).toBe('');
  });
});
