import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  adzunaAdapter,
  adzunaConfigSchema,
  adzunaSearchUrl,
  parseAdzuna,
} from '../src/core/adapters/adzuna';
import {
  forgetFranceTravailTokens,
  FRANCE_TRAVAIL_TOKEN_URL,
  franceTravailAdapter,
  franceTravailConfigSchema,
  franceTravailLocation,
  franceTravailSearchUrl,
  parseFranceTravail,
} from '../src/core/adapters/france-travail';
import type { Adapter } from '../src/core/adapters/types';
import { migrate } from '../src/core/db/migrate';
import { insertSource } from '../src/core/db/sources';
import { exportJson } from '../src/core/export';
import {
  createHttpClient,
  HttpError,
  redactSecrets,
  RobotsDisallowedError,
  type FetchFn,
} from '../src/core/http/client';
import { runScan, scannableSources } from '../src/core/runner';
import { hasSourceKey, NO_SOURCE_KEYS, type SourceKeys } from '../src/core/settings/schema';
import { seedDefaultSettings, setSetting } from '../src/core/settings/store';
import { SYNCED_SETTINGS } from '../src/core/sync/entities';
import { tempDb } from './helpers';

const fixture = (rel: string) =>
  JSON.parse(readFileSync(join(__dirname, '../fixtures', rel), 'utf8')) as unknown;

const KEYS: SourceKeys = {
  adzuna: { appId: 'my-app', appKey: 'adz-secret-123' },
  franceTravail: { clientId: 'PAR_radar_abc', clientSecret: 'ft-secret-456' },
};

/** A fake network; robots.txt on every host disallows everything, as on the real API hosts. */
function network(routes: Record<string, (init: RequestInit) => Response>) {
  const calls: { url: string; init: RequestInit; at: number }[] = [];
  let t = 1_000_000;
  const fetchFn: FetchFn = async (url, init) => {
    calls.push({ url, init, at: t });
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /');
    const route = routes[url];
    return route ? route(init) : new Response('not found', { status: 404 });
  };
  const http = createHttpClient({
    fetch: fetchFn,
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    maxRetries: 0,
  });
  return { http, calls };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('keyed API requests', () => {
  it('skip robots.txt only when asked; everything else is still refused', async () => {
    const n = network({ 'https://api.test/search?q=1': () => json({ ok: 1 }) });
    await expect(n.http.getJson('https://api.test/search?q=1')).rejects.toBeInstanceOf(
      RobotsDisallowedError,
    );
    expect(await n.http.getJson('https://api.test/search?q=1', { keyed: true })).toEqual({ ok: 1 });
    const direct = n.calls.filter((c) => c.url === 'https://api.test/search?q=1');
    expect(direct).toHaveLength(1);
  });

  it('a keyed call redirected to another host gets the normal robots check, without its headers', async () => {
    const n = network({
      'https://api.test/a': () =>
        new Response(null, { status: 302, headers: { location: 'https://other.test/b' } }),
      'https://other.test/b': () => json({ leaked: true }),
    });
    await expect(
      n.http.get('https://api.test/a', { keyed: true, headers: { Authorization: 'Bearer x' } }),
    ).rejects.toBeInstanceOf(RobotsDisallowedError);
    expect(n.calls.some((c) => c.url === 'https://other.test/b')).toBe(false);
  });

  it('keeps the longer gap an API asks for', async () => {
    const n = network({
      'https://api.test/1': () => json(1),
      'https://api.test/2': () => json(2),
    });
    await n.http.getJson('https://api.test/1', { keyed: true, minIntervalMs: 2500 });
    await n.http.getJson('https://api.test/2', { keyed: true, minIntervalMs: 2500 });
    expect(n.calls[1]!.at - n.calls[0]!.at).toBe(2500);
  });

  it('never shows a key from the URL in an error', async () => {
    expect(
      redactSecrets('GET https://a.test/x?app_id=me&app_key=s3cret&what=stage answered 401'),
    ).toBe('GET https://a.test/x?app_id=***&app_key=***&what=stage answered 401');
    expect(redactSecrets('https://a.test/x?client_secret=abc&access_token=def#frag')).toBe(
      'https://a.test/x?client_secret=***&access_token=***#frag',
    );
    const n = network({});
    const err = await n.http
      .getJson('https://api.test/jobs?app_id=me&app_key=s3cret', { keyed: true })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).message).not.toContain('s3cret');
    expect((err as HttpError).url).not.toContain('s3cret');
    expect((err as HttpError).message).toContain('answered 404');
  });

  it('posts a form over https only, and reports a refusal without the body', async () => {
    const n = network({
      'https://auth.test/token': (init) =>
        init.body === 'grant_type=client_credentials&client_secret=ok'
          ? json({ access_token: 't' })
          : json({ error: 'invalid_client' }, 401),
    });
    const ok = await n.http.postForm('https://auth.test/token', {
      grant_type: 'client_credentials',
      client_secret: 'ok',
    });
    expect(JSON.parse(ok.body)).toEqual({ access_token: 't' });
    const sent = n.calls.find((c) => c.url === 'https://auth.test/token')!.init;
    expect(sent.method).toBe('POST');
    expect((sent.headers as Record<string, string>)['Content-Type']).toBe(
      'application/x-www-form-urlencoded',
    );
    const refused = await n.http
      .postForm('https://auth.test/token', { client_secret: 'wrong-secret' })
      .catch((e: unknown) => e);
    expect((refused as HttpError).status).toBe(401);
    expect((refused as HttpError).message).not.toContain('wrong-secret');
    await expect(n.http.postForm('http://auth.test/token', {})).rejects.toThrow(/https only/);
  });
});

