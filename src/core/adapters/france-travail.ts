// France Travail "Offres d'emploi" API v2 (francetravail.io). Needs the user's own free
// application (client id and secret, Settings) subscribed to that API. A token comes from the
// client-credentials grant, then keyword searches ("stage data", "stagiaire développeur") return
// full descriptions. Internships are a small part of what it lists (a stage is not an employment
// contract), so searches should say "stage" or "stagiaire".
import { z } from 'zod';
import type { HttpClient } from '../http/client';
import { hasSourceKey, type SourceKeys } from '../settings/schema';
import {
  findDeadlineSentence,
  guessLanguage,
  guessOpportunityType,
  normalizeRemoteType,
  toUtcIso,
} from './normalize';
import { collect, type Adapter, type AdapterResult, type AdapterSource } from './types';

export const FRANCE_TRAVAIL_TOKEN_URL =
  'https://entreprise.francetravail.fr/connexion/oauth2/access_token?realm=%2Fpartenaire';
export const FRANCE_TRAVAIL_SEARCH_URL =
  'https://api.francetravail.io/partenaire/offresdemploi/v2/offres/search';
const SCOPE = 'api_offresdemploiv2 o2dsoffre';
const OFFER_PAGE = 'https://candidat.francetravail.fr/offres/recherche/detail';
/** The API returns at most 150 offers per call. */
const RANGE = '0-149';

export const franceTravailConfigSchema = z.strictObject({
  /** One API call each. `departement` is a French département number ("75", "69"). */
  searches: z
    .array(
      z.strictObject({
        motsCles: z.string().trim().min(2).max(100),
        departement: z
          .string()
          .regex(/^(?:\d{2,3}|2[AB])$/)
          .optional(),
      }),
    )
    .min(1)
    .max(20),
  /** Only offers published in the last N days (the API's allowed values). */
  publieeDepuis: z
    .union([z.literal(1), z.literal(3), z.literal(7), z.literal(14), z.literal(31)])
    .default(31),
});
export type FranceTravailConfig = z.output<typeof franceTravailConfigSchema>;
export type FranceTravailSearch = FranceTravailConfig['searches'][number];

export function franceTravailSearchUrl(
  search: FranceTravailSearch,
  config: FranceTravailConfig,
): string {
  const u = new URL(FRANCE_TRAVAIL_SEARCH_URL);
  u.searchParams.set('motsCles', search.motsCles);
  if (search.departement) u.searchParams.set('departement', search.departement);
  u.searchParams.set('publieeDepuis', String(config.publieeDepuis));
  u.searchParams.set('range', RANGE);
  return u.toString();
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
});
const pageSchema = z.object({ resultats: z.array(z.unknown()) });

const offerSchema = z.object({
  id: z.string().min(1),
  intitule: z.string(),
  description: z.string().nullish(),
  dateCreation: z.string().nullish(),
  lieuTravail: z.object({ libelle: z.string().nullish() }).nullish(),
  entreprise: z.object({ nom: z.string().nullish() }).nullish(),
  typeContratLibelle: z.string().nullish(),
  natureContrat: z.string().nullish(),
  origineOffre: z.object({ urlOrigine: z.string().nullish() }).nullish(),
});

/** "75 - PARIS 09" -> "Paris 09, France"; "92 - NANTERRE" -> "Nanterre, France". */
export function franceTravailLocation(libelle: string | null | undefined): string {
  const place = (libelle ?? '').replace(/^\s*(?:\d{2,3}|2[AB])\s*-\s*/i, '').trim();
  if (!place) return 'France';
  const cased = place
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
  return /france$/i.test(cased) ? cased : `${cased}, France`;
}

/** Pure parser for one search's answer (tests use fixtures). */
export function parseFranceTravail(payload: unknown): AdapterResult {
  const { resultats } = pageSchema.parse(payload);
  return collect(
    resultats,
    (raw) => {
      const offer = offerSchema.parse(raw);
      const title = offer.intitule.trim();
      const description = offer.description?.trim() || null;
      const url = offer.origineOffre?.urlOrigine?.trim() || `${OFFER_PAGE}/${offer.id}`;
      return {
        external_id: offer.id,
        org: offer.entreprise?.nom?.trim() || 'Company not named',
        title,
        location: franceTravailLocation(offer.lieuTravail?.libelle),
        remote_type: normalizeRemoteType({ text: title }),
        url,
        apply_url: url,
        description,
        posted_at: toUtcIso(offer.dateCreation),
        deadline_text: findDeadlineSentence(description),
        opportunity_type: guessOpportunityType({
          title,
          labels: [offer.typeContratLibelle, offer.natureContrat].filter((l): l is string => !!l),
        }),
        language: guessLanguage(`${title}\n${description ?? ''}`),
        raw,
      };
    },
    (raw) => {
      const id = (raw as { id?: unknown } | null)?.id;
      return typeof id === 'string' ? id : null;
    },
  );
}

/** Tokens last about 25 minutes; one is kept per application until shortly before it ends. */
const tokens = new Map<string, { token: string; until: number }>();

async function accessToken(
  http: HttpClient,
  key: SourceKeys['franceTravail'],
  now: number,
): Promise<string> {
  const cached = tokens.get(key.clientId);
  if (cached && cached.until > now) return cached.token;
  const res = await http.postForm(FRANCE_TRAVAIL_TOKEN_URL, {
    grant_type: 'client_credentials',
    client_id: key.clientId,
    client_secret: key.clientSecret,
    scope: SCOPE,
  });
  let json: unknown;
  try {
    json = JSON.parse(res.body);
  } catch {
    throw new Error('France Travail did not return a token (the answer was not JSON)');
  }
  const t = tokenSchema.parse(json);
  tokens.set(key.clientId, { token: t.access_token, until: now + (t.expires_in - 60) * 1000 });
  return t.access_token;
}

/** Tests start from no cached token. */
export function forgetFranceTravailTokens(): void {
  tokens.clear();
}

export const franceTravailAdapter: Adapter<FranceTravailConfig> = {
  kind: 'france_travail',
  aggregator: true,
  needsKey: 'franceTravail',
  minHoursBetweenScans: 12,
  configSchema: franceTravailConfigSchema,
  async fetchItems(source: AdapterSource, { http, keys }) {
    const config = franceTravailConfigSchema.parse(source.config);
    if (!keys || !hasSourceKey(keys, 'franceTravail')) {
      throw new Error(
        'France Travail needs your free application: add its id and secret in Settings > Job search APIs',
      );
    }
    const token = await accessToken(http, keys.franceTravail, Date.now());
    const result: AdapterResult = { items: [], errors: [] };
    const seen = new Set<string>();
    for (const [n, search] of config.searches.entries()) {
      const res = await http.get(franceTravailSearchUrl(search, config), {
        accept: 'application/json',
        headers: { Authorization: `Bearer ${token}` },
        keyed: true,
      });
      // 204: no offer matches (an empty body, not JSON).
      if (!res.body.trim()) continue;
      let payload: unknown;
      try {
        payload = JSON.parse(res.body);
      } catch {
        throw new Error(`France Travail: the answer for “${search.motsCles}” was not JSON`);
      }
      const parsed = parseFranceTravail(payload);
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
