/**
 * Spoken output (D-23).
 *
 * Cleopatra speaks; she does not listen. There is no microphone anywhere in this
 * file or anywhere else in the UI, and that is the design rather than an omission:
 * with no spoken input there is nothing for the tier-3 voice rule to govern, and
 * no surface for anyone in earshot, a recording, or a television to exploit.
 *
 * Uses the browser's own speech synthesis, so it costs nothing and sends nothing
 * anywhere. Absent support degrades to "unavailable", never to an error.
 */

export interface SpeechState {
  supported: boolean;
  speaking: boolean;
}

export function speechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/**
 * Reads text aloud. Cancels anything already speaking, so pressing play on a
 * second item replaces the first rather than talking over it.
 */
export function speak(text: string, onEnd?: () => void): boolean {
  if (!speechSupported()) return false;

  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(stripForSpeech(text));
  utterance.rate = 1.05;
  utterance.onend = () => onEnd?.();
  utterance.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utterance);
  return true;
}

export function stopSpeaking(): void {
  if (speechSupported()) window.speechSynthesis.cancel();
}

/**
 * Markdown read aloud verbatim is unbearable — "hash hash Morning digest star
 * star". This strips the syntax and keeps the words.
 */
export function stripForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^[-*]\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
