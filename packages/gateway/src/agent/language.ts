/**
 * Answering in the language you asked in (D-145, ledger #308).
 *
 * The `translate` tool translates on request. Nothing ever noticed that a
 * message *arrived* in Ukrainian, so the answer came back in English — which for
 * anybody who does not think in English is the difference between an assistant
 * and a form.
 *
 * ## It only claims a language it can actually tell
 *
 * A wrong guess makes her answer a Ukrainian speaker in Polish, which is worse
 * than the English she was answering in before. So this is deliberately narrow:
 * script first, which is near-certain, then a small set of Latin languages
 * identified by words too common to be borrowed. Everything else returns null
 * and the run behaves exactly as it did.
 */

/** The letters that separate Ukrainian from Russian. Not vocabulary — alphabet. */
const UKRAINIAN_ONLY = /[їєґі]/i;
const RUSSIAN_ONLY = /[ыэъё]/i;

/**
 * Words common enough that a sentence containing two of them is in that
 * language. Chosen to avoid anything a borrowing would bring in.
 */
const LATIN: { code: string; name: string; words: string[] }[] = [
  { code: 'pl', name: 'Polish', words: ['gdzie', 'jest', 'moja', 'nie', 'czy', 'jak', 'dla', 'tak'] },
  { code: 'fr', name: 'French', words: ['où', 'est', 'mon', 'pas', 'les', 'une', 'aujourd', 'pour'] },
  { code: 'de', name: 'German', words: ['wo', 'ist', 'mein', 'und', 'nicht', 'das', 'was', 'kostet'] },
  { code: 'es', name: 'Spanish', words: ['dónde', 'está', 'mi', 'que', 'los', 'una', 'para', 'cómo'] },
  { code: 'it', name: 'Italian', words: ['dove', 'è', 'mio', 'che', 'non', 'per', 'come', 'una'] },
];

const NAMES: Record<string, string> = {
  uk: 'Ukrainian', ru: 'Russian',
  ...Object.fromEntries(LATIN.map((l) => [l.code, l.name])),
};

/** Enough words to be a sentence rather than an interjection. */
const ENOUGH_WORDS = 3;
/** Enough hits to be that language rather than a coincidence. */
const ENOUGH_HITS = 2;

/**
 * The language a message is in, or null when it cannot be told.
 *
 * Null for English too: it is the default, so saying so adds a line to every
 * prompt and changes nothing.
 */
export function languageOf(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Script is near-certain and needs no word count behind it.
  if (/[Ѐ-ӿ]/.test(trimmed)) {
    if (UKRAINIAN_ONLY.test(trimmed)) return 'uk';
    if (RUSSIAN_ONLY.test(trimmed)) return 'ru';
    // Cyrillic with nothing distinguishing in it. Refusing is right: guessing
    // between two close languages is the mistake this file exists to avoid.
    return null;
  }

  const words = trimmed.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  if (words.length < ENOUGH_WORDS) return null;

  const seen = new Set(words);
  const scores = LATIN
    .map((lang) => ({ code: lang.code, hits: lang.words.filter((w) => seen.has(w)).length }))
    .filter((s) => s.hits >= ENOUGH_HITS)
    .sort((a, b) => b.hits - a.hits);

  // A tie is not an answer: two languages matching equally is exactly the case
  // where a guess does damage.
  if (scores.length === 0) return null;
  if (scores.length > 1 && scores[0]!.hits === scores[1]!.hits) return null;
  return scores[0]!.code;
}

/**
 * The line to add to a prompt, when there is one worth adding.
 *
 * Null for English and for anything unrecognised, so the overwhelming majority
 * of runs carry exactly the prompt they carried before.
 */
export function replyIn(text: string): string | null {
  const code = languageOf(text);
  if (!code) return null;
  return `The owner wrote to you in ${NAMES[code]}. Reply in ${NAMES[code]}.`;
}
