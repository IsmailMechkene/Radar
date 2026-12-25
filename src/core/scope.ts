// The hard filter: which postings Radar looks at. It follows the first questions the app asks
// (internships, jobs or both, and how much experience) and runs before anything is stored or
// scored, so a senior job never reaches a list of internships.
import type { Settings } from './settings/schema';
import { fold } from './text';

export type SearchMode = Settings['searchMode'];
export type Experience = Settings['experience'];
export interface SearchScope {
  mode: SearchMode;
  experience: Experience;
}

export interface ScopeInput {
  title: string;
  /** 'unknown' from an adapter counts as a regular job. */
  opportunity_type: string;
  description?: string | null;
}

/** Internships, end-of-studies projects and student programs. */
export const STUDENT_TYPES: ReadonlySet<string> = new Set(['internship', 'pfe', 'program']);

const RANK: Record<Experience, number> = { entry: 0, mid: 1, senior: 2 };
export const EXPERIENCE_LABELS: Record<Experience, string> = {
  entry: 'up to 2 years',
  mid: 'up to 5 years',
  senior: 'any',
};
/** The most years a posting may ask for at each level. */
const MAX_YEARS: Record<Experience, number> = { entry: 2, mid: 5, senior: Infinity };

// "Member of Technical Staff" is a plain engineering title, not a staff-level one.
const PLAIN_STAFF = /member of (?:the )?technical staff/g;
const SENIOR_TITLE =
  /(?<![\p{L}\p{N}])(?:senior|sr|staff|principal|distinguished|lead|leader|tech lead|head|director|directeur|vp|vice president|chief|cto|manager|responsable|architect|expert|confirme|iii|iv|leiter|leiterin)(?![\p{L}\p{N}])/u;
const MID_TITLE =
  /(?<![\p{L}\p{N}])(?:mid|mid-level|mid level|intermediate|experienced|ii|l4|l5)(?![\p{L}\p{N}])/u;

const YEARS =
  /(?<![\d.,])(\d{1,2})\s?(?:\+|(?:-|–|to|a|bis)\s?\d{1,2}\+?)?\s?(?:years?|yrs?|ans|annees|jahren?)(?![\p{L}])([^.\n;]{0,60})/gu;
const EXPERIENCE_WORD = /experience|erfahrung|working (?:in|with|as)|building|background|industry/;

/** Years of experience a posting asks for (the largest minimum it states), or null. */
export function yearsAsked(description: string | null | undefined): number | null {
  if (!description) return null;
  let most: number | null = null;
  const f = fold(description);
  for (const m of f.matchAll(YEARS)) {
    const before = f.slice(Math.max(0, m.index - 40), m.index);
    if (!EXPERIENCE_WORD.test(m[2]!) && !/experience|erfahrung/.test(before)) continue;
    // "over the last 10 years", "our 15 years of experience": about the company, not you.
    if (/(?:last|past|our|over the|combined|depuis)\s*(?:\S+\s*)?$/.test(before)) continue;
    const n = Number(m[1]);
    if (n <= 20 && (most === null || n > most)) most = n;
  }
  return most;
}

/** The level a job title and its description ask for; null when neither says. */
export function levelAsked(o: ScopeInput): { level: Experience; why: string } | null {
  const title = fold(o.title).replace(PLAIN_STAFF, ' ');
  const senior = SENIOR_TITLE.exec(title);
  if (senior) return { level: 'senior', why: `“${senior[0]}” in title` };
  const years = yearsAsked(o.description);
  if (years !== null) {
    const level = years <= MAX_YEARS.entry ? 'entry' : years <= MAX_YEARS.mid ? 'mid' : 'senior';
    return { level, why: `asks for ${years}+ years of experience` };
  }
  const mid = MID_TITLE.exec(title);
  return mid ? { level: 'mid', why: `“${mid[0]}” in title` } : null;
}

/** Why a posting is outside the search, or null when it belongs in it. */
export function outOfScope(o: ScopeInput, scope: SearchScope): string | null {
  if (STUDENT_TYPES.has(o.opportunity_type)) {
    return scope.mode === 'jobs' ? 'An internship (you search jobs only)' : null;
  }
  if (scope.mode === 'internships') return 'Not an internship (you search internships only)';
  const asked = levelAsked(o);
  if (asked && RANK[asked.level] > RANK[scope.experience]) {
    return `Too senior: ${asked.why} (you search ${EXPERIENCE_LABELS[scope.experience]})`;
  }
  return null;
}
