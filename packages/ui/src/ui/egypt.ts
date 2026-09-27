/**
 * The borrowed things, and what each one is borrowed *for* (D-77).
 *
 * ## The rule
 *
 * Every item in this file has to name something the product already does.
 * That is the whole discipline, and it is the reason this is a module rather
 * than a mood board: a nilometer measures a flood that arrives and recedes on a
 * cycle, which is exactly what a quota window is; a shabti answers when it is
 * counted on, which is exactly what an automation is; the days upon the year
 * belong to no month, which is exactly what an idle Sunday is. Where the
 * mapping fails, the ornament does not ship — a sun that means "daytime" on one
 * screen and "press me" on another teaches people to press suns, and a costume
 * with nothing underneath is worse than no costume.
 *
 * This mirrors D-45's own reasoning for the brain's three secondary hues:
 * faience, nile and terracotta were chosen because they are turquoise, lapis and
 * carnelian, the three stones an Egyptian goldsmith actually worked in. The
 * accuracy is not pedantry; it is what makes the thing feel found rather than
 * invented.
 *
 * ## Facts, not vibes
 *
 * Everything below is checkable, and `test/egypt.test.ts` checks it. A date in
 * the topbar that is quietly wrong every day is not a flourish, it is a bug in
 * fancy dress, and it is the kind that survives review because nobody thinks to
 * verify the decoration.
 */

/* ────────────────────────── the civil calendar ────────────────────────── */

/**
 * Twelve months of thirty days, three seasons of four months, and five days
 * over. The month names are the Greek forms used across Ptolemaic and Roman
 * Egypt — the administration Cleopatra actually ran.
 *
 * **Which version of the calendar, and why it matters.** The pharaonic civil
 * year was 365 days with no leap day at all, so it slid a day against the sun
 * every four years and made a full circuit in about 1,460. That is a beautiful
 * fact and a useless one for a clock: a wandering year has no fixed epoch, so
 * any conversion from a Gregorian date would be a number this file made up.
 *
 * The Alexandrian reform of 25 BC kept the shape — 12×30 + 5, the same names —
 * and pinned it with a leap day. It is still in use as the Coptic calendar,
 * which means the arithmetic here has an epoch that can be looked up (29 August
 * 284, Julian reckoning) and anchors that can be checked against a date anyone
 * can find. Honest and computable beat evocative and invented.
 */
export const CIVIL_MONTHS = [
  'Thoth', 'Phaophi', 'Athyr', 'Choiak',
  'Tybi', 'Mechir', 'Phamenoth', 'Pharmuthi',
  'Pachons', 'Payni', 'Epiphi', 'Mesore',
] as const;

export type CivilMonth = (typeof CIVIL_MONTHS)[number];

/**
 * Inundation, emergence, harvest — the three things the Nile did, in order,
 * which is the entire reason Egypt had a calendar.
 */
export const SEASONS = ['Akhet', 'Peret', 'Shemu'] as const;
export type Season = (typeof SEASONS)[number];

/** What each season meant, for the tooltip that explains the date. */
export const SEASON_MEANS: Record<Season, string> = {
  Akhet: 'the inundation — the Nile over its banks, and nothing to do but wait',
  Peret: 'the emergence — the water back, the fields out, everything planted',
  Shemu: 'the harvest — low water, and the year brought in',
};

/**
 * The five days upon the year: the gods born on days that belong to no month,
 * in the order Plutarch gives them.
 *
 * A rare thing to catch — they come round once a year, in early September, and
 * they are worth catching precisely because they are the calendar admitting
 * that 12×30 does not reach the sun.
 */
export const GODS_OF_THE_FIVE = ['Osiris', 'Horus', 'Seth', 'Isis', 'Nephthys'] as const;

export interface CivilDate {
  /** Null on the five (or six) spare days, which are in no month. */
  month: CivilMonth | null;
  /** 1–30 in a month; 1–6 among the spare days. */
  day: number;
  /** Years of the Era of the Martyrs, the epoch the reformed calendar counts from. */
  year: number;
  season: Season | null;
  /** The god whose day this is, on the days upon the year. Null otherwise. */
  epagomenal: string | null;
}

/** Days from the Gregorian epoch (1 January 1 CE = 1), by the standard formula. */
function fixedFromGregorian(y: number, m: number, d: number): number {
  const prior = y - 1;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return 365 * prior
    + Math.floor(prior / 4) - Math.floor(prior / 100) + Math.floor(prior / 400)
    + Math.floor((367 * m - 362) / 12)
    + (m <= 2 ? 0 : leap ? -1 : -2)
    + d;
}

