import { describe, it, expect } from 'vitest';
import { stripForSpeech } from '../../ui/src/speech.js';

describe('stripForSpeech (D-23)', () => {
  it('drops heading syntax', () => {
    expect(stripForSpeech('## Morning digest')).toBe('Morning digest');
  });

  it('drops emphasis markers rather than reading them', () => {
    expect(stripForSpeech('**important** and *this*')).toBe('important and this');
  });

  it('replaces a code block with a short spoken note', () => {
    expect(stripForSpeech('before\n```js\nconst x = 1;\n```\nafter')).toMatch(/code omitted/);
  });

  it('reads link text, not the URL', () => {
    expect(stripForSpeech('see [the report](https://example.com/very/long/path)'))
      .toBe('see the report');
  });

  it('drops list bullets but keeps the line breaks', () => {
    // Newlines become natural pauses when spoken; collapsing them would run the
    // items together into one breathless sentence.
    expect(stripForSpeech('- one\n- two')).toBe('one\ntwo');
  });

  it('leaves plain prose alone', () => {
    expect(stripForSpeech('Nothing needs your attention today.'))
      .toBe('Nothing needs your attention today.');
  });
});
