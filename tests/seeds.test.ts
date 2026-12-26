import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findSeedSource,
  loadSeedFiles,
  mergeSeedSources,
  parseSeedSources,
  seedSourcesFileSchema,
} from '../src/core/sources/seeds';

const raw = JSON.parse(readFileSync(join(__dirname, '../seeds/sources.json'), 'utf8')) as {
  version: 1;
  sources: Record<string, unknown>[];
};

describe('seeds/sources.json', () => {
  const sources = parseSeedSources(raw);

  it('is valid: every active source has an adapter and a valid config', () => {
    // parseSeedSources validated each config against its adapter; these were checked live. The
    // shipped file only holds public sources; the owner's boards are in the private file.
    const active = sources.filter((s) => s.status === 'active');
    expect(active.length).toBeLessThan(30);
    expect(new Set(active.map((s) => s.kind))).toEqual(
      new Set([
        'adzuna',
        'arbeitnow',
        'ashby',
        'france_travail',
        'greenhouse',
        'himalayas',
        'internradar',
        'lever',
        'recruitee',
      ]),
    );
    for (const s of active) {
      expect(s.url, s.name).toMatch(/^https:\/\//);
      expect(s.tos_note, s.name).toBeTruthy();
    }
  });

  it('one source per board, the spike boards included', () => {
    const board = (s: (typeof sources)[number]) =>
      `${s.kind}:${String(s.config['board'] ?? s.config['site'] ?? '')}`;
    const boards = sources
      .filter((s) => s.kind !== 'arbeitnow' && s.status === 'active')
      .map(board);
    expect(new Set(boards).size).toBe(boards.length);
    expect(boards).toEqual(
      expect.arrayContaining([
        'ashby:cohere',
        'ashby:DeepL',
        'ashby:mistral.ai',
        'ashby:photoroom',
        'ashby:weaviate',
      ]),
    );
  });

  it('Arbeitnow links back to arbeitnow.com', () => {
    expect(findSeedSource(sources, 'arbeitnow INTERNSHIPS')?.url).toBe('https://www.arbeitnow.com');
  });

  it('InstaDeep and Entrelacs are pending with a note', () => {
    for (const name of ['InstaDeep', 'Entrelacs']) {
      const s = findSeedSource(sources, name);
      expect(s?.status).toBe('pending');
      expect(s?.note).toBeTruthy();
    }
  });

  it('rejects duplicates, unknown adapters and bad configs', () => {
    const bad = (sources: Record<string, unknown>[]) =>
      seedSourcesFileSchema.safeParse({ version: 1, sources }).success;
    const cohere = raw.sources.find((s) => s['name'] === 'Cohere')!;
    expect(bad([cohere, { ...cohere, name: 'cohere' }])).toBe(false);
    expect(bad([{ ...cohere, kind: 'remotive' }])).toBe(false);
    expect(bad([{ ...cohere, config: { board: 'cohere' } }])).toBe(false); // missing org
    expect(bad([{ ...cohere, kind: 'remotive', status: 'pending' }])).toBe(true); // pending: no adapter needed
  });
});

describe('private seed sources', () => {
  const shipped = parseSeedSources(raw);
  const cohere = raw.sources.find((s) => s['name'] === 'Cohere')!;
  const own = parseSeedSources({
    version: 1,
    sources: [
      { ...cohere, name: 'cohere', note: 'mine' }, // same name, other case: replaces the shipped one
      { ...cohere, name: 'Example Labs', config: { board: 'examplelabs', org: 'Example Labs' } },
    ],
  });

  it('adds private sources and lets them replace shipped ones by name', () => {
    const merged = mergeSeedSources(shipped, own);
    expect(merged).toHaveLength(shipped.length + 1);
    expect(findSeedSource(merged, 'Cohere')?.note).toBe('mine');
    expect(findSeedSource(merged, 'Example Labs')).toBeTruthy();
  });

  it('reads the private file when it exists and refuses a broken one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'radar-seeds-'));
    try {
      const shippedPath = join(__dirname, '../seeds/sources.json');
      const privatePath = join(dir, 'private-sources.json');
      expect(loadSeedFiles(shippedPath, privatePath)).toHaveLength(shipped.length);
      writeFileSync(privatePath, JSON.stringify({ version: 1, sources: own }));
      expect(loadSeedFiles(shippedPath, privatePath)).toHaveLength(shipped.length + 1);
      // Syncing without the private sources would turn them all off: a broken file stops it.
      writeFileSync(privatePath, '{"version": 1, "sources": [{"name": ""}]}');
      expect(() => loadSeedFiles(shippedPath, privatePath)).toThrow(/not a valid sources file/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
