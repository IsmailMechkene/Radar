// Scan orchestration (M3): fetch each enabled source through its adapter, store items with
// dedupe, track first/last seen, close postings that disappeared, and log the run.
// Network calls happen outside transactions; each source's writes are one transaction.
import type Database from 'better-sqlite3-multiple-ciphers';
import { ADAPTERS } from './adapters/registry';
import type { Adapter, AdapterContext, AdapterResult, RawItem } from './adapters/types';
import { storeOpportunity } from './db/opportunities';
import { finishRun, startRun, type RunTrigger } from './db/runs';
import { sourceRowSchema, type OpportunityInput, type SourceRow } from './db/schemas';
import { canonicalUrl, dedupeKey } from './dedupe';
import { derivedColumns } from './derived';
import type { HttpClient } from './http/client';
import { outOfScope, STUDENT_TYPES, type SearchScope } from './scope';
import {
  DEFAULT_SETTINGS,
  hasSourceKey,
  NO_SOURCE_KEYS,
  settingsSchema,
  sourceKeysSchema,
  type Settings,
  type SourceKeys,
} from './settings/schema';

/** Hours between two reads of a board that had nothing inside the search. */
const IDLE_HOURS = 24;

export interface SourceOutcome {
  sourceId: number;
  name: string;
  ok: boolean;
  /** Postings the source lists. */
  items: number;
  /** Those inside the search (see scope.ts); the others are not stored. */
  kept: number;
  inserted: number;
  updated: number;
  /** Opportunities marked closed because this source no longer lists them. */
  closed: number;
  /** Items the adapter skipped as malformed. */
  skipped: number;
  error: string | null;
}

export interface ScanSummary {
  runId: number;
  outcomes: SourceOutcome[];
  sourcesOk: number;
  sourcesFailed: number;
  newItems: number;
  errorSummary: string | null;
}

export interface ScanOptions {
  http: HttpClient;
  trigger: RunTrigger;
  /** Limit to these source names (case-insensitive); default all enabled sources. */
  only?: readonly string[];
  now?: () => Date;
  /** Injectable for tests; defaults to the registry. */
  adapters?: Readonly<Record<string, Adapter>>;
  /** Called after each source, e.g. to report progress. */
  onSource?: (outcome: SourceOutcome, done: number, total: number) => void;
  /** The user's API keys; default: the `sourceKeys` setting. */
  keys?: SourceKeys;
  /** Internships, jobs or both; default: the settings. */
  scope?: SearchScope;
  /** Checked before each source; true ends the scan early (Radar was locked). */
  shouldStop?: () => boolean;
}

/** The `sourceKeys` setting; none on a database whose settings are not seeded yet. */
export function storedSourceKeys(db: Database.Database): SourceKeys {
  const row = db.prepare("SELECT value_json FROM settings WHERE key = 'sourceKeys'").get() as
    { value_json: string } | undefined;
  if (!row) return NO_SOURCE_KEYS;
  const parsed = sourceKeysSchema.safeParse(JSON.parse(row.value_json));
  return parsed.success ? parsed.data : NO_SOURCE_KEYS;
}

/**
 * Enabled sources that have an adapter (pending, sample and unknown kinds are not scanned). A
 * source whose adapter needs an API key the user has not entered is left out, not failed.
 */
export function scannableSources(
  db: Database.Database,
  adapters: Readonly<Record<string, Adapter>> = ADAPTERS,
  only?: readonly string[],
  keys: SourceKeys = storedSourceKeys(db),
): SourceRow[] {
  const wanted = only?.map((n) => n.trim().toLowerCase());
  const keyed = (kind: string) => {
    const needs = adapters[kind]!.needsKey;
    return !needs || hasSourceKey(keys, needs);
  };
  return db
    .prepare('SELECT * FROM sources WHERE enabled = 1 AND paused = 0 ORDER BY id')
    .all()
    .map((r) => sourceRowSchema.parse(r))
    .filter((s) => s.kind in adapters && keyed(s.kind))
    .filter((s) => !wanted || wanted.includes(s.name.toLowerCase()));
}

/**
 * Adapters may not know the type ('unknown'); the database has no such value. No student or
 * program signal on a company board means a regular job, so it is stored as 'fulltime'.
 */
