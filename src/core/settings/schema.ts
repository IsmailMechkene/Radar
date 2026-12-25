import { z } from 'zod';
import { REGIONS } from '../places';

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const secret = z.string().trim().max(300);
/**
 * The user's own keys for job search APIs (free accounts). Empty = not set: the source that needs
 * it is not scanned. Kept on this computer only (never synced, never exported).
 */
export const sourceKeysSchema = z.strictObject({
  adzuna: z.strictObject({ appId: secret, appKey: secret }),
  franceTravail: z.strictObject({ clientId: secret, clientSecret: secret }),
});
export type SourceKeys = z.output<typeof sourceKeysSchema>;
export const NO_SOURCE_KEYS: SourceKeys = {
  adzuna: { appId: '', appKey: '' },
  franceTravail: { clientId: '', clientSecret: '' },
};
/** True when every part of that service's key is filled in. */
export function hasSourceKey(keys: SourceKeys, service: keyof SourceKeys): boolean {
  return Object.values(keys[service]).every((v) => v.length > 0);
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM (24h)');

const yearMonth = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, 'expected YYYY-MM');
const stay = z.number().min(0.5).max(24);
export const availabilitySchema = z
  .strictObject({ from: yearMonth, to: yearMonth, minMonths: stay, maxMonths: stay })
  .refine((w) => w.from <= w.to, 'the window must end after it starts')
  .refine((w) => w.minMonths <= w.maxMonths, 'the shortest length must be under the longest');

export const settingsSchema = z.strictObject({
  timezone: z.string().refine(isValidTimeZone, 'unknown IANA time zone'),
  // The search questions, asked on first launch and changed in Settings > Search.
  searchMode: z.enum(['internships', 'jobs', 'both']),
  /** Regular jobs only: the most experience a posting may ask for. */
  experience: z.enum(['entry', 'mid', 'senior']),
  /** Your field; the role groups in the rules that count as yours. */
  fields: z.array(z.enum(['ai', 'software', 'cloud', 'data', 'web', 'security', 'embedded'])),
  /** Empty until the first-launch question is answered. */
  homeCountry: z.string().trim(),
  /** When you are free and for how long; null = the window in the rules. */
  availability: availabilitySchema.nullable(),
  // When the first-launch questions were answered; null shows them.
  onboardedAt: z.iso.datetime().nullable(),
  rolesOfInterest: z.array(z.string().trim().min(1)).min(1),
  targetRegions: z.array(z.enum(REGIONS)),
  remotePreference: z.enum(['any', 'onsite_only', 'remote_only']),
  // Raw grade text as the user wrote it; never converted to another scale. Empty = not given.
  grade: z.strictObject({ raw: z.string().trim(), unverified: z.boolean() }),
  quietHours: z.strictObject({ enabled: z.boolean(), start: hhmm, end: hhmm }),
  // New-match alerts after scans: Strong matches, Strong and Possible, one summary a day, or none.
  matchAlerts: z.enum(['apply', 'apply_maybe', 'daily', 'off']),
  // Internal: when the last daily summary went out (one per local day). Not shown in Settings.
  matchDigestAt: z.iso.datetime().nullable(),
  autostart: z.boolean(),
  scanIntervalHours: z.int().min(1).max(168),
  // Appearance. 'system' follows the OS light/dark setting.
  theme: z.enum(['system', 'light', 'dark']),
  // Internal: when the Opportunities page was last opened (drives "New since your last visit").
  // Not shown on the Settings page.
  opportunitiesSeenAt: z.iso.datetime().nullable(),
  // Outreach merge fields used for every organization ("my name", "my school"). Keys are
  // field names as written in templates, lower case.
  // Where daily backups go; null = the Backups folder inside Radar's data folder.
  backupFolder: z.string().trim().min(1).nullable(),
  outreachDefaults: z.record(z.string().trim().toLowerCase().min(1).max(60), z.string().max(500)),
  // Radar Copilot (opt-in): runs the user's Claude Code CLI. claudePath null = found on PATH.
  copilot: z.strictObject({
    enabled: z.boolean(),
    claudePath: z.string().trim().min(1).max(1000).nullable(),
    model: z.enum(['sonnet', 'opus']),
  }),
  // The CV every Copilot review and tailored CV starts from (plain text or Markdown).
  masterCv: z.string().max(100_000),
  sourceKeys: sourceKeysSchema,
});

export type Settings = z.output<typeof settingsSchema>;
export const settingKeySchema = settingsSchema.keyof();
export type SettingKey = z.output<typeof settingKeySchema>;

/** Nothing personal here: every new user starts with these. */
export const DEFAULT_SETTINGS: Settings = {
  // Replaced by the computer's own when settings are seeded (`systemTimeZone`).
  timezone: 'UTC',
  searchMode: 'internships',
  experience: 'entry',
  fields: ['ai', 'software', 'cloud'],
  homeCountry: '',
  availability: null,
  onboardedAt: null,
  rolesOfInterest: [
    'AI/ML engineer',
    'Backend engineer',
    'Full-stack engineer',
    'Software engineer intern',
  ],
  targetRegions: [...REGIONS],
  remotePreference: 'any',
  grade: { raw: '', unverified: true },
  quietHours: { enabled: true, start: '22:00', end: '08:00' },
  matchAlerts: 'apply',
  matchDigestAt: null,
  autostart: false,
  scanIntervalHours: 6,
  theme: 'system',
  opportunitiesSeenAt: null,
  outreachDefaults: {},
  backupFolder: null,
  copilot: { enabled: false, claudePath: null, model: 'sonnet' },
  masterCv: '',
  sourceKeys: NO_SOURCE_KEYS,
};

/** The first-launch questions, saved together. */
export const searchAnswersSchema = z.strictObject({
  searchMode: settingsSchema.shape.searchMode,
  experience: settingsSchema.shape.experience,
  fields: settingsSchema.shape.fields.min(1, 'choose at least one field'),
  homeCountry: settingsSchema.shape.homeCountry.min(1, 'choose where you live'),
  availability: settingsSchema.shape.availability,
  targetRegions: settingsSchema.shape.targetRegions.min(1, 'choose at least one region'),
  remotePreference: settingsSchema.shape.remotePreference,
});
export type SearchAnswers = z.output<typeof searchAnswersSchema>;
