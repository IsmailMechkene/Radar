// Removes stored postings that are outside the search (regular jobs while looking for
// internships). Anything the user acted on stays: starred, dismissed, in the pipeline, or with a
// Copilot review or CV. Before the first cleanup a full backup is written next to the daily ones,
// under a name the 14-day limit does not touch.
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import type Database from 'better-sqlite3-multiple-ciphers';
import { outOfScope, type SearchScope } from './scope';

export interface CleanupResult {
  removed: number;
  /** The backup written before removing, when this run made one. */
  backup: string | null;
}

export const CLEANUP_BACKUP_NAME = 'radar-before-cleanup.db';
const DELETE_AT_ONCE = 500;
/** Give the disk space back after a removal this large. */
const COMPACT_FROM = 1000;

export function removeOutOfScope(
  db: Database.Database,
  scope: SearchScope,
  backupFile: string | null,
): CleanupResult {
  const rows = db
    .prepare(
      `SELECT o.id, o.title, o.opportunity_type, o.description
         FROM opportunities o JOIN sources s ON s.id = o.source_id
        WHERE s.kind <> 'sample' AND o.starred = 0 AND o.dismissed_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM pipeline p
                           WHERE p.opportunity_id = o.id OR p.opportunity_key = o.dedupe_key)
          AND NOT EXISTS (SELECT 1 FROM copilot_reviews r WHERE r.opportunity_key = o.dedupe_key)
          AND NOT EXISTS (SELECT 1 FROM copilot_cvs c WHERE c.opportunity_key = o.dedupe_key)`,
    )
    .iterate() as Iterable<{
    id: number;
    title: string;
    opportunity_type: string;
    description: string | null;
  }>;
  const ids: number[] = [];
  for (const r of rows) if (outOfScope(r, scope)) ids.push(r.id);
  if (ids.length === 0) return { removed: 0, backup: null };

  let backup: string | null = null;
  if (backupFile && !existsSync(backupFile)) {
    mkdirSync(dirname(backupFile), { recursive: true });
    const temp = `${backupFile}.part`;
    rmSync(temp, { force: true });
    try {
      db.prepare('VACUUM INTO ?').run(temp);
      renameSync(temp, backupFile);
    } catch (err) {
      rmSync(temp, { force: true });
      throw err; // no backup, no cleanup
    }
    backup = backupFile;
  }

  const remove = db.prepare('DELETE FROM opportunities WHERE id = ?');
  const removeAll = db.transaction((part: readonly number[]) => {
    for (const id of part) remove.run(id);
  });
  for (let i = 0; i < ids.length; i += DELETE_AT_ONCE) {
    removeAll.immediate(ids.slice(i, i + DELETE_AT_ONCE));
  }
  if (ids.length >= COMPACT_FROM) {
    try {
      db.exec('VACUUM');
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch (err) {
      // Another connection was busy: the space is reused by later scans instead.
      console.warn('[cleanup] the database file was not compacted:', err);
    }
  }
  return { removed: ids.length, backup };
}
