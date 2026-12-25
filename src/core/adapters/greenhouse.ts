// Greenhouse public job board (docs: developers.greenhouse.io/job-board.html). "Job Board data is
// publicly available, so authentication is not required for any GET endpoints." One source per
// board; returns every job, typed per item (no filtering here).
import { z } from 'zod';
import {
  decodeEntities,
  findDeadlineSentence,
  guessLanguage,
  guessOpportunityType,
  htmlToText,
  normalizeRemoteType,
  toUtcIso,
} from './normalize';
import {
  collect,
  type Adapter,
  type AdapterResult,
  type AdapterSource,
  type RawItem,
  type Wanted,
} from './types';

export const greenhouseConfigSchema = z.strictObject({
  /** Board token from job-boards.greenhouse.io/<board> (e.g. "datadog"). */
  board: z.string().trim().min(1),
  /** Organization name to store. */
  org: z.string().trim().min(1),
});
export type GreenhouseConfig = z.output<typeof greenhouseConfigSchema>;

export function greenhouseBoardUrl(board: string): string {
  return `${greenhouseListUrl(board)}?content=true`;
}

/** The same jobs without their text: a tenth of the size. */
export function greenhouseListUrl(board: string): string {
  return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs`;
}

/** Up to this many wanted postings are read one by one; more, and the whole board is quicker. */
const READ_SINGLY = 4;

const payloadSchema = z.object({ jobs: z.array(z.unknown()) });

const named = z.object({ name: z.string().nullish() }).loose();

const jobSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  absolute_url: z.string(),
  location: named.nullish(),
  offices: z.array(z.object({ location: z.string().nullish() }).loose()).nullish(),
  departments: z.array(named).nullish(),
  metadata: z.array(z.object({ name: z.string().nullish(), value: z.unknown() }).loose()).nullish(),
  /** HTML, entity-escaped ("&lt;p&gt;…"). */
  content: z.string().nullish(),
  first_published: z.string().nullish(),
  updated_at: z.string().nullish(),
  /** Mostly null; a date when the company sets one. */
  application_deadline: z.string().nullish(),
  language: z.string().nullish(),
});
type Job = z.output<typeof jobSchema>;

/** The job's location; the offices only when it has none (they repeat it, noisier). */
function location(job: Job): string | null {
  const main = job.location?.name?.trim();
  if (main) return main;
  const offices = (job.offices ?? [])
    .map((o) => o.location?.trim())
    .filter((l): l is string => !!l);
  return offices.length ? [...new Set(offices)].join(' · ') : null;
}

/** Department names and the text values of custom fields ("Early Career Time Type: Internship"). */
function labels(job: Job): string[] {
  const out = (job.departments ?? []).map((d) => d.name ?? '');
  for (const m of job.metadata ?? []) {
    if (typeof m.value === 'string') out.push(m.value);
    else if (Array.isArray(m.value)) out.push(...m.value.filter((v) => typeof v === 'string'));
  }
  return out.filter(Boolean);
}

/** The deadline field as a sentence the deadline parser reads (its date part, as published). */
function deadlineField(value: string | null | undefined): string | null {
  const day = value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return day ? `Application deadline: ${day}` : null;
}

/**
 * Pure parser for a job-board payload (used by tests with recorded fixtures). The text of a
 * posting `wanted` says no to is not read: it is most of the work, and it is not stored.
 */
export function parseGreenhouse(
  payload: unknown,
  config: GreenhouseConfig,
  wanted: Wanted = () => true,
): AdapterResult {
  const { jobs } = payloadSchema.parse(payload);
  return collect(
    jobs,
    (raw) => {
      const job = jobSchema.parse(raw);
      const title = job.title.trim();
      const opportunity_type = guessOpportunityType({ title, labels: labels(job) });
      const read = wanted({ title, opportunity_type });
      const description = read && job.content ? htmlToText(decodeEntities(job.content)) : null;
      const loc = location(job);
      const lang = job.language?.toLowerCase();
      return {
        external_id: String(job.id),
        org: config.org,
        title,
        location: loc,
        remote_type: normalizeRemoteType({ text: `${job.title} ${loc ?? ''}` }),
        url: job.absolute_url,
        apply_url: null,
        description,
        posted_at: toUtcIso(job.first_published ?? job.updated_at),
        deadline_text: deadlineField(job.application_deadline) ?? findDeadlineSentence(description),
        opportunity_type,
        language:
          lang === 'en' || lang === 'fr'
            ? lang
            : read
              ? guessLanguage(`${title}\n${description ?? ''}`)
              : 'unknown',
        raw,
      };
    },
    (raw) => {
      const id = (raw as { id?: unknown } | null)?.id;
      return typeof id === 'number' ? String(id) : null;
    },
  );
}

/** What the parser reads from the description, for one that was already stored. */
function withText(item: RawItem, description: string): Partial<RawItem> {
  return {
    description,
    deadline_text: item.deadline_text ?? findDeadlineSentence(description),
    language:
      item.language === 'unknown' ? guessLanguage(`${item.title}\n${description}`) : item.language,
  };
}

export const greenhouseAdapter: Adapter<GreenhouseConfig> = {
  kind: 'greenhouse',
  configSchema: greenhouseConfigSchema,
  async fetchItems(source: AdapterSource, { http, wanted, stored, firstRead }) {
    const config = greenhouseConfigSchema.parse(source.config);
    const listUrl = greenhouseListUrl(config.board);
    const whole = async () =>
      parseGreenhouse(await http.getJson(greenhouseBoardUrl(config.board)), config, wanted);
    // Hundreds of boards wait their turn at one request a second: a board never read before
    // takes one request, not a list and then its postings.
    if (!wanted || firstRead) return whole();

    // Most boards have hundreds of jobs and a few internships: read the light list first, then
    // the text of the postings inside the search that are new or were edited.
    const list = parseGreenhouse(await http.getJson(listUrl), config);
    const missing: RawItem[] = [];
    for (const item of list.items) {
      if (!wanted(item)) continue;
      const updated = toUtcIso((item.raw as { updated_at?: string | null }).updated_at);
      const text = stored?.(item.url, updated) ?? null;
      if (text) Object.assign(item, withText(item, text));
      else missing.push(item);
    }
    if (missing.length > READ_SINGLY) return whole();
    for (const item of missing) {
      const job = await http.getJson(`${listUrl}/${item.external_id}`);
      const full = parseGreenhouse({ jobs: [job] }, config);
      list.errors.push(...full.errors);
      if (full.items[0]) Object.assign(item, full.items[0]);
    }
    return list;
  },
};
