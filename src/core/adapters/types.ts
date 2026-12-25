// Adapter contract: every source turns its payload into validated RawItems. A bad item never
// throws; it is skipped and reported in `errors` so the runner can log it (SPEC section 12).
import { z } from 'zod';
import type { HttpClient } from '../http/client';
import type { SearchMode } from '../scope';
import type { SourceKeys } from '../settings/schema';

export const remoteTypeSchema = z.enum(['remote', 'hybrid', 'onsite', 'unknown']);
export type RemoteType = z.output<typeof remoteTypeSchema>;

/** Wider than the DB enum: adapters may not know; the runner decides what to store. */
export const opportunityTypeGuessSchema = z.enum([
  'internship',
  'pfe',
  'junior',
  'fulltime',
  'program',
  'unknown',
]);
export type OpportunityTypeGuess = z.output<typeof opportunityTypeGuessSchema>;

export const languageSchema = z.enum(['en', 'fr', 'other', 'unknown']);
export type Language = z.output<typeof languageSchema>;

const httpUrl = z.url().refine((u) => /^https?:/i.test(u), 'must be an http(s) URL');

/** One posting as produced by an adapter, before dedupe and scoring. */
export const rawItemSchema = z.strictObject({
  /** Source-specific id (Ashby job id, Arbeitnow slug, ...). */
  external_id: z.string().min(1),
  org: z.string().trim().min(1),
  title: z.string().trim().min(1),
  location: z.string().trim().min(1).nullable(),
  remote_type: remoteTypeSchema,
  url: httpUrl,
  apply_url: httpUrl.nullable(),
  /** Plain text. The original HTML stays in `raw`. */
  description: z.string().nullable(),
  posted_at: z.iso.datetime().nullable(),
  /** The sentence that mentions a deadline, verbatim; parsed into a date later (M5). */
  deadline_text: z.string().nullable(),
  opportunity_type: opportunityTypeGuessSchema,
  language: languageSchema,
  /** The source's original JSON for this item. */
  raw: z.unknown(),
});
export type RawItem = z.output<typeof rawItemSchema>;

export interface ItemError {
  /** Position in the source payload. */
  index: number;
  externalId: string | null;
  reason: string;
  raw: unknown;
}

export interface AdapterResult {
  items: RawItem[];
  errors: ItemError[];
}

/** A configured source as the adapters see it (from seeds/sources.json or, later, the DB). */
export interface AdapterSource {
  name: string;
  kind: string;
  url: string | null;
  config: unknown;
}

export interface AdapterContext {
  http: HttpClient;
  /** The user's API keys (Settings), for adapters that declare `needsKey`. */
  keys?: SourceKeys;
  /** What the user looks for and from where, for sources that can be asked. */
  search?: { mode: SearchMode; homeCountry: string };
  /** Whether a posting is inside the search: only those need their full text fetched. */
  wanted?: (item: Pick<RawItem, 'title' | 'opportunity_type'>) => boolean;
  /** This source was never read before: nothing of it is stored yet. */
  firstRead?: boolean;
  /** The stored description of a posting not updated since Radar last saw it, or null. */
  stored?: (url: string, updatedAt: string | null) => string | null;
}

export interface Adapter<C = unknown> {
  kind: string;
  /** The API key this adapter cannot work without; its sources are not scanned until it is set. */
  needsKey?: keyof SourceKeys;
  /** A quota-limited API: a source that succeeded less than this many hours ago is not re-scanned. */
  minHoursBetweenScans?: number;
  /**
   * Repeats postings from employers' own boards. The employer's version wins: where both list a
   * role it is one row with the employer's text and link.
   */
  aggregator?: true;
  /** Validates `source.config` before anything is fetched. */
  configSchema: z.ZodType<C>;
  /** Fetches and parses. Throws only when the source as a whole fails (network, bad payload). */
  fetchItems(source: AdapterSource, ctx: AdapterContext): Promise<AdapterResult>;
}

function safeId<T>(idOf: (raw: T) => string | null, raw: T): string | null {
  try {
    return idOf(raw);
  } catch {
    return null;
  }
}

/** The search's question about a posting, for parsers that skip the text of unwanted ones. */
export type Wanted = NonNullable<AdapterContext['wanted']>;

/** Builds a result from per-item parse attempts; anything thrown or invalid becomes an error. */
export function collect<T>(
  rawItems: readonly T[],
  toItem: (raw: T, index: number) => unknown,
  idOf: (raw: T) => string | null,
): AdapterResult {
  const items: RawItem[] = [];
  const errors: ItemError[] = [];
  rawItems.forEach((raw, index) => {
    const externalId = safeId(idOf, raw);
    try {
      const candidate = toItem(raw, index);
      if (candidate === null) return; // intentionally skipped (e.g. unlisted, filtered by config)
      const parsed = rawItemSchema.safeParse(candidate);
      if (parsed.success) items.push(parsed.data);
      else errors.push({ index, externalId, reason: z.prettifyError(parsed.error), raw });
    } catch (err) {
      errors.push({
        index,
        externalId,
        reason: err instanceof Error ? err.message : String(err),
        raw,
      });
    }
  });
  return { items, errors };
}
