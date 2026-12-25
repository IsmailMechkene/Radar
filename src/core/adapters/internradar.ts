// InternRadar (internradar.eu): one open file, rebuilt every night, of internships, theses and
// graduate roles in tech across 16 European countries, each checked against the employer's own
// careers page. MIT licensed, robots.txt allows everything. It has facts (closing date, pay, work
// rights) but no job text, so the description is those facts, one per line.
import { z } from 'zod';
import { guessLanguage, toUtcIso } from './normalize';
import {
  collect,
  type Adapter,
  type AdapterContext,
  type AdapterResult,
  type AdapterSource,
} from './types';

export const INTERNRADAR_URL = 'https://internradar.eu/open-roles.json';

export const internradarConfigSchema = z.strictObject({});

/** First line of the text written here; tells it apart from an employer's own description. */
const CREDIT = 'Listed by InternRadar (internradar.eu).';

const payloadSchema = z.object({ roles: z.array(z.unknown()) });

const day = z.string().nullish();
const roleSchema = z.object({
  company: z.string(),
  city: z.string().nullish(),
  countryName: z.string(),
  title: z.string(),
  type: z.string(),
  field: z.string().nullish(),
  status: z.string().nullish(),
  closes: day,
  opens: day,
  posting: z.string(),
  rolePage: z.string(),
  pay: z.string().nullish(),
  tests: z.array(z.string()).nullish(),
  needsWorkRights: z.boolean().nullish(),
  needsClearance: z.boolean().nullish(),
  relocationHelp: z.boolean().nullish(),
  posted: day,
  added: day,
});
type Role = z.output<typeof roleSchema>;

const TYPES: Readonly<Record<string, 'internship' | 'pfe' | 'junior'>> = {
  internship: 'internship',
  thesis: 'pfe',
  graduate: 'junior',
};

function facts(r: Role): string {
  return [
    CREDIT,
    r.field ? `Field: ${r.field}` : null,
    r.status === 'soon' ? `Not open yet${r.opens ? `: opens ${r.opens}` : ''}.` : null,
    r.status === 'rolling' ? 'Applications are reviewed on a rolling basis.' : null,
    r.pay ? `Remuneration: ${r.pay}` : null,
    r.needsWorkRights ? `You must already have the right to work in ${r.countryName}.` : null,
    r.needsClearance ? 'Needs a security clearance.' : null,
    r.relocationHelp ? 'Offers relocation assistance.' : null,
    r.tests?.length ? `Tests: ${r.tests.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

const isDay = (s: string | null | undefined): s is string => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '');

/** Pure parser. `stored`: an employer's own description Radar already has is never replaced. */
export function parseInternradar(
  payload: unknown,
  stored?: AdapterContext['stored'],
): AdapterResult {
  const { roles } = payloadSchema.parse(payload);
  // A few roles share one careers page: those link to their own page here, or they would merge.
  const uses = new Map<unknown, number>();
  for (const r of roles) {
    const link = (r as { posting?: unknown } | null)?.posting;
    uses.set(link, (uses.get(link) ?? 0) + 1);
  }
  return collect(
    roles,
    (raw) => {
      const r = roleSchema.parse(raw);
      const url = uses.get(r.posting) === 1 ? r.posting : r.rolePage;
      const city = r.city?.trim();
      const remote = /^remote\b/i.test(city ?? '');
      const known = stored?.(url, toUtcIso(isDay(r.added) ? r.added : null)) ?? null;
      const employerText = known !== null && !known.startsWith(CREDIT);
      return {
        external_id: r.rolePage,
        org: r.company,
        title: r.title.trim(),
        location: [city, r.countryName].filter(Boolean).join(', '),
        remote_type: remote ? 'remote' : 'unknown',
        url,
        apply_url: r.posting,
        description: employerText ? null : facts(r),
        posted_at: toUtcIso(isDay(r.posted) ? r.posted : isDay(r.added) ? r.added : null),
        deadline_text: isDay(r.closes) ? `Application deadline: ${r.closes}` : null,
        opportunity_type: TYPES[r.type.toLowerCase()] ?? 'unknown',
        language: guessLanguage(r.title),
        raw,
      };
    },
    (raw) => {
      const id = (raw as { rolePage?: unknown } | null)?.rolePage;
      return typeof id === 'string' ? id : null;
    },
  );
}

export const internradarAdapter: Adapter<z.output<typeof internradarConfigSchema>> = {
  kind: 'internradar',
  aggregator: true,
  minHoursBetweenScans: 12,
  configSchema: internradarConfigSchema,
  async fetchItems(source: AdapterSource, { http, stored }) {
    internradarConfigSchema.parse(source.config);
    return parseInternradar(await http.getJson(INTERNRADAR_URL), stored);
  },
};
