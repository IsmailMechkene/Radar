// When and how long (rules version 3 gates): the internship period and length a posting states,
// read from its title and description. Pure and linear-time (bounded regexes on folded text).
//
// Months are indexes, year * 12 + month (0 = January), so periods compare as numbers.
// - Seasons with a year: "Summer 2027", "Summer Internship 2027", "2027 Summer", "été 2027".
//   winter = Jan–Apr, spring = Feb–May, summer = May–Aug, fall/autumn = Sep–Dec (co-op terms).
// - A month range with a year: "June – August 2027", "juin à septembre 2027".
// - A start month with a year after a start cue: "starting June 2027", "à partir de juin 2027",
//   or anywhere in the title ("Stage Data Scientist - Janvier 2027").
//   The period then runs for your shortest length from that month.
// - A year in the title only ("Software Engineering Intern 2026") when nothing else is stated.
// - Lengths: "6 months", "6-month", "12 weeks", "3 to 6 months", "stage de 6 mois". Phrases about
//   experience, probation, "within/every/past N months" are ignored.

import { fold } from '../text';

const MONTHS: Record<string, number> = {
  january: 0,
  jan: 0,
  janvier: 0,
  januar: 0,
  february: 1,
  feb: 1,
  fevrier: 1,
  februar: 1,
  march: 2,
  mars: 2,
  marz: 2,
  april: 3,
  apr: 3,
  avril: 3,
  may: 4,
  mai: 4,
  june: 5,
  jun: 5,
  juin: 5,
  juni: 5,
  july: 6,
  jul: 6,
  juillet: 6,
  juli: 6,
  august: 7,
  aug: 7,
  aout: 7,
  september: 8,
  sep: 8,
  sept: 8,
  septembre: 8,
  october: 9,
  oct: 9,
  octobre: 9,
  oktober: 9,
  november: 10,
  nov: 10,
  novembre: 10,
  december: 11,
  dec: 11,
  decembre: 11,
  dezember: 11,
};
const MONTH = `(${Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join('|')})\\.?`;

const SEASONS: Record<string, [number, number]> = {
  winter: [0, 3],
  hiver: [0, 3],
  spring: [1, 4],
  printemps: [1, 4],
  fruhling: [1, 4],
  fruhjahr: [1, 4],
  summer: [4, 7],
  ete: [4, 7],
  sommer: [4, 7],
  fall: [8, 11],
  autumn: [8, 11],
  automne: [8, 11],
  herbst: [8, 11],
};
const SEASON = `(${Object.keys(SEASONS).join('|')})`;
const YEAR = '(20\\d\\d)';
const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';

// Only these words may sit between a season and its year ("Summer Internship Program 2027"), so
// "a été créée en 2019" is never read as summer 2019.
const GAP =
  '(?:internships?|interns?|co-?op|program|programme|term|session|cohort|stages?|placements?|semester|research|engineering|software|student)';
const SEASON_YEAR = new RegExp(
  `${B}${SEASON}${E}(?:[ \\-–,]+(?:${GAP}[ \\-–,]+){0,3}|[ ]*(?:of|d'|de l')[ ]*)${YEAR}${E}`,
  'gu',
);
const YEAR_SEASON = new RegExp(`${B}${YEAR}[ \\-–/]+${SEASON}${E}`, 'gu');
/** The day in "June 14 through August 6, 2027". */
const DAY = '(?:[ ]\\d{1,2}(?:st|nd|rd|th)?(?!\\d))?';
const MONTH_RANGE = new RegExp(
  `${B}${MONTH}${DAY}[ ]*(?:,?[ ]*${YEAR}[ ]*)?(?:-|–|—|to|until|through|au|a|jusqu'(?:a|en)|bis)[ ]*${MONTH}${DAY}[ ]*,?[ ]*${YEAR}${E}`,
  'gu',
);
const MONTH_YEAR = new RegExp(
  `${B}${MONTH}[ ]+(?:\\d{1,2}(?:st|nd|rd|th)?,?[ ]+)?${YEAR}${E}`,
  'gu',
);
const START_CUE =
  /(?<![\p{L}])(?:start\w*|from|begin\w*|commenc\w*|available|onboarding|debut\w*|a partir d\w*|ab|beginn\w*)\W{0,3}(?:\w+\W{1,3}){0,3}$/u;
const TITLE_YEAR = new RegExp(`${B}${YEAR}${E}`, 'gu');

export interface Period {
  /** Month indexes, inclusive. */
  from: number;
  to: number;
  /** Where it was read in `${title}
${description}` (fold keeps or maps positions, see engine). */
  index: number;
  length: number;
  /** Only a year in the title: it can rule a posting out, never confirm it. */
  yearOnly?: boolean;
}

export const monthIndex = (ym: string): number => {
  const [y, m] = ym.split('-').map(Number);
  return y! * 12 + (m! - 1);
};
const MONTH_NAMES = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export const monthLabel = (i: number) =>
  `${MONTH_NAMES[((i % 12) + 12) % 12]} ${Math.floor(i / 12)}`;