/**
 * 29 August 284, Julian — the accession of Diocletian, and the epoch the Coptic
 * year has counted from ever since. Derived rather than asserted so the
 * derivation is visible: this is `fixedFromJulian(284, 8, 29)`.
 */
const EPOCH = 103_605;

function fixedFromCivil(year: number, month: number, day: number): number {
  return EPOCH - 1 + 365 * (year - 1) + Math.floor(year / 4) + 30 * (month - 1) + day;
}

/**
 * A Gregorian instant as a date in the civil calendar.
 *
 * Read in UTC deliberately: the display is a day, not a moment, and reading it
 * in local time would make the boundary depend on which side of midnight the
 * owner's clock is — a difference nobody can see and everybody would have to
 * hold in their head when a test disagreed.
 */
export function civilDate(at: Date | number): CivilDate {
  const d = typeof at === 'number' ? new Date(at) : at;
  const rd = fixedFromGregorian(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());

  const year = Math.floor((4 * (rd - EPOCH) + 1463) / 1461);
  const month = Math.floor((rd - fixedFromCivil(year, 1, 1)) / 30) + 1;
  const day = rd - fixedFromCivil(year, month, 1) + 1;

  // Month 13 is the calendar's own remainder — the days over.
  if (month > 12) {
    return {
      month: null,
      day,
      year,
      season: null,
      epagomenal: GODS_OF_THE_FIVE[day - 1] ?? 'the leap day',
    };
  }

  return {
    month: CIVIL_MONTHS[month - 1]!,
    day,
    year,
    season: SEASONS[Math.floor((month - 1) / 4)]!,
    epagomenal: null,
  };
}

/**
 * Which of the thirty-six decans this is — the ten-day weeks the year was
 * actually lived in, each marked by the rising of one star group.
 *
 * The decans are why an Egyptian night had twelve hours: the priests counted
 * the ones that rose between dusk and dawn. It is the oldest surviving reason
 * for the number on a clock face, and it costs one line to say so.
 */
export function decanOfYear(at: CivilDate): number | null {
  if (at.month === null) return null;
  const month = CIVIL_MONTHS.indexOf(at.month);
  return month * 3 + Math.ceil(at.day / 10);
}

/** The date as one short line: `II Peret 14`, the way an inscription gives it. */
export function civilLine(at: CivilDate): string {
  if (at.month === null) return `${at.epagomenal ?? 'a day over'}'s day`;
  const inSeason = (CIVIL_MONTHS.indexOf(at.month) % 4) + 1;
  return `${'I'.repeat(inSeason)} ${at.season} ${at.day}`;
}

/**
 * The sun's three names, by the hour.
 *
 * Egypt did not have one sun god so much as one sun with three jobs. **Khepri**
 * is the morning: the scarab shouldering it up over the edge of the world, and
 * the same word as "to come into being". **Ra** is the sun at height. **Atum**
 * is the evening, the sun completing itself and going under, and the god whose
 * name means finished.
 *
 * It is here because the topbar already divides the day into exactly these
 * three and already has a word for each — so this is one `title` on text that
 * was going to be drawn anyway, and it changes twice a day. It also explains
 * the scarab in the brain, which is otherwise the least guessable of the twelve.
 */
export interface SunForm { name: string; means: string }

export function sunForm(hour: number): SunForm {
  if (hour < 5 || hour >= 18) {
    return {
      name: 'Atum',
      means: 'the sun completing itself and going under — his name means finished',
    };
  }
  if (hour < 12) {
    return {
      name: 'Khepri',
      means: 'the scarab shouldering the sun up over the edge of the world — '
        + 'the same word as coming into being',
    };
  }
  return { name: 'Ra', means: 'the sun at height, crossing in his day-barque' };
}

/* ──────────────────────────── the nilometer ──────────────────────────── */

/**
 * The flood, in cubits, with the names the readings were given.
 *
 * A nilometer is a graduated well cut down to the river: the priests read the
 * inundation off it and the reading set the year's taxes, because it *was* the
 * year's harvest. Sixteen cubits was the happy one. Below fourteen the granaries
 * did not fill.
 *
 * It is here because a quota window is the same shape of fact — something that
 * fills, is drawn down, and refills on a cycle you do not control — and because
 * "you have 43% of your five-hour window" is a number nobody has a feeling
 * about, while "the flood is low" is a sentence anybody does.
 *
 * The ladder stops at seventeen. The real one goes on to eighteen and nineteen,
 * which meant danger and destruction — the flood *too high* — and there is no
 * such thing as too much quota, so those two steps would be a mapping that
 * lies. Where the metaphor stops fitting, it stops.
 */
