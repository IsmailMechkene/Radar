import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ashbyAdapter } from '../src/core/adapters/ashby';
import type { Adapter, AdapterResult, RawItem } from '../src/core/adapters/types';
import { migrate } from '../src/core/db/migrate';
import { getOpportunityDetail } from '../src/core/db/opportunities';
import { latestFinishedRun, latestSuccessfulRun } from '../src/core/db/runs';
import { canonicalUrl, dedupeKey, normalizeText } from '../src/core/dedupe';
import { createHttpClient, type FetchFn } from '../src/core/http/client';
import { defaultDataDir } from '../src/core/paths';
import { openDatabase } from '../src/core/db/open';
import { runScan, scannableSources } from '../src/core/runner';
import type { SearchScope } from '../src/core/scope';
import { parseSeedSources } from '../src/core/sources/seeds';
import { syncSeedSources } from '../src/core/sources/sync';
import { openItems, tempDb } from './helpers';

const T0 = new Date('2026-10-16T08:00:00.000Z');
const later = (h: number) => new Date(T0.getTime() + h * 3_600_000);

describe('dedupe', () => {
  it('normalizes titles across boards', () => {
    expect(normalizeText('Werkstudent Backend (m/w/d)')).toBe('werkstudent backend');
    expect(normalizeText('Stagiaire Développeur IA (H/F)')).toBe('stagiaire developpeur ia');
    expect(normalizeText('ML Engineer – Paris & Remote')).toBe('ml engineer paris and remote');
    expect(normalizeText(null)).toBe('');
  });

  it('builds the SPEC key lower(org) | title | location', () => {
    expect(
      dedupeKey({ org: 'Mistral AI', title: 'Applied Scientist  (Internship)', location: 'Paris' }),
    ).toBe('mistral ai|applied scientist internship|paris');
  });

  it('canonical URLs drop tracking and noise but keep identifying params', () => {
    expect(canonicalUrl('http://www.Example.com/jobs/1/?utm_source=x&b=2&a=1#apply')).toBe(
      'https://example.com/jobs/1?a=1&b=2',
    );
    expect(
      canonicalUrl('https://careers.datadoghq.com/detail/8257324/?gh_jid=8257324&gh_src=abc'),
    ).toBe('https://careers.datadoghq.com/detail/8257324?gh_jid=8257324');
  });
});

