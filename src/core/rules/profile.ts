import type { Settings } from '../settings/schema';
import type { SearchScope } from '../scope';
import type { ScoringProfile } from './engine';

/** Settings keys that change scores; changing one triggers a re-score. */
export const SCORING_SETTING_KEYS = [
  'searchMode',
  'experience',
  'fields',
  'homeCountry',
  'availability',
  'rolesOfInterest',
  'targetRegions',
  'remotePreference',
  'grade',
] as const satisfies readonly (keyof Settings)[];

export function profileFromSettings(s: Settings): ScoringProfile {
  return {
    searchMode: s.searchMode,
    experience: s.experience,
    rolesOfInterest: s.rolesOfInterest,
    targetRegions: s.targetRegions,
    remotePreference: s.remotePreference,
    gradeRaw: s.grade.raw,
  };
}

/** What the scanner keeps and the cleanup removes. */
export function scopeFromSettings(s: Pick<Settings, 'searchMode' | 'experience'>): SearchScope {
  return { mode: s.searchMode, experience: s.experience };
}

/** Changing one of these changes which postings are stored, so a cleanup and a scan follow. */
export const SCOPE_SETTING_KEYS = [
  'searchMode',
  'experience',
] as const satisfies readonly (keyof Settings)[];
