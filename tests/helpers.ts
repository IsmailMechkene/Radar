import { queryOpportunities } from '../src/core/db/opportunity-query';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3-multiple-ciphers';
import { openDatabase, resolveDbPath } from '../src/core/db/open';
import { DEFAULT_SETTINGS, type Settings } from '../src/core/settings/schema';

/** The person the scoring cases are written for: a student in Tunisia. */
export const STUDENT_SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  timezone: 'Africa/Tunis',
  homeCountry: 'Tunisia',
  grade: { raw: '15/20', unverified: true },
};

export const fixedClock = (iso: string) => () => new Date(iso);

/** A fresh SQLite file in a temp dir. Call cleanup() in afterEach. */
export function tempDb(): { db: Database.Database; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'radar-test-'));
  const db = openDatabase(resolveDbPath(dir));
  return {
    db,
    cleanup: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Every open row as the list shows it: the For you view, then the hidden ones. */
export function openItems(db: Database.Database, now = new Date('2026-10-16T08:00:00.000Z')) {
  const view = (v: 'foryou' | 'hidden') =>
    queryOpportunities(db, { view: v, limit: 1000 }, now).items;
  return [...view('foryou'), ...view('hidden')];
}