describe('paths', () => {
  it('matches Electron userData for the app name "radar"', () => {
    expect(
      defaultDataDir('win32', { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, 'C:\\Users\\a'),
    ).toMatch(/AppData[\\/]Roaming[\\/]radar$/);
    expect(defaultDataDir('darwin', {}, '/Users/a')).toBe(
      join('/Users/a', 'Library', 'Application Support', 'radar'),
    );
    expect(defaultDataDir('linux', {}, '/home/a')).toBe(join('/home/a', '.config', 'radar'));
  });
});

const seedsRaw = JSON.parse(
  readFileSync(join(__dirname, '../seeds/sources.json'), 'utf8'),
) as unknown;

describe('seed sync', () => {
  let t: ReturnType<typeof tempDb>;
  beforeEach(() => {
    t = tempDb();
    migrate(t.db);
  });
  afterEach(() => t.cleanup());

  it('inserts once, then only updates; pending seeds are disabled', () => {
    const seeds = parseSeedSources(seedsRaw);
    const n = seeds.length;
    expect(syncSeedSources(t.db, seeds, T0)).toEqual({ inserted: n, updated: 0, retired: 0 });
    expect(syncSeedSources(t.db, seeds, T0)).toEqual({ inserted: 0, updated: n, retired: 0 });
    expect(t.db.prepare('SELECT COUNT(*) FROM sources').pluck().get()).toBe(n);
    const enabled = t.db
      .prepare('SELECT name FROM sources WHERE enabled = 1 ORDER BY id')
      .pluck()
      .all();
    expect(enabled).not.toContain('InstaDeep');
    expect(enabled).not.toContain('Entrelacs');
    // Keyed API sources (Adzuna, France Travail) wait for the user's key.
    const keyed = seeds.filter((s) => s.kind === 'adzuna' || s.kind === 'france_travail').length;
    expect(keyed).toBe(2);
    expect(scannableSources(t.db)).toHaveLength(
      seeds.filter((s) => s.status === 'active').length - keyed,
    );
  });
});

/** A fake adapter whose items are set per call. */
function fakeAdapter(kind: string) {
  let next: AdapterResult | Error = { items: [], errors: [] };
  const adapter: Adapter = {
    kind,
    configSchema: {} as Adapter['configSchema'],
    fetchItems: () => (next instanceof Error ? Promise.reject(next) : Promise.resolve(next)),
  };
  return {
    adapter,
    set(r: AdapterResult | Error) {
      next = r;
    },
  };
}

function item(over: Partial<RawItem> = {}): RawItem {
  return {
    external_id: 'x1',
    org: 'Acme',
    title: 'ML Intern',
    location: 'Paris',
    remote_type: 'onsite',
    url: 'https://jobs.example.com/acme/1',
    apply_url: null,
    description: 'Python',
    posted_at: '2026-10-15T08:00:00.000Z',
    deadline_text: null,
    opportunity_type: 'internship',
    language: 'en',
    raw: {},
    ...over,
  };
}

describe('runScan', () => {
  let t: ReturnType<typeof tempDb>;
  const a = fakeAdapter('fake-a');
  const b = fakeAdapter('fake-b');
  const adapters = { 'fake-a': a.adapter, 'fake-b': b.adapter };
  const http = createHttpClient({ fetch: async () => new Response('', { status: 404 }) });
  const scan = (at: Date, only?: string[], scope?: SearchScope) =>
    runScan(t.db, { http, trigger: 'manual', adapters, now: () => at, only, scope });

  beforeEach(() => {
    t = tempDb();
    migrate(t.db);
    const insert = t.db.prepare(
      "INSERT INTO sources (kind, name, access_method, enabled, created_at) VALUES (?, ?, 'api', ?, ?)",
    );
    insert.run('fake-a', 'Board A', 1, T0.toISOString());
    insert.run('fake-b', 'Board B', 1, T0.toISOString());
    insert.run('fake-a', 'Disabled', 0, T0.toISOString());
    insert.run('sample', 'Sample', 1, T0.toISOString()); // no adapter: never scanned
    a.set({ items: [], errors: [] });
    b.set({ items: [], errors: [] });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    t.cleanup();
  });

  it('scanning the same result twice yields zero new rows (M3)', async () => {
    a.set({
      items: [
        item(),
        item({
          external_id: 'x2',
          title: 'Backend Intern',
          url: 'https://jobs.example.com/acme/2',
        }),
      ],
      errors: [],
    });
    const first = await scan(T0);
    expect(first.newItems).toBe(2);
    expect(first.outcomes.map((o) => o.name)).toEqual(['Board A', 'Board B']);
    const second = await scan(later(1));
    expect(second.newItems).toBe(0);
    expect(second.outcomes[0]).toMatchObject({ inserted: 0, updated: 2, closed: 0 });
    expect(t.db.prepare('SELECT COUNT(*) FROM opportunities').pluck().get()).toBe(2);
    const row = openItems(t.db)[0]!;
    expect(row.first_seen_at).toBe(T0.toISOString());
  });

  it('a source is stored while another connection keeps writing (the scoring thread)', async () => {
    const other = openDatabase(t.db.name);
    other.pragma('busy_timeout = 0');
    let tries = 0;
    // Every read of the title is a moment where the other connection tries to save something.
    const posting = Object.defineProperty(item(), 'title', {
      enumerable: true,
      get: () => {
        tries++;
        try {
          other.prepare("UPDATE sources SET name = name WHERE kind = 'sample'").run();
        } catch (err) {
          expect((err as Error).message).toBe('database is locked');
        }
        return 'ML Intern';
      },
    });
    a.set({ items: [posting], errors: [] });
    const { outcomes } = await scan(T0);
    other.close();
    expect(tries).toBeGreaterThan(0);
    expect(outcomes[0]).toMatchObject({ ok: true, inserted: 1, error: null });
  });

  it('a removed posting gets closed_at, and reopens if it comes back (M3)', async () => {
    const keep = item();
    const gone = item({
      external_id: 'x2',
      title: 'Backend Intern',
      url: 'https://jobs.example.com/acme/2',
    });
    a.set({ items: [keep, gone], errors: [] });
    await scan(T0);
    a.set({ items: [keep], errors: [] });
    const s = await scan(later(1));
    expect(s.outcomes[0]!.closed).toBe(1);
    const closed = t.db
      .prepare("SELECT closed_at FROM opportunities WHERE title = 'Backend Intern'")
      .pluck()
      .get();
    expect(closed).toBe(later(1).toISOString());
    expect(openItems(t.db).map((i) => i.title)).toEqual(['ML Intern']); // closed are hidden

    a.set({ items: [keep, gone], errors: [] });
    await scan(later(2));
    expect(
      t.db
        .prepare("SELECT closed_at FROM opportunities WHERE title = 'Backend Intern'")
        .pluck()
        .get(),
    ).toBeNull();
  });

  it('an empty answer closes nothing and counts as empty', async () => {
    a.set({ items: [item()], errors: [] });
    await scan(T0);
    a.set({ items: [], errors: [] });
    const s = await scan(later(1));
    expect(s.outcomes[0]!.closed).toBe(0);
    expect(s.errorSummary).toContain('Board A: returned no items');
    expect(
      t.db.prepare("SELECT consecutive_empty FROM sources WHERE name = 'Board A'").pluck().get(),
    ).toBe(1);
    expect(
      t.db.prepare('SELECT COUNT(*) FROM opportunities WHERE closed_at IS NULL').pluck().get(),
    ).toBe(1);
  });

  it('a failing source is logged, keeps its items open and does not stop the others', async () => {
    a.set({ items: [item()], errors: [] });
    b.set({ items: [item({ org: 'Beta', url: 'https://beta.example.com/1' })], errors: [] });
    await scan(T0);
    a.set(new Error('GET https://jobs.example.com answered 503'));
    const s = await scan(later(1));
    expect(s).toMatchObject({ sourcesOk: 1, sourcesFailed: 1 });
    expect(s.errorSummary).toContain('Board A: GET https://jobs.example.com answered 503');
    expect(
      t.db.prepare("SELECT last_error FROM sources WHERE name = 'Board A'").pluck().get(),
    ).toMatch(/503/);
    expect(
      t.db.prepare('SELECT COUNT(*) FROM opportunities WHERE closed_at IS NULL').pluck().get(),
    ).toBe(2);
    const run = latestFinishedRun(t.db)!;
    expect(run).toMatchObject({
      trigger: 'manual',
      sources_ok: 1,
      sources_failed: 1,
      new_items: 0,
    });
    expect(latestSuccessfulRun(t.db)?.id).toBe(run.id);
  });

  it('merges the same posting from two sources and closes it only when both lost it', async () => {
    a.set({ items: [item()], errors: [] });
    b.set({
      items: [item({ url: 'https://other-board.example.com/x?utm_source=feed' })],
      errors: [],
    });
    await scan(T0);
    expect(t.db.prepare('SELECT COUNT(*) FROM opportunities').pluck().get()).toBe(1);
    const id = openItems(t.db)[0]!.id;
    expect(getOpportunityDetail(t.db, id)!.sources.map((s) => s.url)).toEqual([
      'https://jobs.example.com/acme/1',
      'https://other-board.example.com/x',
    ]);

    a.set({
      items: [
        item({
          external_id: 'other',
          title: 'Data Intern',
          url: 'https://jobs.example.com/acme/9',
        }),
      ],
      errors: [],
    });
    await scan(later(1), ['Board A']);
    expect(getOpportunityDetail(t.db, id)!.closed_at).toBeNull(); // still listed by Board B

    b.set({
      items: [item({ org: 'Beta', title: 'Other', url: 'https://beta.example.com/2' })],
      errors: [],
    });
    await scan(later(2), ['board b']);
    expect(getOpportunityDetail(t.db, id)!.closed_at).toBe(later(2).toISOString());
  });

  it('the same canonical URL with an edited title stays one opportunity', async () => {
    a.set({ items: [item()], errors: [] });
    await scan(T0);
    a.set({ items: [item({ title: 'Machine Learning Intern (Summer 2027)' })], errors: [] });
    const s = await scan(later(1));
    expect(s.newItems).toBe(0);
    expect(t.db.prepare('SELECT COUNT(*) FROM opportunities').pluck().get()).toBe(1);
    expect(openItems(t.db)[0]!.title).toBe('Machine Learning Intern (Summer 2027)');
  });

  it('stores unknown types as fulltime and reports skipped items', async () => {
    a.set({
      items: [item({ opportunity_type: 'unknown' })],
      errors: [{ index: 1, externalId: 'bad', reason: 'title: Required', raw: {} }],
    });
    const s = await scan(T0, undefined, { mode: 'both', experience: 'entry' });
    expect(openItems(t.db)[0]!.opportunity_type).toBe('fulltime');
    expect(s.outcomes[0]!.skipped).toBe(1);
    expect(s.errorSummary).toContain('Board A: 1 item(s) skipped as malformed');
  });
});

describe('runScan and the search', () => {
  let t: ReturnType<typeof tempDb>;
  const a = fakeAdapter('fake-a');
  const http = createHttpClient({ fetch: async () => new Response('', { status: 404 }) });
  const scan = (at: Date, scope: SearchScope, only?: string[]) =>
    runScan(t.db, {
      http,
      trigger: 'manual',
      adapters: { 'fake-a': a.adapter },
      now: () => at,
      scope,
      only,
    });
  const interns: SearchScope = { mode: 'internships', experience: 'entry' };
  const job = item({
    external_id: 'job',
    title: 'Backend Engineer',
    opportunity_type: 'fulltime',
    url: 'https://jobs.example.com/acme/job',
  });

  beforeEach(() => {
    t = tempDb();
    migrate(t.db);
    t.db
      .prepare(
        "INSERT INTO sources (kind, name, access_method, enabled, created_at) VALUES ('fake-a', 'Board A', 'api', 1, ?)",
      )
      .run(T0.toISOString());
  });
  afterEach(() => t.cleanup());

  it('stores only what is inside the search, and keeps an already stored one up to date', async () => {
    a.set({ items: [item(), job], errors: [] });
    const both = await scan(T0, { mode: 'both', experience: 'entry' });
    expect(both.outcomes[0]).toMatchObject({ items: 2, kept: 2, inserted: 2 });
    // Now internships only: the stored job is still listed by its board, so it is not closed.
    const s = await scan(later(1), interns);
    expect(s.outcomes[0]).toMatchObject({ items: 2, kept: 1, closed: 0 });
    // A senior job is never stored.
    a.set({ items: [{ ...job, title: 'Senior Engineer', url: 'https://x.test/s' }], errors: [] });
    const senior = await scan(later(2), { mode: 'both', experience: 'mid' });
    expect(senior.outcomes[0]).toMatchObject({ items: 1, kept: 0, inserted: 0 });
  });

  it('reads a board with nothing for you once a day, or when asked for by name', async () => {
    a.set({ items: [job], errors: [] });
    expect((await scan(T0, interns)).outcomes).toHaveLength(1);
    expect((await scan(later(12), interns)).outcomes).toHaveLength(0);
    expect((await scan(later(12), interns, ['Board A'])).outcomes).toHaveLength(1);
    expect((await scan(later(37), interns)).outcomes).toHaveLength(1);
  });
});

describe('the same role on an aggregator and on the employer board', () => {
  let t: ReturnType<typeof tempDb>;
  const board = fakeAdapter('board');
  const feed = fakeAdapter('feed');
  const adapters = {
    board: board.adapter,
    feed: { ...feed.adapter, aggregator: true as const },
  };
  const http = createHttpClient({ fetch: async () => new Response('', { status: 404 }) });
  const scan = (at: Date, name: string) =>
    runScan(t.db, { http, trigger: 'manual', adapters, now: () => at, only: [name] });
  const own = 'https://jobs.ashbyhq.com/acme/1';
  const employer = item({ url: own, description: 'Six months. Python.' });
  const repeated = item({
    org: 'Acme (ACM)',
    location: 'Paris, France',
    url: own,
    description: 'Facts',
  });
  const rows = () =>
    t.db
      .prepare(
        `SELECT o.org, o.description, o.closed_at, s.name AS source FROM opportunities o
           JOIN sources s ON s.id = o.source_id ORDER BY o.id`,
      )
      .all();

  beforeEach(() => {
    t = tempDb();
    migrate(t.db);
    const insert = t.db.prepare(
      "INSERT INTO sources (kind, name, access_method, created_at) VALUES (?, ?, 'api', ?)",
    );
    insert.run('board', 'Acme', T0.toISOString());
    insert.run('feed', 'Feed', T0.toISOString());
    board.set({ items: [employer], errors: [] });
  });
  afterEach(() => t.cleanup());

  it.each([
    ['by link', repeated],
    ['by title and country', { ...repeated, url: 'https://careers.acme.test/ml' }],
  ])('is one row with the employer text, whichever comes first (%s)', async (_how, twin) => {
    feed.set({ items: [twin], errors: [] });
    const merged = [
      { org: 'Acme', description: 'Six months. Python.', closed_at: null, source: 'Acme' },
    ];
    await scan(T0, 'Feed');
    await scan(later(1), 'Acme');
    expect(rows()).toEqual(merged);
    expect((await scan(later(2), 'Feed')).newItems).toBe(0);
    expect(rows()).toEqual(merged);
  });

  it('an internship and a regular job with the same title and city stay apart', async () => {
    const intern = item({ title: 'ML Researcher', url: 'https://a.test/intern' });
    const job = item({
      title: 'ML Researcher',
      url: 'https://a.test/job',
      opportunity_type: 'fulltime',
    });
    const types = () =>
      t.db.prepare('SELECT url, opportunity_type AS type FROM opportunities ORDER BY url').all();
    board.set({ items: [intern, job], errors: [] });
    await scan(T0, 'Acme');
    await scan(later(1), 'Acme');
    expect(types()).toEqual([{ url: 'https://a.test/intern', type: 'internship' }]);

    const both = { mode: 'both' as const, experience: 'entry' as const };
    await runScan(t.db, {
      http,
      trigger: 'manual',
      adapters,
      now: () => later(2),
      only: ['Acme'],
      scope: both,
    });
    expect(types()).toEqual([
      { url: 'https://a.test/intern', type: 'internship' },
      { url: 'https://a.test/job', type: 'fulltime' },
    ]);
  });

  it('another role or another country stays its own row', async () => {
    feed.set({
      items: [
        { ...repeated, title: 'Data Intern', url: 'https://x.test/1' },
        { ...repeated, location: 'Berlin, Germany', url: 'https://x.test/2' },
      ],
      errors: [],
    });
    await scan(T0, 'Acme');
    await scan(later(1), 'Feed');
    expect(rows()).toHaveLength(3);
  });

  it('closes what the feed still repeats but the employer took down', async () => {
    const gone = { ...repeated, title: 'Old Intern', url: 'https://jobs.ashbyhq.com/acme/old' };
    const elsewhere = { ...repeated, title: 'Other', url: 'https://jobs.ashbyhq.com/beta/9' };
    feed.set({ items: [gone, elsewhere], errors: [] });
    await scan(T0, 'Feed');
    const s = await scan(later(1), 'Acme');
    expect(s.outcomes[0]!.closed).toBe(1);
    const open = t.db
      .prepare('SELECT title FROM opportunities WHERE closed_at IS NULL ORDER BY title')
      .pluck()
      .all();
    expect(open).toEqual(['ML Intern', 'Other']);
  });
});

describe('runScan with the real Ashby adapter and a recorded fixture', () => {
  it('stores every job and is idempotent', async () => {
    const t = tempDb();
    try {
      migrate(t.db);
      syncSeedSources(t.db, parseSeedSources(seedsRaw), T0);
      const fixture = readFileSync(
        join(__dirname, '../fixtures/ashby/mistral-ai-job-board.json'),
        'utf8',
      );
      const fetchFn: FetchFn = async (url) =>
        url.endsWith('/mistral.ai') ? new Response(fixture) : new Response('', { status: 404 });
      const http = createHttpClient({ fetch: fetchFn, now: () => 0, sleep: async () => {} });
      const run = (mode: SearchScope['mode'] = 'both') =>
        runScan(t.db, {
          scope: { mode, experience: 'senior' },
          http,
          trigger: 'cli',
          only: ['Mistral AI'],
          now: () => T0,
          adapters: { ashby: ashbyAdapter as Adapter },
        });
      // Looking for internships only, the regular job is not stored.
      expect((await run('internships')).outcomes[0]).toMatchObject({ items: 3, kept: 2 });
      expect((await run()).newItems).toBe(1);
      expect((await run()).newItems).toBe(0);
      const types = openItems(t.db)
        .map((i) => i.opportunity_type)
        .sort();
      expect(types).toEqual(['fulltime', 'internship', 'internship']);
    } finally {
      t.cleanup();
    }
  });
});
