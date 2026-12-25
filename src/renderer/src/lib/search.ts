// The search questions (first launch and Settings > Search): labels and small rules. Pure.
import type { SearchAnswers, Settings } from '../../../core/settings/schema';

export const MODE_CHOICES: readonly {
  value: Settings['searchMode'];
  label: string;
  description: string;
}[] = [
  {
    value: 'internships',
    label: 'Internships',
    description: 'Internships, end-of-studies projects and student programs. No regular jobs.',
  },
  {
    value: 'jobs',
    label: 'Jobs',
    description: 'Regular jobs at your level. No internships.',
  },
  { value: 'both', label: 'Both', description: 'Internships and regular jobs at your level.' },
];

export const EXPERIENCE_SEGMENTS: readonly { value: Settings['experience']; label: string }[] = [
  { value: 'entry', label: '0–2 years' },
  { value: 'mid', label: 'Up to 5' },
  { value: 'senior', label: 'Any' },
];

export const WORKPLACE_SEGMENTS: readonly {
  value: Settings['remotePreference'];
  label: string;
}[] = [
  { value: 'any', label: 'Any' },
  { value: 'onsite_only', label: 'On-site' },
  { value: 'remote_only', label: 'Remote' },
];

/** The questions' part of the settings. */
export function answersFrom(s: Settings): SearchAnswers {
  return {
    searchMode: s.searchMode,
    experience: s.experience,
    fields: s.fields,
    homeCountry: s.homeCountry,
    availability: s.availability,
    targetRegions: s.targetRegions,
    remotePreference: s.remotePreference,
  };
}

/** Adds or removes a value, keeping the order of `all`. */
export function toggled<T>(all: readonly T[], chosen: readonly T[], v: T): T[] {
  return all.filter((x) => (x === v ? !chosen.includes(x) : chosen.includes(x)));
}

/** Next summer: June to September, two to three months. The answer shown until it is changed. */
export function defaultAvailability(now: Date): NonNullable<Settings['availability']> {
  const year = now.getUTCMonth() >= 6 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  return { from: `${year}-06`, to: `${year}-09`, minMonths: 2, maxMonths: 3 };
}

/** The next 30 months as select options, always with the current value. */
export function monthOptions(now: Date, current: string): { value: string; label: string }[] {
  const name = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const values = Array.from({ length: 30 }, (_, i) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1)).toISOString().slice(0, 7),
  );
  if (!values.includes(current)) values.push(current);
  return values
    .sort()
    .map((value) => ({ value, label: name.format(new Date(`${value}-01T00:00:00Z`)) }));
}

export const LENGTH_OPTIONS = [1, 2, 3, 4, 5, 6, 9, 12] as const;

/** Changes one end of the window and moves the other when they would cross. */
export function withAvailability(
  a: NonNullable<Settings['availability']>,
  patch: Partial<NonNullable<Settings['availability']>>,
): NonNullable<Settings['availability']> {
  const next = { ...a, ...patch };
  if (next.from > next.to) {
    if (patch.from) next.to = next.from;
    else next.from = next.to;
  }
  if (next.minMonths > next.maxMonths) {
    if (patch.minMonths !== undefined) next.maxMonths = next.minMonths;
    else next.minMonths = next.maxMonths;
  }
  return next;
}
