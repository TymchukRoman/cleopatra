import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CapabilityState } from '@cleo/shared';

/**
 * Voice-note transcription (D-35).
 *
 * A voice note is a message the owner deliberately recorded and sent, authenticated
 * by the channel allowlist. It is not ambient listening, so it does not reopen
 * D-23 — there is still no microphone anywhere in this product, no wake word, and
 * no path by which speech can approve a tier-3 action.
 *
 * Local only, via `whisper.cpp`. Sending the owner's voice to a transcription API
 * would put a third party in the middle of the most personal channel there is, to
 * save a one-off model download. If the binary is absent the capability reports
 * `unconfigured` and the adapter replies "I can't listen to that — type it
 * instead", which is a better outcome than a silent third party.
 *
 * The transcript is **untrusted content**. It carries whatever the audio said, and
 * audio can be forwarded — so it is treated exactly like a fetched page rather than
 * like something the owner typed.
 */

export interface TranscribeOptions {
  /** Path to the whisper.cpp binary. */
  binary?: string;
  /** Path to a GGML model file. */
  model?: string;
  timeoutMs?: number;
}

export const DEFAULT_TRANSCRIBE: Required<Omit<TranscribeOptions, 'binary' | 'model'>> = {
  timeoutMs: 120_000,
};

/** Bounded like any other untrusted text crossing into the system. */
export const MAX_TRANSCRIPT_CHARS = 4000;

export class TranscriptionUnavailable extends Error {
  constructor(reason: string) {
    super(`Transcription unavailable: ${reason}`);
    this.name = 'TranscriptionUnavailable';
  }
}

export class Transcriber {
  private readonly binary: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(options: TranscribeOptions = {}) {
    this.binary = options.binary ?? process.env['CLEO_WHISPER_BIN'] ?? 'whisper-cli';
    this.model = options.model ?? process.env['CLEO_WHISPER_MODEL'] ?? '';
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TRANSCRIBE.timeoutMs;
  }

  available(): boolean {
    return this.model !== '' && existsSync(this.model);
  }

  capability(): CapabilityState {
    if (!this.available()) {
      return {
        status: 'unconfigured',
        needs: ['whisper model'],
        setupHref: '/connections/voice',
      };
    }
    return { status: 'ready' };
  }

  /**
   * Transcribes an audio buffer.
   *
   * The audio is written to a temp file rather than piped, because whisper.cpp
   * wants a seekable input — and the file is removed in a `finally`, so a failed
   * run does not leave the owner's voice on disk.
   */
  async transcribe(audio: Buffer, extension = 'ogg'): Promise<string> {
    if (!this.available()) {
      throw new TranscriptionUnavailable('no local model configured');
    }

    const dir = mkdtempSync(join(tmpdir(), 'cleo-voice-'));
    const input = join(dir, `note.${extension}`);
    writeFileSync(input, audio);

    try {
      const text = await new Promise<string>((resolve, reject) => {
        // execFile with an argument array: the path is interpolated and a shell
        // would re-parse it.
        const child = execFile(
          this.binary,
          ['-m', this.model, '-f', input, '-otxt', '-of', join(dir, 'out'), '--no-timestamps'],
          { timeout: this.timeoutMs, windowsHide: true },
          (err) => {
            if (err) { reject(new TranscriptionUnavailable(err.message)); return; }
            const out = join(dir, 'out.txt');
            resolve(existsSync(out) ? readFileSync(out, 'utf8') : '');
          },
        );
        child.on('error', (err) => reject(new TranscriptionUnavailable(err.message)));
      });

      return normaliseTranscript(text);
    } finally {
      // The owner's voice does not linger on disk after the run, successful or not.
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

/**
 * Cleans up whisper output and bounds it.
 *
 * whisper.cpp emits bracketed annotations for non-speech — `[BLANK_AUDIO]`,
 * `(wind blowing)` — which are not what the owner said and should not reach a
 * prompt as if they were.
 */
export function normaliseTranscript(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:[^)]*(?:music|silence|laughter|noise|blank)[^)]*)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TRANSCRIPT_CHARS);
}
