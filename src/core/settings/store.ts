import type Database from 'better-sqlite3-multiple-ciphers';
import {
  DEFAULT_SETTINGS,
  isValidTimeZone,
  settingKeySchema,
  searchAnswersSchema,
  settingsSchema,
  type SearchAnswers,
  type SettingKey,
  type Settings,
} from './schema';

const KEYS = settingKeySchema.options;

/** The computer's time zone, or UTC when it has none that can be used. */
export function systemTimeZone(): string {
  const tz = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return tz && isValidTimeZone(tz) ? tz : DEFAULT_SETTINGS.timezone;
}

/**
 * Inserts defaults for keys that have no row yet; `timezone` is the one a new database starts with.
 * Returns the keys that were seeded.
 */
export function seedDefaultSettings(
  db: Database.Database,
  timezone: string = DEFAULT_SETTINGS.timezone,
): SettingKey[] {
  const defaults: Settings = { ...DEFAULT_SETTINGS, timezone };
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)');
  return db
    .transaction(() =>
      KEYS.filter((key) => insert.run(key, JSON.stringify(defaults[key])).changes > 0),
    )
    .immediate();
}

function parseStored(key: SettingKey, valueJson: string): unknown {
  try {
    return JSON.parse(valueJson);
  } catch (err) {
    throw new Error(`Setting "${key}" holds invalid JSON`, { cause: err });
  }
}

export function getSetting<K extends SettingKey>(db: Database.Database, key: K): Settings[K] {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key) as
    { value_json: string } | undefined;
  if (!row) throw new Error(`Setting "${key}" is missing; were defaults seeded?`);
  return settingsSchema.shape[key].parse(parseStored(key, row.value_json)) as Settings[K];
}

/** All settings, validated as a whole. Rows for keys this version does not know are ignored. */
export function getAllSettings(db: Database.Database): Settings {
  const rows = db.prepare('SELECT key, value_json FROM settings').all() as {
    key: string;
    value_json: string;
  }[];
  const raw: Record<string, unknown> = {};
  for (const { key, value_json } of rows) {
    const known = settingKeySchema.safeParse(key);
    if (known.success) raw[key] = parseStored(known.data, value_json);
  }
  return settingsSchema.parse(raw);
}

/** Validates and stores one setting. Throws a ZodError on invalid values; nothing is written. */
export function setSetting<K extends SettingKey>(
  db: Database.Database,
  key: K,
  value: unknown,
): Settings[K] {
  const parsed = settingsSchema.shape[settingKeySchema.parse(key)].parse(value) as Settings[K];
  db.prepare(
    `INSERT INTO settings (key, value_json) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json`,
  ).run(key, JSON.stringify(parsed));
  return parsed;
}

/** Saves the first-launch answers as one change and marks them answered. */
export function saveSearchAnswers(
  db: Database.Database,
  answers: SearchAnswers,
  now: Date,
): Settings {
  const parsed = searchAnswersSchema.parse(answers);
  db.transaction(() => {
    for (const [key, value] of Object.entries(parsed)) setSetting(db, key as SettingKey, value);
    setSetting(db, 'onboardedAt', now.toISOString());
  }).immediate();
  return getAllSettings(db);
}
