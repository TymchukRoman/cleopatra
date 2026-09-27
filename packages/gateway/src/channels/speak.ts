import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CapabilityState } from '@cleo/shared';

const run = promisify(execFile);

/**
 * Cleopatra speaking (roadmap 5.9, D-23).
 *
 * The last unbuilt half of read-aloud. The dashboard has spoken since Phase 5 —
 * that is the browser's own Web Speech — and inbound voice notes are
 * transcribed. What did not exist was her *saying* anything into a chat.
 *
 * Windows SAPI through PowerShell, with no dependency added. `System.Speech` is
 * part of the .NET framework that ships with Windows, which is what makes this
 * possible without pulling a TTS engine into a tree that pins every dependency
 * exactly and audits the lot.
 *
 * **WAV, not OGG.** Telegram's `sendVoice` wants OGG/Opus and converting would
 * mean ffmpeg — a large binary dependency for a nicety. So it arrives as an
 * audio file rather than a voice-note bubble. The distinction is cosmetic and
 * the honesty is not: a "voice note" that needed a 70MB transcoder would have
 * been quietly dropped, and nothing would have been built at all.
 *
 * Deliberately never automatic. `cleopatra-decisions.md` has carried "[open]
 * Cloud TTS — whether the offline voice is good enough is a judgement to make
 * after hearing it", and the point of this is to make hearing it possible. A
 * product that started narrating every reply would be answering a question
 * nobody asked.
 */

/** How much text is worth synthesising. Past this it is a document, not a note. */
const MAX_CHARS = 1_200;

export interface Spoken {
  wav: Buffer;
  /** Cleaned text, so a caller can caption with exactly what was said. */
  said: string;
}

/**
 * Markdown read aloud verbatim is unbearable.
 *
 * The same reasoning as the dashboard's `speech.ts`: "hash hash Morning digest
 * star star" is not a sentence. Bullets become pauses rather than symbols.
 */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Code omitted. ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/[*_~]/g, '')
    .replace(/^\s*[-•]\s*/gm, ', ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHARS);
}

/**
 * Is a voice available on this machine?
 *
 * Cached after the first answer. Loading System.Speech costs about a second and
 * the answer does not change while the process is running.
 */
let known: CapabilityState | null = null;

export async function voiceCapability(): Promise<CapabilityState> {
  if (known) return known;

  try {
    const { stdout } = await run('powershell', [
      '-NoProfile', '-NonInteractive', '-Command',
      "Add-Type -AssemblyName System.Speech; " +
      "(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices().Count",
    ], { timeout: 20_000, windowsHide: true });

    const voices = Number(stdout.trim());
    known = voices > 0
      ? { status: 'ready' }
      : { status: 'degraded', reason: 'Windows has no speech voices installed.' };
  } catch {
    // Not Windows, PowerShell missing, or System.Speech unavailable. A state,
    // never an exception (D-36).
    known = {
      status: 'unconfigured',
      needs: ['windows.speech'],
    };
  }
  return known;
}

/**
 * Renders text to a WAV.
 *
 * The text reaches PowerShell as a **file**, never as a command-line argument
 * or an interpolated string. A reply can contain quotes, newlines, backticks
 * and `$(...)` — every one of which is a PowerShell metacharacter, and this is
 * a path that carries model output straight to a shell.
 */
export async function speak(text: string): Promise<Spoken | null> {
  return render(speakable(text));
}

/**
 * The same synthesis, for text that has already been made speakable (D-101).
 *
 * A briefing is minutes long and has been assembled and budgeted by
 * `briefing.ts`. Putting it through `speakable()` again would apply the
 * 1,200-character cap — which is what makes `speak()` a *note* — and silently
 * return the first twenty seconds of a ten-minute briefing.
 *
 * The timeout scales with the text for the same reason: SAPI synthesises far
 * faster than real time, but a fixed two minutes is a ceiling somebody would
 * eventually walk into with no idea why the file was empty.
 */
export async function render(said: string): Promise<Spoken | null> {
  if (!said) return null;

  const dir = mkdtempSync(join(tmpdir(), 'cleo-say-'));
  const wavPath = join(dir, 'reply.wav');
  const textPath = join(dir, 'reply.txt');

  try {
    await (await import('node:fs/promises')).writeFile(textPath, said, 'utf8');

    await run('powershell', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.Speech; ' +
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ' +
      `$s.SetOutputToWaveFile('${wavPath.replace(/'/g, "''")}'); ` +
      // Read the text off disk. Quoting a reply into this string is how a
      // message becomes a command.
      `$s.Speak([IO.File]::ReadAllText('${textPath.replace(/'/g, "''")}')); ` +
      '$s.Dispose()',
    ], { timeout: Math.max(120_000, said.length * 40), windowsHide: true });

    return { wav: await readFile(wavPath), said };
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
