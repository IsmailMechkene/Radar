// Loads seeds/sources.json into the sources table. Idempotent: matched on (kind, name); config,
// URL and notes are refreshed; pending seeds are stored disabled. A seed that left the file (its
// board was taken down) is turned off and its postings closed; sources the user added are left
// alone.
import type Database from 'better-sqlite3-multiple-ciphers';
import { PAGE_KIND, type SeedSource } from './seeds';

export interface SyncResult {
  inserted: number;
  updated: number;
  /** Turned off: no longer in the seed file. */
  retired: number;
}

export function syncSeedSources(
  db: Database.Database,
  seeds: readonly SeedSource[],
  now: Date,
): SyncResult {
  const find = db.prepare('SELECT id FROM sources WHERE kind = ? AND name = ?');
  const insert = db.prepare(
    `INSERT INTO sources (kind, name, url, config_json, access_method, tos_note, enabled, created_at)
     VALUES (@kind, @name, @url, @config_json, @access_method, @tos_note, @enabled, @created_at)`,
  );
  const update = db.prepare(
    `UPDATE sources SET url = @url, config_json = @config_json, access_method = @access_method,
       tos_note = @tos_note, enabled = @enabled
     WHERE id = @id`,
  );
  return db.transaction((): SyncResult => {
    let inserted = 0;
    let updated = 0;
    for (const s of seeds) {
      const row = {
        kind: s.kind,
        name: s.name,
        url: s.url,
        // The note travels with the config so pending sources keep their explanation.
        config_json: JSON.stringify(s.note ? { ...s.config, _note: s.note } : s.config),
        access_method: s.access_method,
        tos_note: s.tos_note,
        enabled: s.status === 'active' ? 1 : 0,
      };
      const existing = find.get(s.kind, s.name) as { id: number } | undefined;
      if (existing) {
        updated += update.run({ ...row, id: existing.id }).changes;
      } else {
        insert.run({ ...row, created_at: now.toISOString() });
        inserted += 1;
      }
    }
    const seeded = new Set(seeds.map((s) => `${s.kind}|${s.name}`));
    const gone = (
      db
        .prepare(
          `SELECT id, kind, name FROM sources
            WHERE enabled = 1 AND added_by_user = 0 AND kind NOT IN ('sample', ?)`,
        )
        .all(PAGE_KIND) as { id: number; kind: string; name: string }[]
    ).filter((s) => !seeded.has(`${s.kind}|${s.name}`));
    const off = db.prepare('UPDATE sources SET enabled = 0, last_error = NULL WHERE id = ?');
    const close = db.prepare(
      `UPDATE opportunities SET closed_at = ?
        WHERE closed_at IS NULL
          AND id IN (SELECT opportunity_id FROM opportunity_sources WHERE source_id = ?)
          AND NOT EXISTS (
            SELECT 1 FROM opportunity_sources os JOIN sources s ON s.id = os.source_id
             WHERE os.opportunity_id = opportunities.id AND s.enabled = 1)`,
    );
    for (const s of gone) {
      off.run(s.id);
      close.run(now.toISOString(), s.id);
    }
    return { inserted, updated, retired: gone.length };
  })();
}
