// The search on real tables: the page query, removing what is outside the search, saved answers,
// and seeds that left the file.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { removeOutOfScope } from '../src/core/cleanup';
import { migrate } from '../src/core/db/migrate';
import { migrations } from '../src/core/db/migrations';
import { applyScore, getOpportunityDetail, setStarred } from '../src/core/db/opportunities';
import { dismissOpportunities, storeOpportunity } from '../src/core/db/opportunities';
import { queryOpportunities, type OpportunityQuery } from '../src/core/db/opportunity-query';
import { addOpportunitiesToPipeline } from '../src/core/db/pipeline';
import { insertSource } from '../src/core/db/sources';
import { fillDerived } from '../src/core/derived';
import { getAllSettings, saveSearchAnswers, seedDefaultSettings } from '../src/core/settings/store';
import type { SeedSource } from '../src/core/sources/seeds';
import { syncSeedSources } from '../src/core/sources/sync';
import { answersFrom } from '../src/renderer/src/lib/search';
import { STUDENT_SETTINGS, tempDb } from './helpers';

const NOW = new Date('2026-12-25T08:00:00.000Z');
const inDays = (d: number) => new Date(NOW.getTime() + d * 86_400_000).toISOString();

describe('the search in the database', () => {
  let t: ReturnType<typeof tempDb>;
  let dir: string;
  let source: number;
  let n = 0;
  beforeEach(() => {
    t = tempDb();
    dir = mkdtempSync(join(tmpdir(), 'radar-clean-'));
    migrate(t.db);
    seedDefaultSettings(t.db);
    source = insertSource(t.db, { kind: 'ashby', name: 'A', access_method: 'api' }, NOW).id;
  });
  afterEach(() => {
    t.cleanup();
    rmSync(dir, { recursive: true, force: true });
  });

  function add(
    title: string,
    location: string,
    score: number | null,
    over: Partial<Parameters<typeof storeOpportunity>[1]> = {},
  ): number {
    const k = ++n;
    const { id } = storeOpportunity(
      t.db,
      {
        dedupe_key: `k${k}`,
        source_id: source,
        org: 'Acme',
        title,
        location,
        opportunity_type: 'internship',
        url: `https://acme.test/${k}`,
        ...over,
      },
      NOW,
    );
    applyScore(t.db, id, {
      score,
      verdict: score === null ? 'skip' : score >= 70 ? 'apply' : 'maybe',
      breakdown: { version: 3, summary: 'x', signals: [] },
    });
    return id;
  }
  const page = (q: Partial<OpportunityQuery> = {}) =>
    queryOpportunities(t.db, { view: 'foryou', ...q }, NOW);

  it('one row per role, best place first, with the others behind it', () => {
    const berlin = add('ML Intern', 'Berlin', 72);
    const paris = add('ML Intern', 'Paris', 90);
    const other = add('Data Intern', 'Paris', 60);
    const p = page();
    expect(p.items.map((i) => i.id)).toEqual([paris, other]);
    expect([...p.items[0]!.ids].sort()).toEqual([berlin, paris].sort());
    expect(p.counts).toEqual({ foryou: 2, strong: 1, starred: 0, hidden: 0 });
    expect(p.total).toBe(2);
    expect(p.countries).toEqual([
      { name: 'France', count: 2 },
      { name: 'Germany', count: 1 },
    ]);
    // Filtered to Germany, the Berlin one stands for the role.
    expect(page({ country: 'Germany' }).items.map((i) => i.id)).toEqual([berlin]);
    expect(getOpportunityDetail(t.db, paris)!.otherPlaces).toMatchObject([
      { id: berlin, location: 'Berlin' },
    ]);
  });

  it('views, filters and sorts', () => {
    const soon = add('A Intern', 'Paris', 50, {
      deadline_at: inDays(3),
      deadline_status: 'confirmed',
    });
    const late = add('B Intern', 'Paris', 80, {
      deadline_at: inDays(40),
      deadline_status: 'confirmed',
    });
    const remote = add('C Intern', 'Remote', 65, { remote_type: 'remote' });
    const out = add('D Intern', 'Paris', null);
    setStarred(t.db, [out], true);
    const ids = (q: Partial<OpportunityQuery>) => page(q).items.map((i) => i.id);
    expect(ids({})).toEqual([late, remote, soon]);
    expect(ids({ sort: 'deadline' })).toEqual([soon, late, remote]);
    expect(ids({ view: 'strong' })).toEqual([late]);
    expect(ids({ view: 'hidden' })).toEqual([out]);
    expect(ids({ view: 'starred' })).toEqual([out]); // starred shows whatever its score
    expect(ids({ remoteOnly: true })).toEqual([remote]);
    expect(ids({ closingSoon: true })).toEqual([soon]);
    expect(ids({ ids: [soon, late] })).toEqual([late, soon]);
    expect(ids({ search: 'b intern' })).toEqual([late]);
    expect(ids({ newSince: inDays(1) })).toEqual([]);
    expect(page({ limit: 1 })).toMatchObject({ total: 3, stored: 4 });
    dismissOpportunities(t.db, [late], NOW);
    expect(ids({})).toEqual([remote, soon]);
    expect(() => page({ limit: 5000 })).toThrow();
  });

  it('removes what is outside the search after a backup; keeps what you touched', () => {
    const job = { opportunity_type: 'fulltime' as const };
    const intern = add('ML Intern', 'Paris', 80);
    const starred = add('Backend Engineer', 'Paris', 70, job);
    setStarred(t.db, [starred], true);
    const tracked = add('Data Engineer', 'Paris', 70, job);
    addOpportunitiesToPipeline(t.db, [tracked], NOW);
    const dismissed = add('Cloud Engineer', 'Paris', 70, job);
    dismissOpportunities(t.db, [dismissed], NOW);
    const gone = [add('Senior Engineer', 'Paris', 70, job), add('Engineer', 'Paris', 70, job)];

    const file = join(dir, 'sub', 'before.db');
    const scope = { mode: 'internships', experience: 'entry' } as const;
    expect(removeOutOfScope(t.db, scope, file)).toEqual({ removed: 2, backup: file });
    expect(existsSync(file)).toBe(true);
    const left = t.db.prepare('SELECT id FROM opportunities ORDER BY id').pluck().all();
    expect(left).toEqual([intern, starred, tracked, dismissed]);
    expect(left).not.toEqual(expect.arrayContaining(gone));
    // Again: nothing to remove. Later removals keep the first backup.
    expect(removeOutOfScope(t.db, scope, file)).toEqual({ removed: 0, backup: null });
    add('Engineer', 'Paris', 70, job);
    expect(removeOutOfScope(t.db, scope, file)).toEqual({ removed: 1, backup: null });
  });

  it('removes nothing when the backup cannot be written', () => {
    add('Engineer', 'Paris', 70, { opportunity_type: 'fulltime' });
    const scope = { mode: 'internships', experience: 'entry' } as const;
    // The folder's name is taken by the database file itself.
    expect(() => removeOutOfScope(t.db, scope, join(t.db.name, 'x', 'before.db'))).toThrow();
    expect(t.db.prepare('SELECT COUNT(*) FROM opportunities').pluck().get()).toBe(1);
  });

  it('saves the answers together and marks the questions as answered', () => {
    const answers = answersFrom(STUDENT_SETTINGS);
    expect(() => saveSearchAnswers(t.db, { ...answers, homeCountry: '' }, NOW)).toThrow(
      'choose where you live',
    );
    expect(getAllSettings(t.db).onboardedAt).toBeNull();
    const saved = saveSearchAnswers(
      t.db,
      { ...answers, searchMode: 'both', fields: ['security'] },
      NOW,
    );
    expect(saved).toMatchObject({
      searchMode: 'both',
      fields: ['security'],
      onboardedAt: NOW.toISOString(),
    });
    expect(() => saveSearchAnswers(t.db, { ...answers, fields: [] }, NOW)).toThrow(/field/);
    expect(getAllSettings(t.db).fields).toEqual(['security']);
  });

  it('a seed that left the file is turned off and its postings closed; yours are not', () => {
    const seed = (name: string): SeedSource => ({
      name,
      kind: 'greenhouse',
      access_method: 'api',
      url: `https://job-boards.greenhouse.io/${name}`,
      tos_note: 'x',
      config: { board: name, org: name },
      status: 'active',
    });
    t.db.prepare('UPDATE sources SET added_by_user = 1 WHERE id = ?').run(source);
    syncSeedSources(t.db, [seed('kept'), seed('gone')], NOW);
    const id = t.db.prepare("SELECT id FROM sources WHERE name = 'gone'").pluck().get() as number;
    const lost = add('Gone Intern', 'Paris', 80, { source_id: id });
    const mine = add('Mine Intern', 'Paris', 80);
    expect(syncSeedSources(t.db, [seed('kept')], NOW)).toMatchObject({ retired: 1 });
    expect(syncSeedSources(t.db, [seed('kept')], NOW)).toMatchObject({ retired: 0 });
    expect(page().items.map((i) => i.id)).toEqual([mine]);
    expect(getOpportunityDetail(t.db, lost)!.closed_at).toBe(NOW.toISOString());
  });
});

