// Himalayas remote jobs API (himalayas.app/api): free, no key, robots.txt allows
// /jobs/api/*page=. Its rules: credit Himalayas with a visible link (the source name and the
// posting's url) and send every application through `applicationLink`. The one source asked for
// your country: it answers with remote roles that hire there or anywhere.
import { z } from 'zod';
import { fold } from '../text';
import {
  findDeadlineSentence,
  guessLanguage,
  guessOpportunityType,
  htmlToText,
  toUtcIso,
} from './normalize';
import { collect, type Adapter, type AdapterResult, type AdapterSource } from './types';

export const HIMALAYAS_API = 'https://himalayas.app/jobs/api/search';

export const himalayasConfigSchema = z.strictObject({
  /** Pages of 20 to read per search. */
  maxPages: z.int().min(1).max(10).default(4),
  /** What to look for among regular jobs (internships are all read). */
  jobSearches: z.array(z.string().trim().min(2).max(60)).max(6).default(['software engineer']),
});
export type HimalayasConfig = z.output<typeof himalayasConfigSchema>;

export function himalayasUrl(params: Record<string, string>, page: number): string {
  const u = new URL(HIMALAYAS_API);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('page', String(page));
  return u.toString();
}

const pageSchema = z.object({ totalCount: z.number().nullish(), jobs: z.array(z.unknown()) });

const jobSchema = z.object({
  guid: z.string(),
  title: z.string(),
  companyName: z.string(),
  employmentType: z.string().nullish(),
  minSalary: z.number().nullish(),
  maxSalary: z.number().nullish(),
  salaryPeriod: z.string().nullish(),
  currency: z.string().nullish(),
  locationRestrictions: z.array(z.string()).nullish(),
  description: z.string().nullish(),
  pubDate: z.number().nullish(),
  expiryDate: z.number().nullish(),
  applicationLink: z.string(),
});
type Job = z.output<typeof jobSchema>;

/** "Remote (worldwide)", "Remote (Spain, Italy)", "Remote (Tunisia and 51 more countries)". */
function location(places: readonly string[], home: string): string {
  if (!places.length) return 'Remote (worldwide)';
  if (places.length <= 3) return `Remote (${places.join(', ')})`;
  const first = places.find((p) => fold(p) === fold(home)) ?? places[0]!;
  return `Remote (${first} and ${places.length - 1} more countries)`;
}

function pay(j: Job): string | null {
  const range = [...new Set([j.minSalary, j.maxSalary].filter((n): n is number => !!n))];
  if (!range.length) return null;
  return `Remuneration: ${range.join('–')} ${j.currency ?? ''} ${j.salaryPeriod ?? ''}`.trim();
}

/** Pure parser for one page. `home`: the country named first in a long list of countries. */
export function parseHimalayas(payload: unknown, home: string): AdapterResult {
  const { jobs } = pageSchema.parse(payload);
  return collect(
    jobs,
    (raw) => {
      const j = jobSchema.parse(raw);
      const text = j.description ? htmlToText(j.description) : null;
      return {
        external_id: j.guid,
        org: j.companyName,
        title: j.title.trim(),
        location: location(j.locationRestrictions ?? [], home),
        remote_type: 'remote',
        url: j.guid,
        apply_url: j.applicationLink,
        description: [text, pay(j)].filter(Boolean).join('\n\n') || null,
        posted_at: toUtcIso(j.pubDate, 's'),
        deadline_text: findDeadlineSentence(text),
        opportunity_type: guessOpportunityType({
          employmentType: j.employmentType,
          title: j.title,
        }),
        language: guessLanguage(`${j.title}\n${text ?? ''}`),
        raw,
      };
    },
    (raw) => {
      const id = (raw as { guid?: unknown } | null)?.guid;
      return typeof id === 'string' ? id : null;
    },
  );
}

export const himalayasAdapter: Adapter<HimalayasConfig> = {
  kind: 'himalayas',
  aggregator: true,
  minHoursBetweenScans: 12,
  configSchema: himalayasConfigSchema,
  async fetchItems(source: AdapterSource, { http, search }) {
    const config = himalayasConfigSchema.parse(source.config);
    const home = search?.homeCountry ?? '';
    const base: Record<string, string> = home ? { country: home } : { worldwide: 'true' };
    const mode = search?.mode ?? 'internships';
    const queries: Record<string, string>[] = [];
    if (mode !== 'jobs') queries.push({ ...base, employment_type: 'Intern' });
    if (mode !== 'internships') {
      for (const q of config.jobSearches) queries.push({ ...base, q, sort: 'recent' });
    }
    const result: AdapterResult = { items: [], errors: [] };
    for (const query of queries) {
      for (let page = 1; page <= config.maxPages; page++) {
        const payload = await http.getJson(himalayasUrl(query, page));
        const parsed = parseHimalayas(payload, home);
        result.items.push(...parsed.items);
        result.errors.push(...parsed.errors);
        const { totalCount, jobs } = pageSchema.parse(payload);
        if (!jobs.length || page * jobs.length >= (totalCount ?? 0)) break;
      }
    }
    return result;
  },
};