describe('Adzuna adapter', () => {
  const config = adzunaConfigSchema.parse({
    searches: [
      { country: 'fr', what: 'stage data scientist' },
      { country: 'fr', what: 'stage machine learning' },
    ],
  });
  const page = fixture('adzuna/search-fr.json');

  it('builds one search URL per query with the key and the quota-friendly options', () => {
    const u = new URL(adzunaSearchUrl(config.searches[0]!, config, KEYS.adzuna));
    expect(u.origin + u.pathname).toBe('https://api.adzuna.com/v1/api/jobs/fr/search/1');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      app_id: 'my-app',
      app_key: 'adz-secret-123',
      results_per_page: '50',
      what: 'stage data scientist',
      max_days_old: '30',
      sort_by: 'date',
      'content-type': 'application/json',
    });
    expect(() => adzunaConfigSchema.parse({ searches: [] })).toThrow();
    expect(() =>
      adzunaConfigSchema.parse({ searches: [{ country: 'tn', what: 'stage' }] }),
    ).toThrow();
  });

  it('parses postings: plain titles, country added to the place, types guessed, bad items skipped', () => {
    const { items, errors } = parseAdzuna(page, 'fr');
    expect(
      items.map((i) => [i.external_id, i.title, i.org, i.location, i.opportunity_type]),
    ).toEqual([
      [
        'fr-5012345678',
        'Stage - Data Scientist / Machine Learning (H/F)',
        'Acme Mobilités',
        'Nanterre, Hauts-de-Seine, France',
        'internship',
      ],
      [
        'fr-5012345679',
        'Ingénieur Machine Learning Senior',
        'Acme Retail',
        'Paris, Ile-de-France, France',
        'fulltime',
      ],
      [
        'fr-5012345680',
        'Stagiaire Développeur Backend',
        'Company not named',
        'Lyon, Rhône, France',
        'internship',
      ],
    ]);
    expect(items[0]!.description).not.toContain('<strong>');
    expect(items[0]!.posted_at).toBe('2026-11-03T09:14:22.000Z');
    expect(items[0]!.language).toBe('fr');
    expect(errors).toHaveLength(1);
    expect(errors[0]!.externalId).toBe('5012345681');
  });

  it('fetches every search past robots.txt, slowly, and keeps a posting once', async () => {
    const urls = config.searches.map((s) => adzunaSearchUrl(s, config, KEYS.adzuna));
    const n = network(Object.fromEntries(urls.map((u) => [u, () => json(page)])));
    const source = { name: 'Adzuna', kind: 'adzuna', url: null, config };
    const r = await adzunaAdapter.fetchItems(source, { http: n.http, keys: KEYS });
    expect(n.calls.map((c) => c.url)).toEqual(urls); // no robots.txt request
    expect(n.calls[1]!.at - n.calls[0]!.at).toBe(2500);
    expect(r.items).toHaveLength(3);
    expect(r.errors).toHaveLength(2);
  });

  it('says what is missing without a key, and hides the key when the API refuses it', async () => {
    const n = network({});
    const source = { name: 'Adzuna', kind: 'adzuna', url: null, config };
    await expect(adzunaAdapter.fetchItems(source, { http: n.http })).rejects.toThrow(
      /needs your free API key/,
    );
    await expect(
      adzunaAdapter.fetchItems(source, { http: n.http, keys: NO_SOURCE_KEYS }),
    ).rejects.toThrow(/Settings > Job search APIs/);
    expect(n.calls).toEqual([]);
    const err = (await adzunaAdapter
      .fetchItems(source, { http: n.http, keys: KEYS })
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toContain('answered 404');
    expect(err.message).not.toContain('adz-secret-123');
  });
});