export const FLOOD = [
  { cubits: 12, name: 'famine', means: 'nothing left in this window' },
  { cubits: 13, name: 'hunger', means: 'nearly spent' },
  { cubits: 14, name: 'sufficiency', means: 'enough to finish something' },
  { cubits: 15, name: 'satisfaction', means: 'a comfortable margin' },
  { cubits: 16, name: 'happiness', means: 'the reading they hoped for' },
  { cubits: 17, name: 'abundance', means: 'barely touched' },
] as const;

export type FloodStep = (typeof FLOOD)[number];

/** Where a fraction of a window remaining sits on the ladder. */
export function floodLevel(remaining: number): FloodStep {
  const clamped = Math.min(1, Math.max(0, remaining));
  const step = Math.round(clamped * (FLOOD.length - 1));
  return FLOOD[step]!;
}

/**
 * The reading for a rate-limit window's status — which is the only thing the
 * engine actually knows.
 *
 * **This is the honest route, and the fraction above is not, here.** The
 * quota governor is emphatic that the stream's `rate_limit_event` carries a
 * status and a reset time and *no number*: "deliberately not a percentage".
 * Feeding a made-up fraction into a gauge would be exactly the failure the dot
 * in the top bar was introduced to avoid — a picture asserting a precision the
 * data does not have.
 *
 * So the water sits at one of three heights, because there are three states.
 * The shaft still has all six cubits cut into it, the way a real one does; the
 * marks a reading does not reach are part of the instrument, not a claim.
 */
export function floodForStatus(status: string, overage = false): FloodStep {
  if (status === 'rejected') return FLOOD[0]!;
  // `allowed_warning` is the third value the governor warns about: code that
  // tests for `allowed` treats it as a refusal, code that tests for `rejected`
  // misses it. It is the reading between the two, which is the whole point of
  // a graduated column rather than a light.
  if (status !== 'allowed') return FLOOD[1]!;
  return overage ? FLOOD[3]! : FLOOD[4]!;
}

/* ───────────────────────────── the numerals ───────────────────────────── */

/**
 * Egyptian numerals: a mark per power of ten, repeated up to nine times.
 *
 * Additive and unpositional — nine coils of rope beside nine heel bones is 990,
 * and there is no zero anywhere in it, because a system that writes a quantity
 * by drawing that many things has no use for a symbol meaning "none here". That
 * absence is preserved below rather than papered over: `numeral(0)` is empty,
 * which is the honest answer.
 *
 * Drawn rather than typed, for the reason `glyphs.ts` gives: a Unicode
 * hieroglyph is tofu on a machine without the font.
 */
export interface NumeralMark {
  name: string;
  /** Authored in a 12×16 box so a row of them sits on one baseline. */
  d: string;
}

export const NUMERAL_MARKS: Record<number, NumeralMark> = {
  1: { name: 'a stroke', d: 'M6 2v12' },
  10: { name: 'a heel bone', d: 'M2 13c0-6 8-6 8 0' },
  100: { name: 'a coil of rope', d: 'M2 13c0-7 8-7 8-2s-6 4-6 0 4-4 4 0' },
  1_000: { name: 'a lotus in flower', d: 'M6 14V7 M6 7C3 7 1.5 5 1.5 2.5 4 3 5.5 4.5 6 7 M6 7c3 0 4.5-2 4.5-4.5C8 3 6.5 4.5 6 7' },
  10_000: { name: 'a finger', d: 'M4 14V5a2 2 0 0 1 4 0v9 M4 5c0-2 4-2 4 0' },
  100_000: { name: 'a tadpole', d: 'M4 6a2.2 2.2 0 1 0 0 .01z M6 7c2 2 3 4 5 5' },
  1_000_000: { name: 'Heh, with his arms up', d: 'M6 14V7 M6 7 2 3 M6 7l4-4 M4 14h4' },
};

export interface NumeralPart { value: number; count: number }

/** A number as the marks that spell it, largest first. */
export function numeral(n: number): NumeralPart[] {
  if (!Number.isFinite(n) || n < 1) return [];
  let left = Math.floor(n);
  const parts: NumeralPart[] = [];
  for (const value of [1_000_000, 100_000, 10_000, 1_000, 100, 10, 1]) {
    const count = Math.floor(left / value);
    if (count > 0) { parts.push({ value, count }); left -= count * value; }
  }
  return parts;
}

/* ────────────────────────────── the glosses ───────────────────────────── */