describe('migration 18', () => {
  it('converts old settings and fills the new columns for stored rows', () => {
    const t = tempDb();
    try {
      migrate(t.db, () => NOW, migrations.slice(0, 17));
      const set = t.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)');
      set.run('searchMode', '"all"');
      set.run('remotePreference', '"onsite_preferred"');
      set.run('targetRegions', '["Germany","Anywhere"]');
      t.db
        .prepare(
          "INSERT INTO sources (kind, name, access_method, created_at) VALUES ('ashby', 'A', 'api', ?)",
        )
        .run(NOW.toISOString());
      t.db
        .prepare(
          `INSERT INTO opportunities (dedupe_key, source_id, org, title, location, opportunity_type,
             url, first_seen_at, last_seen_at)
           VALUES ('k', 1, 'Acme', 'ML Intern', 'Paris', 'internship', 'https://a.test', ?, ?)`,
        )
        .run(NOW.toISOString(), NOW.toISOString());
      migrate(t.db, () => NOW);
      seedDefaultSettings(t.db);
      const s = getAllSettings(t.db);
      expect(s).toMatchObject({ searchMode: 'both', remotePreference: 'any', onboardedAt: null });
      expect(s.targetRegions).toHaveLength(4);
      expect(fillDerived(t.db)).toBe(1);
      expect(fillDerived(t.db)).toBe(0);
      const page = queryOpportunities(t.db, { view: 'foryou', country: 'France' }, NOW);
      expect(page.total).toBe(1);
    } finally {
      t.cleanup();
    }
  });
});
