import { describe, it, expect } from 'vitest';
import { Transcriber, normaliseTranscript, TranscriptionUnavailable, MAX_TRANSCRIPT_CHARS } from '../src/channels/transcribe.js';

describe('Transcriber capability (D-35)', () => {
  it('reports unconfigured with no local model, and does not throw', () => {
    expect(new Transcriber({ model: '' }).capability().status).toBe('unconfigured');
  });

  it('reports unconfigured when the model path does not exist', () => {
    expect(new Transcriber({ model: 'C:/nope/ggml.bin' }).available()).toBe(false);
  });

  it('refuses to transcribe rather than falling back to a cloud API', async () => {
    // Sending the owner's voice to a third party to save a model download would
    // put a stranger in the middle of the most personal channel there is.
    await expect(new Transcriber({ model: '' }).transcribe(Buffer.from('x')))
      .rejects.toThrow(TranscriptionUnavailable);
  });
});

describe('normaliseTranscript', () => {
  it('keeps what was actually said', () => {
    expect(normaliseTranscript('  remind me about the invoice on Friday  '))
      .toBe('remind me about the invoice on Friday');
  });

  it('strips bracketed non-speech annotations', () => {
    // [BLANK_AUDIO] is not something the owner said and must not reach a prompt
    // as if it were.
    expect(normaliseTranscript('[BLANK_AUDIO] hello there [MUSIC]')).toBe('hello there');
  });

  it('strips parenthesised noise markers', () => {
    expect(normaliseTranscript('(wind noise) call Mark (laughter)')).toBe('call Mark');
  });

  it('keeps ordinary parentheses that are part of speech', () => {
    expect(normaliseTranscript('call Mark (the one from Tuesday)'))
      .toBe('call Mark (the one from Tuesday)');
  });

  it('collapses whitespace', () => {
    expect(normaliseTranscript('one\n\n  two\t\tthree')).toBe('one two three');
  });

  it('bounds the transcript like any other untrusted text', () => {
    // A transcript carries whatever the audio said, and audio can be forwarded.
    expect(normaliseTranscript('x'.repeat(50_000)).length).toBe(MAX_TRANSCRIPT_CHARS);
  });

  it('returns empty for audio with no speech at all', () => {
    expect(normaliseTranscript('[BLANK_AUDIO]')).toBe('');
  });
});
