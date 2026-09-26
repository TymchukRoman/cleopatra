import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeArtifact } from '../src/library/library.js';

/**
 * A binary file is not prose (screen review, 2026-09-26).
 *
 * The morning briefings are .wav files, and the Library described each one as
 * "502+ lines · 2,349+ words": the audio was counted as if it were text.
 */
describe('describing a binary file', () => {
  it('says nothing about lines or words for audio', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-bin-'));
    const wav = Buffer.alloc(4096);
    wav.write('RIFF', 0); wav.writeUInt32LE(4088, 4); wav.write('WAVEfmt ', 8);
    for (let i = 44; i < wav.length; i++) wav[i] = (i * 37) % 256;
    const path = join(dir, 'briefing.wav');
    writeFileSync(path, wav);
    const said = describeArtifact(path, 'briefing.wav', wav.length);
    expect(said ?? '').not.toMatch(/lines|words/);
  });

  it('still counts the words of a text file with an unknown extension', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-bin-'));
    const path = join(dir, 'main.rs');
    writeFileSync(path, 'fn main() {\n  println!("hi");\n}\n');
    expect(describeArtifact(path, 'main.rs', 34)).toMatch(/lines/);
  });
});