describe('France Travail adapter', () => {
  const config = franceTravailConfigSchema.parse({
    searches: [{ motsCles: 'stage intelligence artificielle' }, { motsCles: 'stage devops' }],
  });
  const page = fixture('france-travail/search-stage.json');
  const source = { name: 'France Travail', kind: 'france_travail', url: null, config };
  beforeEach(() => forgetFranceTravailTokens());

  it('builds the search URL and reads département-prefixed places as French towns', () => {
    const u = new URL(
      franceTravailSearchUrl({ motsCles: 'stage data', departement: '75' }, config),
    );
    expect(u.origin + u.pathname).toBe(
      'https://api.francetravail.io/partenaire/offresdemploi/v2/offres/search',
    );
    expect(Object.fromEntries(u.searchParams)).toEqual({
      motsCles: 'stage data',
      departement: '75',
      publieeDepuis: '31',
      range: '0-149',
    });
    expect(franceTravailLocation('75 - PARIS 09')).toBe('Paris 09, France');
    expect(franceTravailLocation('92 - NANTERRE')).toBe('Nanterre, France');
    expect(franceTravailLocation("2A - L'ILE-ROUSSE")).toBe("L'Ile-Rousse, France");
    expect(franceTravailLocation('France')).toBe('France');
    expect(franceTravailLocation(null)).toBe('France');
    expect(() =>
      franceTravailConfigSchema.parse({ searches: [{ motsCles: 'stage' }], publieeDepuis: 5 }),
    ).toThrow();
  });

  it('parses offers with full descriptions; a missing link falls back to the offer page', () => {
    const { items, errors } = parseFranceTravail(page);
    expect(items.map((i) => [i.external_id, i.org, i.location, i.opportunity_type, i.url])).toEqual(
      [
        [
          '198XKPL',
          'ACME ENERGIE',
          'Nanterre, France',
          'internship',
          'https://candidat.francetravail.fr/offres/recherche/detail/198XKPL',
        ],
        [
          '198XKPM',
          'Company not named',
          'Paris 09, France',
          'internship',
          'https://candidat.francetravail.fr/offres/recherche/detail/198XKPM',
        ],
        [
          '198XKPN',
          'ACME CONSEIL',
          'Lyon 03, France',
          expect.stringMatching(/fulltime|unknown/),
          'https://candidat.francetravail.fr/offres/recherche/detail/198XKPN',
        ],
      ],
    );
    expect(items[0]!.description).toContain('PyTorch');
    expect(items[0]!.posted_at).toBe('2026-11-04T14:02:11.000Z');
    expect(errors).toHaveLength(1);
  });

  it('gets one token, sends it as a Bearer header, and treats an empty answer as no offers', async () => {
    const urls = config.searches.map((s) => franceTravailSearchUrl(s, config));
    const n = network({
      [FRANCE_TRAVAIL_TOKEN_URL]: () => json({ access_token: 'tok-1', expires_in: 1499 }),
      [urls[0]!]: () => json(page, 206),
      [urls[1]!]: () => new Response(null, { status: 204 }),
    });
    const r = await franceTravailAdapter.fetchItems(source, { http: n.http, keys: KEYS });
    expect(r.items).toHaveLength(3);
    const token = n.calls.find((c) => c.url === FRANCE_TRAVAIL_TOKEN_URL)!;
    expect(new URLSearchParams(String(token.init.body)).get('scope')).toBe(
      'api_offresdemploiv2 o2dsoffre',
    );
    const search = n.calls.find((c) => c.url === urls[0])!;
    expect((search.init.headers as Record<string, string>)['Authorization']).toBe('Bearer tok-1');
    // The token is reused by the next scan.
    await franceTravailAdapter.fetchItems(source, { http: n.http, keys: KEYS });
    expect(n.calls.filter((c) => c.url === FRANCE_TRAVAIL_TOKEN_URL)).toHaveLength(1);
  });

  it('a refused application fails the source without showing the secret', async () => {
    const n = network({
      [FRANCE_TRAVAIL_TOKEN_URL]: () => json({ error: 'invalid_client' }, 400),
    });
    const err = (await franceTravailAdapter
      .fetchItems(source, { http: n.http, keys: KEYS })
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toContain('answered 400');
    expect(err.message).not.toContain('ft-secret-456');
    await expect(franceTravailAdapter.fetchItems(source, { http: n.http })).rejects.toThrow(
      /needs your free application/,
    );
  });
});

describe('keyed sources in a scan', () => {
  let t: ReturnType<typeof tempDb>;
  beforeEach(() => {
    t = tempDb();
    migrate(t.db);
    seedDefaultSettings(t.db);
  });
  afterEach(() => t.cleanup());

  const T0 = new Date('2026-11-10T08:00:00.000Z');
  const later = (h: number) => new Date(T0.getTime() + h * 3_600_000);
  let fetched = 0;
  const fake: Adapter = {
    kind: 'adzuna',
    needsKey: 'adzuna',
    minHoursBetweenScans: 24,
    configSchema: adzunaConfigSchema,
    fetchItems: async (_s, ctx) => {
      fetched += 1;
      expect(ctx.keys?.adzuna.appKey).toBe('adz-secret-123');
      return { items: [], errors: [] };
    },
  };
  const adapters = { adzuna: fake };
  const add = () =>
    insertSource(
      t.db,
      {
        kind: 'adzuna',
        name: 'Adzuna internship searches',
        url: 'https://www.adzuna.com',
        config: { searches: [{ country: 'fr', what: 'stage data' }] },
        access_method: 'api',
        tos_note: 'test',
      },
      T0,
    );

  it('is left out until its key is set, then read at most once a day', async () => {
    fetched = 0;
    add();
    const http = network({}).http;
    expect(hasSourceKey(NO_SOURCE_KEYS, 'adzuna')).toBe(false);
    expect(scannableSources(t.db, adapters)).toEqual([]);
    const none = await runScan(t.db, { http, trigger: 'manual', adapters, now: () => T0 });
    expect(none.outcomes).toEqual([]);

    // Half a key is no key.
    setSetting(t.db, 'sourceKeys', { ...KEYS, adzuna: { appId: 'my-app', appKey: '' } });
    expect(scannableSources(t.db, adapters)).toEqual([]);

    setSetting(t.db, 'sourceKeys', KEYS);
    expect(scannableSources(t.db, adapters)).toHaveLength(1);
    const first = await runScan(t.db, { http, trigger: 'manual', adapters, now: () => T0 });
    expect(first.outcomes.map((o) => o.ok)).toEqual([true]);
    const soon = await runScan(t.db, { http, trigger: 'manual', adapters, now: () => later(6) });
    expect(soon.outcomes).toEqual([]);
    const nextDay = await runScan(t.db, {
      http,
      trigger: 'manual',
      adapters,
      now: () => later(24),
    });
    expect(nextDay.outcomes).toHaveLength(1);
    expect(fetched).toBe(2);
  });

  it('API keys stay on this computer: not synced, not exported', () => {
    setSetting(t.db, 'sourceKeys', KEYS);
    expect((SYNCED_SETTINGS as readonly string[]).includes('sourceKeys')).toBe(false);
    const exported = exportJson(t.db, T0);
    expect(exported).not.toContain('adz-secret-123');
    expect(exported).not.toContain('ft-secret-456');
    expect(exported).toContain('"timezone"');
  });
});