/**
 * What each glyph is, and — the part that earns its place — what it is doing in
 * *this* product.
 *
 * Home's brain has scattered eleven of these through its graph since D-45, and
 * until now nothing anywhere said which was which. They were eleven decorations.
 * A name and a reason turns each one into something you can find.
 */
export interface Gloss {
  /** The sign's own name. */
  name: string;
  /** What it meant to the people who drew it. */
  means: string;
  /** What it has to do with what this product does. The rule, made explicit. */
  here: string;
}

const GLOSSES: Record<string, Gloss> = {
  ankh: {
    name: 'Ankh',
    means: 'life — the breath of it, held out to the nose of a king',
    here: 'the mark on the running state: something here is alive',
  },
  wedjat: {
    name: 'Wedjat',
    means: 'the eye of Horus, torn out and made whole again — protection',
    here: 'watching, which is one of the three things Cleo is for',
  },
  djed: {
    name: 'Djed',
    means: 'the backbone of Osiris — stability, and being raised upright each year',
    here: 'the service that comes back up after the machine reboots',
  },
  was: {
    name: 'Was',
    means: 'dominion — the sceptre a god is drawn holding',
    here: 'capability: what Cleo is permitted to actually do',
  },
  sun: {
    name: 'The sun over the horizon',
    means: 'Ra, going under in the west and coming up again in the east',
    here: 'the morning digest, and every empty screen waiting for a first thing',
  },
  scarab: {
    name: 'Kheper',
    means: 'the beetle rolling the sun up out of the ground — becoming, coming into being',
    here: 'work in progress, which is the only kind that is interesting to look at',
  },
  nefer: {
    name: 'Nefer',
    means: 'beautiful, complete, finished well — drawn from a heart and a windpipe',
    here: 'a job that ended the way it was supposed to',
  },
  ka: {
    name: 'Ka',
    means: 'the double — the part of a person that could act on their behalf',
    here: 'an agent doing something while you are not at the desk',
  },
  shen: {
    name: 'Shen',
    means: 'a loop of rope with no end: everything it encircles is protected',
    here: 'the cartouche, which is a shen pulled long — nothing acts unapproved',
  },
  lotus: {
    name: 'Seshen',
    means: 'the blue lotus, which shuts at dusk and opens on the water at dawn',
    here: 'the daily rhythm: the digest, the reminders, the day starting again',
  },
  shabti: {
    name: 'Shabti',
    means: 'the figure buried to answer for you — "Here am I," it says, when it is counted on',
    here: 'an automation: written once, put away, and it answers on the days you are not there',
  },
  maat: {
    name: "The feather of Ma'at",
    means: 'truth and right order — a heart was weighed against it, and had to balance',
    here: 'the audit log: the record you check when you need to know what really happened',
  },
};

export function gloss(name: string): Gloss | null {
  return GLOSSES[name] ?? null;
}

/* ─────────────────────────────── her name ─────────────────────────────── */

/**
 * Cleopatra, spelled the way the Bankes obelisk spells her.
 *
 * This sequence is not ornament — it is the sequence that broke the code. Greek
 * royal names had no Egyptian equivalent and so had to be written out in sound
 * signs, and it was reading these eleven against the Greek on the same monument
 * that let Champollion establish, in 1822, that hieroglyphs were phonetic at
 * all. The product is named after the woman; the mark is the specific artefact
 * that made her name readable again after fourteen centuries.
 *
 * `sound` is what the sign contributes, in the transliteration Egyptologists
 * use. `ꜣ` is not an apostrophe — it is aleph, and it is the vulture.
 */
export interface NameSign {
  /** Gardiner's catalogue number, so any of these can be looked up. */
  gardiner: string;
  sound: string;
  what: string;
}

export const HER_NAME: NameSign[] = [
  { gardiner: 'N29', sound: 'q', what: 'a slope of sand' },
  { gardiner: 'E23', sound: 'l', what: 'a lion, lying down' },
  { gardiner: 'M17', sound: 'i', what: 'a flowering reed' },
  { gardiner: 'V4', sound: 'w', what: 'a lasso' },
  { gardiner: 'Q3', sound: 'p', what: 'a reed mat' },
  { gardiner: 'G1', sound: 'ꜣ', what: 'an Egyptian vulture' },
  { gardiner: 'D46', sound: 'd', what: 'a hand' },
  { gardiner: 'D21', sound: 'r', what: 'a mouth' },
  { gardiner: 'G1', sound: 'ꜣ', what: 'an Egyptian vulture' },
  { gardiner: 'X1', sound: 't', what: 'a loaf of bread' },
  { gardiner: 'H8', sound: '—', what: 'an egg: this one is a woman' },
];