/** Every period the text states (see the top of the file). `startLength` sets a start month's run. */
export function readPeriods(title: string, description: string, startLength: number): Period[] {
  const out: Period[] = [];
  const text = fold(`${title}\n${description}`);
  const run = Math.max(1, Math.round(startLength));
  for (const m of text.matchAll(SEASON_YEAR)) {
    const [a, b] = SEASONS[m[1]!]!;
    const y = Number(m[2]) * 12;
    out.push({ from: y + a, to: y + b, index: m.index, length: m[0].length });
  }
  for (const m of text.matchAll(YEAR_SEASON)) {
    const [a, b] = SEASONS[m[2]!]!;
    const y = Number(m[1]) * 12;
    out.push({ from: y + a, to: y + b, index: m.index, length: m[0].length });
  }
  const ranged: [number, number][] = [];
  for (const m of text.matchAll(MONTH_RANGE)) {
    const endYear = Number(m[4]);
    const a = MONTHS[m[1]!]!;
    const b = MONTHS[m[3]!]!;
    const startYear = m[2] ? Number(m[2]) : a <= b ? endYear : endYear - 1;
    out.push({
      from: startYear * 12 + a,
      to: endYear * 12 + b,
      index: m.index,
      length: m[0].length,
    });
    ranged.push([m.index, m.index + m[0].length]);
  }
  const titleEnd = fold(title).length;
  for (const m of text.matchAll(MONTH_YEAR)) {
    if (ranged.some(([s, e]) => m.index >= s && m.index < e)) continue;
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    // A month and year in a title is when it starts; in the description it needs a start cue.
    if (m.index >= titleEnd && !START_CUE.test(before)) continue;
    const from = Number(m[2]) * 12 + MONTHS[m[1]!]!;
    out.push({ from, to: from + run - 1, index: m.index, length: m[0].length });
  }
  if (!out.length) {
    const t = fold(title);
    for (const m of t.matchAll(TITLE_YEAR)) {
      const y = Number(m[1]) * 12;
      out.push({ from: y, to: y + 11, index: m.index, length: m[0].length, yearOnly: true });
    }
  }
  return out;
}

/** True when the period gives at least `minMonths` inside your window (all of it if shorter). */
export function periodFits(p: Period, from: number, to: number, minMonths: number): boolean {
  const overlap = Math.min(p.to, to) - Math.max(p.from, from) + 1;
  return overlap >= Math.min(Math.max(1, minMonths), p.to - p.from + 1);
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
  douze: 12,
  zwei: 2,
  drei: 3,
  vier: 4,
  funf: 5,
  sechs: 6,
};
const NUM = `(\\d{1,2}(?:[.,]5)?|${Object.keys(NUMBER_WORDS).join('|')})`;
const LENGTH = new RegExp(
  `${B}${NUM}(?:[ ]*(?:-|–|to|a|or|ou|bis)[ ]*${NUM})?[ ]*-?[ ]*(months?|mois|monate?n?|weeks?|semaines?|wochen)${E}`,
  'gu',
);
const LENGTH_SKIP_BEFORE =
  /(?:\+|within|every|after|per|last|past|first|previous|over the|next|pendant les|dans les|depuis)\W{0,3}$/u;
const LENGTH_SKIP_AFTER =
  /^\+|^\W{0,3}(?:\w+\W{1,3}){0,3}?(?:experience|probation|notice|leave|vacation|conges|paid time)/u;

/** "at least 6 months" is a length only in a sentence about the internship itself. */
const LEAST_BEFORE = /least\W{0,3}$/u;
const ABOUT_LENGTH =
  /duration|duree|dauer|length|internship|stage|period|commit|availab|disponib|placement/;

export interface LengthMention {
  /** Months. */
  min: number;
  max: number;
  index: number;
  length: number;
}

const toNumber = (s: string) => NUMBER_WORDS[s] ?? Number(s.replace(',', '.'));

/** Internship lengths the text states, in months (weeks / 4.33, one decimal). */
export function readLengths(title: string, description: string): LengthMention[] {
  const text = fold(`${title}\n${description}`);
  const out: LengthMention[] = [];
  for (const m of text.matchAll(LENGTH)) {
    const before = text.slice(Math.max(0, m.index - 20), m.index);
    if (LEAST_BEFORE.test(before)) {
      const lead = text.slice(Math.max(0, m.index - 80), m.index);
      if (!ABOUT_LENGTH.test(lead.split(/[.\n]/).pop()!)) continue;
    }
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (LENGTH_SKIP_BEFORE.test(before) || LENGTH_SKIP_AFTER.test(after)) continue;
    const weeks = /^(?:weeks?|semaines?|wochen)$/.test(m[3]!);
    const a = toNumber(m[1]!);
    const b = m[2] ? toNumber(m[2]) : a;
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0) continue;
    const months = (n: number) => (weeks ? Math.round((n / 4.33) * 10) / 10 : n);
    out.push({
      min: months(Math.min(a, b)),
      max: months(Math.max(a, b)),
      index: m.index,
      length: m[0].length,
    });
  }
  return out;
}