function toInput(item: RawItem, sourceId: number): OpportunityInput {
  const url = canonicalUrl(item.url);
  return {
    dedupe_key: dedupeKey(item),
    source_id: sourceId,
    org: item.org,
    title: item.title,
    location: item.location,
    remote_type: item.remote_type,
    opportunity_type: item.opportunity_type === 'unknown' ? 'fulltime' : item.opportunity_type,
    language: item.language,
    url,
    apply_url: item.apply_url,
    description: item.description,
    posted_at: item.posted_at,
    deadline_text: item.deadline_text,
  };
}

/** The user's search; internships on a database whose settings are not seeded yet. */
function storedSearch(db: Database.Database): SearchScope & { homeCountry: string } {
  const read = db.prepare('SELECT value_json FROM settings WHERE key = ?').pluck();
  const value = <K extends 'searchMode' | 'experience' | 'homeCountry'>(key: K): Settings[K] => {
    const json = read.get(key) as string | undefined;
    if (json === undefined) return DEFAULT_SETTINGS[key];
    return settingsSchema.shape[key].parse(JSON.parse(json)) as Settings[K];
  };
  return {
    mode: value('searchMode'),
    experience: value('experience'),
    homeCountry: value('homeCountry'),
  };
}

interface Known {
  id: number;
  dedupe_key: string;
  opportunity_type: OpportunityInput['opportunity_type'];
  countries: string | null;
  /** Kind of the source whose version is stored. */
  kind: string;
}
const KNOWN = 'o.id, o.dedupe_key, o.opportunity_type, o.countries, s.kind';

/** True when two "|France|Germany|" lists overlap, or one place is not recognised. */
function shareCountry(a: string | null, b: string | null): boolean {
  if (!a || !b) return true;
  return a.split('|').some((name) => name && b.includes(`|${name}|`));
}

/**
 * Closes postings an aggregator still repeats although the employer's own board, read in this
 * scan, no longer lists them. Only where that board's links have the same form, so a board that
 * publishes on its own domain closes nothing.
 */
function closeDelisted(db: Database.Database, sourceId: number, at: Date): number {
  const listed = db
    .prepare('SELECT url FROM opportunity_sources WHERE source_id = ? ORDER BY last_seen_at DESC')
    .pluck()
    .get(sourceId) as string | undefined;
  const board = listed && BOARD_LINK.exec(listed)?.[0];
  if (!board) return 0;
  return db
    .prepare(
      `UPDATE opportunities SET closed_at = @at
        WHERE closed_at IS NULL AND source_id <> @source
          AND id IN (SELECT opportunity_id FROM opportunity_sources
                      WHERE substr(url, 1, length(@board)) = @board)
          AND id NOT IN (SELECT opportunity_id FROM opportunity_sources WHERE source_id = @source)`,
    )
    .run({ at: at.toISOString(), source: sourceId, board }).changes;
}
const BOARD_LINK =
  /^https:\/\/(?:jobs\.ashbyhq\.com|jobs(?:\.eu)?\.lever\.co|(?:job-)?boards\.greenhouse\.io)\/[^/]+\//;

