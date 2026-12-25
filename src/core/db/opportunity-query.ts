// One page of the Opportunities list, filtered, grouped and sorted by the database. The app asks
// for 50 rows at a time, so the window never holds the whole table. Reads only the
// opportunities_list covering index (migration 18); a search goes through the descriptions first.
import type Database from 'better-sqlite3-multiple-ciphers';
import { z } from 'zod';
import { searchOpportunityIds } from './opportunities';
import { opportunityListItemSchema } from './schemas';

export const PAGE_SIZE = 50;
export const CLOSING_SOON_DAYS = 14;

export const VIEW_IDS = ['foryou', 'strong', 'starred', 'hidden'] as const;
export type ViewId = (typeof VIEW_IDS)[number];
export const SORT_IDS = ['score', 'deadline', 'newest'] as const;
export type SortId = (typeof SORT_IDS)[number];

export const opportunityQuerySchema = z.strictObject({
  view: z.enum(VIEW_IDS),
  /** A country name from the places table. */
  country: z.string().trim().min(1).max(80).nullable().default(null),
  remoteOnly: z.boolean().default(false),
  closingSoon: z.boolean().default(false),
  /** First seen after this instant. */
  newSince: z.iso.datetime().nullable().default(null),
  /** Exactly these postings (opened from a new-match alert). */
  ids: z.array(z.int().positive()).max(5000).nullable().default(null),
  search: z.string().max(200).default(''),
  sort: z.enum(SORT_IDS).default('score'),
  limit: z.int().min(1).max(1000).default(PAGE_SIZE),
});
export type OpportunityQuery = z.input<typeof opportunityQuerySchema>;

const pageItemSchema = opportunityListItemSchema.extend({
  /** Every posting this row stands for (the same role in several places), itself included. */
  ids: z.string().transform((s) => s.split(',').map(Number)),
});
export type OpportunityPageItem = z.output<typeof pageItemSchema>;

export interface OpportunityPage {
  items: OpportunityPageItem[];
  /** Rows in this view with these filters. */
  total: number;
  /** Rows per view with these filters. */
  counts: Record<ViewId, number>;
  /** Countries in this view (ignoring the country filter), most roles first. */
  countries: { name: string; count: number }[];
  /** Everything open, whatever the view and filters; 0 means nothing was scanned yet. */
  stored: number;
  hasSample: boolean;
}

const IN_VIEW: Record<ViewId, string> = {
  foryou: `(o.verdict IS NULL OR o.verdict <> 'skip')`,
  strong: `o.verdict = 'apply'`,
  starred: 'o.starred = 1',
  hidden: `o.verdict = 'skip'`,
};
const ORDER: Record<SortId, string> = {
  score: 'score DESC, deadline_at IS NULL, deadline_at, first_seen_at DESC, id',
  deadline: 'deadline_at IS NULL, deadline_at, score DESC, id',
  newest: 'first_seen_at DESC, score DESC, id',
};
const GROUP = `COALESCE(o.group_key, 'id:' || o.id)`;
const OPEN = 'o.dismissed_at IS NULL AND o.closed_at IS NULL';
const FROM = 'FROM opportunities o INDEXED BY opportunities_list';

export function queryOpportunities(
  db: Database.Database,
  query: OpportunityQuery,
  now: Date,
): OpportunityPage {
  const q = opportunityQuerySchema.parse(query);
  const where = [OPEN];
  const params: Record<string, unknown> = {};
  if (q.remoteOnly) where.push(`o.remote_type = 'remote'`);
  if (q.closingSoon) {
    where.push('o.deadline_at >= @now AND o.deadline_at <= @soon');
    params['now'] = now.toISOString();
    params['soon'] = new Date(now.getTime() + CLOSING_SOON_DAYS * 86_400_000).toISOString();
  }
  if (q.newSince) {
    where.push('o.first_seen_at > @newSince');
    params['newSince'] = q.newSince;
  }
  if (q.ids) {
    where.push('o.id IN (SELECT value FROM json_each(@ids))');
    params['ids'] = JSON.stringify(q.ids);
  }
  if (q.search.trim()) {
    where.push('o.id IN (SELECT value FROM json_each(@found))');
    params['found'] = JSON.stringify(searchOpportunityIds(db, q.search));
  }
  const anyCountry = where.join(' AND ');
  if (q.country) {
    where.push(`instr(o.countries, @country) > 0`);
    params['country'] = `|${q.country}|`;
  }
  const filtered = where.join(' AND ');

  const counts = db
    .prepare(
      `SELECT ${VIEW_IDS.map(
        (v) => `COUNT(DISTINCT CASE WHEN ${IN_VIEW[v]} THEN ${GROUP} END) AS ${v}`,
      ).join(', ')} ${FROM} WHERE ${filtered}`,
    )
    .get(params) as Record<ViewId, number>;

  const { country: _country, ...noCountry } = params;
  const byCountry = new Map<string, number>();
  for (const r of db
    .prepare(
      `SELECT o.countries AS c, COUNT(DISTINCT ${GROUP}) AS n ${FROM}
        WHERE ${anyCountry} AND ${IN_VIEW[q.view]} AND o.countries IS NOT NULL GROUP BY o.countries`,
    )
    .all(noCountry) as { c: string; n: number }[]) {
    for (const name of r.c.split('|').filter(Boolean)) {
      byCountry.set(name, (byCountry.get(name) ?? 0) + r.n);
    }
  }

  // The row shown for a group: the starred one, else the best score, else the newest.
  const items = db
    .prepare(
      `WITH found AS MATERIALIZED (
         SELECT o.id, o.org, o.title, o.location, o.remote_type, o.opportunity_type, o.url,
                o.apply_url, o.posted_at, o.deadline_at, o.deadline_status, o.score, o.verdict,
                o.score_summary AS summary, o.starred, o.first_seen_at, o.source_id,
                ROW_NUMBER() OVER (PARTITION BY ${GROUP}
                  ORDER BY o.starred DESC, o.score DESC, o.first_seen_at DESC, o.id) AS place,
                group_concat(o.id) OVER (PARTITION BY ${GROUP}) AS ids
           ${FROM} WHERE ${filtered} AND ${IN_VIEW[q.view]}),
       page AS (SELECT * FROM found WHERE place = 1 ORDER BY ${ORDER[q.sort]} LIMIT @limit)
       SELECT page.*, s.name AS source_name, s.kind AS source_kind,
              s.access_method AS source_access_method,
              (SELECT COUNT(*) FROM opportunity_sources os WHERE os.opportunity_id = page.id)
                AS source_count
         FROM page JOIN sources s ON s.id = page.source_id ORDER BY ${ORDER[q.sort]}`,
    )
    .all({ ...params, limit: q.limit })
    .map((r) => pageItemSchema.parse(r));

  const one = (sql: string) => db.prepare(sql).pluck().get() as number;
  return {
    items,
    total: counts[q.view],
    counts,
    countries: [...byCountry]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    stored: one(`SELECT COUNT(*) ${FROM} WHERE ${OPEN}`),
    hasSample:
      one(
        `SELECT EXISTS (SELECT 1 FROM opportunities o JOIN sources s ON s.id = o.source_id
                         WHERE s.kind = 'sample')`,
      ) === 1,
  };
}
