import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/core/db/migrate';
import { upsertOpportunity } from '../src/core/db/opportunities';
import { insertSource } from '../src/core/db/sources';
import { compileRules } from '../src/core/rules/engine';
import { profileFromSettings } from '../src/core/rules/profile';
import { rescoreAll } from '../src/core/rules/rescore';
import { parseRules } from '../src/core/rules/schema';
import {
  effectiveRules,
  getUserRules,
  previewItems,
  resetUserRules,
  saveUserRules,
} from '../src/core/rules/store';
import { DEFAULT_SETTINGS } from '../src/core/settings/schema';
import {
  FACTORS,
  LISTS,
  rescoreSummary,
  roleGroupList,
  sameRules,
  scorePreview,
  setGroupMatch,
  setImportance,
  setStrictness,
  verdictReason,
} from '../src/renderer/src/lib/rules';
import { tempDb } from './helpers';

const NOW = new Date('2026-10-16T08:00:00.000Z');
const defaults = parseRules(
  JSON.parse(readFileSync(join(__dirname, '..', 'seeds', 'rules.json'), 'utf8')),
);
const profile = profileFromSettings(DEFAULT_SETTINGS);

describe('stored rules', () => {
  let t: ReturnType<typeof tempDb>;
  beforeEach(() => {
    t = tempDb();
    migrate(t.db);
  });
  afterEach(() => t.cleanup());

  it('defaults until you save; reset goes back', () => {
    expect(effectiveRules(t.db, defaults)).toMatchObject({ custom: false, error: null });
    const edited = setStrictness(defaults, 'strict');
    saveUserRules(t.db, edited, NOW);
    expect(effectiveRules(t.db, defaults)).toMatchObject({
      custom: true,
      rules: { strictness: 'strict' },
    });
    expect(resetUserRules(t.db)).toBe(true);
    expect(effectiveRules(t.db, defaults).custom).toBe(false);
  });

  it('refuses invalid rules and reports a corrupted saved version instead of using it', () => {
    expect(() => saveUserRules(t.db, { ...defaults, strictness: 'loose' }, NOW)).toThrow(
      /strictness/,
    );
    expect(() =>
      saveUserRules(t.db, LISTS.find((l) => l.id === 'skills')!.set(defaults, []), NOW),
    ).toThrow();
    t.db
      .prepare(
        'INSERT INTO user_rules (id, rules_json, updated_at) VALUES (1, \'{"version":3}\', ?)',
      )
      .run(NOW.toISOString());
    expect(getUserRules(t.db)).toMatchObject({
      error: expect.stringMatching(/invalid, so the default rules are used/),
    });
    expect(effectiveRules(t.db, defaults)).toMatchObject({
      custom: false,
      error: expect.any(String),
    });
  });

  it('preview picks scored postings across verdicts, never programs', () => {
    const src = insertSource(t.db, { kind: 'ashby', name: 'B', access_method: 'api' }, NOW);
    const add = (title: string, type: 'internship' | 'fulltime' | 'program') =>
      upsertOpportunity(
        t.db,
        {
          dedupe_key: `x|${title}|`,
          source_id: src.id,
          org: 'Mistral AI',
          title,
          opportunity_type: type,
          url: `https://x.test/${encodeURIComponent(title)}`,
          description: 'Python, PyTorch',
        },
        NOW,
      );
    add('Machine Learning Intern', 'internship');
    add('Senior Backend Engineer', 'fulltime');
    add('Sales Intern', 'internship');
    add('Google Summer of Code', 'program');
    rescoreAll(t.db, compileRules(defaults), profile, NOW);
    const items = previewItems(t.db);
    expect(items.map((i) => i.title).sort()).toEqual([
      'Machine Learning Intern',
      'Sales Intern',
      'Senior Backend Engineer',
    ]);
    // The preview scores exactly as the engine does after saving.
    const rows = scorePreview(items, defaults, profile, NOW);
    for (const r of rows) expect(r.result.score).toBe(r.item.score);
    expect(rows.every((r) => r.delta === 0)).toBe(true);
    // Each row says why: the out reason for a Skip, the strongest signals otherwise.
    const senior = rows.find((r) => r.item.title === 'Senior Backend Engineer')!;
    expect(senior.result.verdict).toBe('skip');
    expect(verdictReason(senior.result, 40)).toBe('Out: “Senior” in title');
    const ml = rows.find((r) => r.item.title === 'Machine Learning Intern')!;
    expect(verdictReason(ml.result, 40)).toBe(ml.result.breakdown.summary);
    const harsher = scorePreview(items, setImportance(defaults, 'role', 'off'), profile, NOW);
    expect(harsher.find((r) => r.item.title === 'Machine Learning Intern')!.delta).toBeLessThan(0);
  });
});

describe('rules page edits', () => {
  it('four factors, each with an importance; edits copy on write and stay valid', () => {
    expect(FACTORS.map((f) => f.id)).toEqual(['role', 'skills', 'internship', 'location']);
    for (const f of FACTORS) {
      const next = setImportance(defaults, f.id, 'off');
      expect(next.factors[f.id].importance).toBe('off');
      expect(defaults.factors[f.id].importance).not.toBe('off'); // copy on write
      expect(() => parseRules(next)).not.toThrow();
    }
    const strongEng = setGroupMatch(defaults, 2, 'strong');
    expect(strongEng.factors.role.groups[2]!.match).toBe('strong');
    expect(defaults.factors.role.groups[2]!.match).toBe('partial');
  });

  it('every list reads and writes its own part of the rules', () => {
    expect(new Set(LISTS.map((l) => l.id)).size).toBe(LISTS.length);
    for (const l of [...LISTS, roleGroupList(0)]) {
      const items = l.get(defaults);
      expect(items.length).toBeGreaterThan(0);
      const next = l.set(defaults, [...items, 'zz-new']);
      expect(l.get(next)).toContain('zz-new');
      expect(l.get(defaults)).not.toContain('zz-new'); // copy on write
      expect(() => parseRules(next)).not.toThrow();
      // No other list changed.
      for (const o of LISTS.filter((o) => o.id !== l.id))
        expect(o.get(next)).toEqual(o.get(defaults));
    }
  });

  it('strictness, comparison and the re-score summary', () => {
    expect(setStrictness(defaults, 'relaxed').strictness).toBe('relaxed');
    expect(sameRules(defaults, setStrictness(defaults, 'relaxed'))).toBe(false);
    expect(sameRules(defaults, structuredClone(defaults))).toBe(true);
    expect(rescoreSummary({ scored: 3, byVerdict: { apply: 1, maybe: 0, skip: 2 } })).toBe(
      'Re-scored 3: 1 apply, 0 maybe, 2 skip',
    );
  });
});