/** Writes one source's successful result. Returns counts. */
function storeResult(
  db: Database.Database,
  source: SourceRow,
  result: AdapterResult,
  scope: SearchScope,
  adapters: Readonly<Record<string, Adapter>>,
  at: Date,
): Pick<SourceOutcome, 'kept' | 'inserted' | 'updated' | 'closed'> {
  const iso = at.toISOString();
  return db
    .transaction(() => {
      let kept = 0;
      let inserted = 0;
      let updated = 0;
      // The same posting can come back under another dedupe key (title edited); the canonical URL
      // already linked to an opportunity wins.
      const byUrl = db.prepare(
        `SELECT ${KNOWN} FROM opportunity_sources os JOIN opportunities o ON o.id = os.opportunity_id
         JOIN sources s ON s.id = o.source_id
        WHERE os.url = ? LIMIT 1`,
      );
      const sameRole = db.prepare(
        `SELECT ${KNOWN} FROM opportunities o JOIN sources s ON s.id = o.source_id
        WHERE o.group_key = ? AND o.closed_at IS NULL AND o.source_id <> ?`,
      );
      const link = db.prepare(
        `INSERT INTO opportunity_sources (opportunity_id, source_id, url, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (opportunity_id, source_id, url) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
      );
      const takeOver = db.prepare('UPDATE opportunities SET source_id = ? WHERE id = ?');
      const repeats = adapters[source.kind]?.aggregator === true;
      const fromEmployer = (k: Known) => adapters[k.kind]?.aggregator !== true;
      const stored = db
        .prepare('SELECT opportunity_type FROM opportunities WHERE dedupe_key = ?')
        .pluck();
      for (const item of result.items) {
        const input = toInput(item, source.id);
        let known = byUrl.get(input.url) as Known | undefined;
        // Some employers give an internship and the regular job the same title and city: two
        // postings, so the second one gets a key of its own.
        const student = STUDENT_TYPES.has(input.opportunity_type);
        const twin = stored.get(input.dedupe_key) as string | undefined;
        if (!known && twin !== undefined && STUDENT_TYPES.has(twin) !== student) {
          input.dedupe_key += student ? '|internship' : '|job';
        }
        if (!known && stored.get(input.dedupe_key) === undefined) {
          // The same role on an aggregator and on the employer's board is one row.
          const { group_key, countries } = derivedColumns({
            ...item,
            opportunity_type: input.opportunity_type,
          });
          known = (sameRole.all(group_key, source.id) as Known[]).find(
            (k) => fromEmployer(k) === repeats && shareCountry(k.countries, countries),
          );
        }
        if (known) {
          input.dedupe_key = known.dedupe_key;
          if (item.opportunity_type === 'unknown') input.opportunity_type = known.opportunity_type;
        }
        // Outside the search: not stored. One already stored (starred, in the pipeline) is kept
        // up to date, so it does not look closed.
        if (!outOfScope(input, scope)) kept += 1;
        else if (!known && stored.get(input.dedupe_key) === undefined) continue;
        if (known && repeats && fromEmployer(known)) {
          link.run(known.id, source.id, input.url, iso, iso);
          updated += 1;
          continue;
        }
        const r = storeOpportunity(db, input, at);
        if (known && !repeats && !fromEmployer(known)) takeOver.run(source.id, known.id);
        if (r.inserted) inserted += 1;
        else updated += 1;
      }

      db.prepare(
        `UPDATE sources SET last_ok_at = ?, last_error = NULL, consecutive_empty = ?, last_kept = ?
        WHERE id = ?`,
      ).run(iso, result.items.length === 0 ? source.consecutive_empty + 1 : 0, kept, source.id);

      // Close what disappeared, but never on an empty answer (a broken source must not close
      // everything). An opportunity closes only when every source linking it has been scanned
      // successfully since it was last seen there.
      let closed = 0;
      if (result.items.length > 0) {
        closed = db
          .prepare(
            `UPDATE opportunities SET closed_at = @at
            WHERE closed_at IS NULL
              AND id IN (SELECT opportunity_id FROM opportunity_sources WHERE source_id = @source)
              AND NOT EXISTS (
                SELECT 1 FROM opportunity_sources os JOIN sources s ON s.id = os.source_id
                 WHERE os.opportunity_id = opportunities.id
                   AND (s.last_ok_at IS NULL OR os.last_seen_at >= s.last_ok_at))`,
          )
          .run({ at: iso, source: source.id }).changes;
      }
      return { kept, inserted, updated, closed };
    })
    .immediate();
}

/** The description already stored for a posting not edited since Radar last saw it. */
function storedText(db: Database.Database): NonNullable<AdapterContext['stored']> {
  const find = db.prepare(
    `SELECT o.description, os.last_seen_at FROM opportunity_sources os
       JOIN opportunities o ON o.id = os.opportunity_id
      WHERE os.url = ? AND o.description IS NOT NULL LIMIT 1`,
  );
  return (url, updatedAt) => {
    const row = find.get(canonicalUrl(url)) as
      { description: string; last_seen_at: string } | undefined;
    return row && updatedAt && updatedAt <= row.last_seen_at ? row.description : null;
  };
}

/** Source config as stored, minus bookkeeping keys such as `_note` (adapters validate strictly). */
function adapterConfig(configJson: string): Record<string, unknown> {
  const parsed = JSON.parse(configJson) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => !k.startsWith('_')));
}

function oneLine(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split('\n')[0]!.slice(0, 300);
}

/** Runs one scan over the selected sources and records it in `runs`. Never throws per source. */
export async function runScan(db: Database.Database, opts: ScanOptions): Promise<ScanSummary> {
  const now = opts.now ?? (() => new Date());
  const adapters = opts.adapters ?? ADAPTERS;
  const keys = opts.keys ?? storedSourceKeys(db);
  const startedAt = now().getTime();
  // Quota-limited APIs are read at most once per their adapter's interval (half an hour of
  // slack, so a daily source is not pushed to the scan after).
  const rested = (s: SourceRow) => {
    const quota = adapters[s.kind]!.minHoursBetweenScans;
    // A board that had nothing for you last time is read once a day, unless asked for by name.
    const idle = s.last_kept === 0 && !opts.only ? IDLE_HOURS : 0;
    const hours = Math.max(quota ?? 0, idle);
    if (!hours || !s.last_ok_at) return true;
    const due = startedAt - new Date(s.last_ok_at).getTime() >= (hours - 0.5) * 3_600_000;
    if (!due && quota)
      console.log(`[scan] ${s.name}: read less than ${quota} h ago, not read again yet`);
    return due;
  };
  const sources = scannableSources(db, adapters, opts.only, keys).filter(rested);
  const runId = startRun(db, opts.trigger, now());
  const outcomes: SourceOutcome[] = [];
  const search = storedSearch(db);
  const scope = opts.scope ?? search;

  const scan = async (source: SourceRow): Promise<void> => {
    const base = { sourceId: source.id, name: source.name };
    let outcome: SourceOutcome;
    try {
      const result = await adapters[source.kind]!.fetchItems(
        {
          name: source.name,
          kind: source.kind,
          url: source.url,
          config: adapterConfig(source.config_json),
        },
        {
          http: opts.http,
          keys,
          search: { mode: scope.mode, homeCountry: search.homeCountry },
          wanted: (i) => !outOfScope(i, scope),
          stored: storedText(db),
          firstRead: source.last_ok_at === null,
        },
      );
      const counts = storeResult(db, source, result, scope, adapters, now());
      outcome = {
        ...base,
        ok: true,
        items: result.items.length,
        skipped: result.errors.length,
        error: null,
        ...counts,
      };
      for (const e of result.errors) {
        console.warn(`[scan] ${source.name}: skipped item #${e.index}: ${oneLine(e.reason)}`);
      }
    } catch (err) {
      const message = oneLine(err);
      db.prepare('UPDATE sources SET last_error = ? WHERE id = ?').run(message, source.id);
      console.error(`[scan] ${source.name} failed: ${message}`);
      outcome = {
        ...base,
        ok: false,
        items: 0,
        kept: 0,
        inserted: 0,
        updated: 0,
        closed: 0,
        skipped: 0,
        error: message,
      };
    }
    outcomes.push(outcome);
    opts.onSource?.(outcome, outcomes.length, sources.length);
  };
  // Each platform is one host that takes a request a second, so waiting on one must not hold up
  // the others: they are read side by side, each one's boards in order.
  const lanes = new Map<string, SourceRow[]>();
  for (const s of sources) lanes.set(s.kind, [...(lanes.get(s.kind) ?? []), s]);
  await Promise.all(
    [...lanes.values()].map(async (lane) => {
      for (const source of lane) {
        if (opts.shouldStop?.()) return;
        await scan(source);
      }
    }),
  );
  for (const o of outcomes) {
    if (o.ok && o.kept > 0) o.closed += closeDelisted(db, o.sourceId, now());
  }
  const stopped = sources.length - outcomes.length;
  const order = new Map(sources.map((s, i) => [s.id, i]));
  outcomes.sort((a, b) => order.get(a.sourceId)! - order.get(b.sourceId)!);

  const problems = outcomes.flatMap((o) => [
    ...(o.error ? [`${o.name}: ${o.error}`] : []),
    ...(o.skipped ? [`${o.name}: ${o.skipped} item(s) skipped as malformed`] : []),
    ...(o.ok && o.items === 0 ? [`${o.name}: returned no items`] : []),
  ]);
  if (stopped) problems.push(`Stopped early: ${stopped} source(s) not scanned`);
  const summary: ScanSummary = {
    runId,
    outcomes,
    sourcesOk: outcomes.filter((o) => o.ok).length,
    sourcesFailed: outcomes.filter((o) => !o.ok).length,
    newItems: outcomes.reduce((n, o) => n + o.inserted, 0),
    errorSummary: problems.length ? problems.join('\n') : null,
  };
  finishRun(db, runId, summary, now());
  return summary;
}
