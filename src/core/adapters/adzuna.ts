// Adzuna job search API (developer.adzuna.com). Needs the user's own free key (Settings); its
// terms allow personal research and ask to credit Adzuna, so each posting links to adzuna.
// Keyword searches per country ("stage data", "machine learning intern"): the one source that is
// queried instead of read whole. Descriptions are snippets only. Quota on a free key: 25 calls a
// minute, 250 a day, 1000 a week, 2500 a month, hence one call per search, a slow pace and at
// most one scan a day (minHoursBetweenScans).
import { z } from 'zod';
import { hasSourceKey } from '../settings/schema';
import {
  findDeadlineSentence,
  guessLanguage,
  guessOpportunityType,
  htmlToText,
  normalizeRemoteType,
  toUtcIso,
} from './normalize';
import { collect, type Adapter, type AdapterResult, type AdapterSource } from './types';

export const ADZUNA_API = 'https://api.adzuna.com/v1/api/jobs';

/** Countries Adzuna serves, with the name appended to locations so the country table reads them. */
export const ADZUNA_COUNTRIES = {
  at: 'Austria',
  au: 'Australia',
  be: 'Belgium',
  br: 'Brazil',
  ca: 'Canada',
  ch: 'Switzerland',
  de: 'Germany',
  es: 'Spain',
  fr: 'France',
  gb: 'United Kingdom',
  in: 'India',
  it: 'Italy',
  mx: 'Mexico',
  nl: 'Netherlands',
  nz: 'New Zealand',
  pl: 'Poland',
  sg: 'Singapore',
  us: 'United States',
  za: 'South Africa',
} as const;
type Country = keyof typeof ADZUNA_COUNTRIES;
const countrySchema = z.enum(Object.keys(ADZUNA_COUNTRIES) as [Country, ...Country[]]);

export const adzunaConfigSchema = z.strictObject({
  /** One API call each: keywords in that country's language. Keep the list short (quota). */
  searches: z
    .array(z.strictObject({ country: countrySchema, what: z.string().trim().min(2).max(100) }))
    .min(1)
    .max(40),
  /** Only postings this recent. */
  maxDaysOld: z.int().min(1).max(90).default(30),
  resultsPerPage: z.int().min(1).max(50).default(50),
});
export type AdzunaConfig = z.output<typeof adzunaConfigSchema>;
export type AdzunaSearch = AdzunaConfig['searches'][number];

export function adzunaSearchUrl(
  search: AdzunaSearch,
  config: AdzunaConfig,
  key: { appId: string; appKey: string },
): string {
  const u = new URL(`${ADZUNA_API}/${search.country}/search/1`);
  u.searchParams.set('app_id', key.appId);
  u.searchParams.set('app_key', key.appKey);
  u.searchParams.set('results_per_page', String(config.resultsPerPage));
  u.searchParams.set('what', search.what);
  u.searchParams.set('max_days_old', String(config.maxDaysOld));
  u.searchParams.set('sort_by', 'date');
  u.searchParams.set('content-type', 'application/json');
  return u.toString();
}

const pageSchema = z.object({ results: z.array(z.unknown()) });

const jobSchema = z.object({
  id: z.union([z.string().min(1), z.number()]),
  title: z.string(),
  description: z.string().nullish(),
  created: z.string().nullish(),
  redirect_url: z.string(),
  company: z.object({ display_name: z.string().nullish() }).nullish(),
  location: z.object({ display_name: z.string().nullish() }).nullish(),
  category: z.object({ label: z.string().nullish() }).nullish(),
  contract_type: z.string().nullish(),
  contract_time: z.string().nullish(),
});

/** Pure parser for one search's answer (tests use fixtures). */
export function parseAdzuna(payload: unknown, country: Country): AdapterResult {
  const { results } = pageSchema.parse(payload);
  return collect(
    results,
    (raw) => {
      const job = jobSchema.parse(raw);
      // Titles and snippets carry <strong> around the matched keywords.
      const title = htmlToText(job.title).trim();
      const description = job.description ? htmlToText(job.description) : null;
      const place = job.location?.display_name?.trim();
      const location = place ? `${place}, ${ADZUNA_COUNTRIES[country]}` : ADZUNA_COUNTRIES[country];
      return {
        external_id: `${country}-${String(job.id)}`,
        org: job.company?.display_name?.trim() || 'Company not named',
        title,
        location,
        remote_type: normalizeRemoteType({ text: `${title} ${place ?? ''}` }),
        url: job.redirect_url,
        apply_url: job.redirect_url,
        description,
        posted_at: toUtcIso(job.created),
        deadline_text: findDeadlineSentence(description),
        opportunity_type: guessOpportunityType({
          title,
          labels: [job.contract_type, job.contract_time, job.category?.label].filter(
            (l): l is string => !!l,
          ),
        }),
        language: guessLanguage(`${title}\n${description ?? ''}`),
        raw,
      };
    },
    (raw) => {
      const id = (raw as { id?: unknown } | null)?.id;
      return typeof id === 'string' || typeof id === 'number' ? String(id) : null;
    },
  );
}

/** 25 calls a minute on a free key. */
const MIN_INTERVAL_MS = 2500;

export const adzunaAdapter: Adapter<AdzunaConfig> = {
  kind: 'adzuna',
  aggregator: true,
  needsKey: 'adzuna',
  minHoursBetweenScans: 24,
  configSchema: adzunaConfigSchema,
  async fetchItems(source: AdapterSource, { http, keys }) {
    const config = adzunaConfigSchema.parse(source.config);
    if (!keys || !hasSourceKey(keys, 'adzuna')) {
      throw new Error('Adzuna needs your free API key: add it in Settings > Job search APIs');
    }
    const result: AdapterResult = { items: [], errors: [] };
    const seen = new Set<string>();
    for (const [n, search] of config.searches.entries()) {
      const payload = await http.getJson(adzunaSearchUrl(search, config, keys.adzuna), {
        keyed: true,
        minIntervalMs: MIN_INTERVAL_MS,
      });
      const parsed = parseAdzuna(payload, search.country);
      // The same posting answers several searches.
      for (const item of parsed.items) {
        if (seen.has(item.external_id)) continue;
        seen.add(item.external_id);
        result.items.push(item);
      }
      result.errors.push(...parsed.errors.map((e) => ({ ...e, index: e.index + n * 1000 })));
    }
    return result;
  },
};
