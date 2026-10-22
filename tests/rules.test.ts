import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/core/db/migrate';
import { getOpportunityDetail, upsertOpportunity } from '../src/core/db/opportunities';
import { insertSource } from '../src/core/db/sources';
import { loadSampleData } from '../src/core/dev/sample';
import {
  BONUS_POINTS,
  compileRules,
  fold,
  originalSpan,
  scoreOpportunity,
  type ScoringInput,
  type ScoringProfile,
} from '../src/core/rules/engine';
import { profileFromSettings, SCORING_SETTING_KEYS } from '../src/core/rules/profile';
import { rescoreAll } from '../src/core/rules/rescore';
import { parseRules, type Rules } from '../src/core/rules/schema';
import { STRICTNESS } from '../src/core/rules/thresholds';
import { DEFAULT_SETTINGS } from '../src/core/settings/schema';
import { tempDb } from './helpers';

const NOW = new Date('2026-10-16T08:00:00.000Z');
const read = (rel: string) =>
  JSON.parse(readFileSync(join(__dirname, '..', rel), 'utf8')) as unknown;
const rulesRaw = read('seeds/rules.json') as Rules;
const rules = parseRules(rulesRaw);
const compiled = compileRules(rules);
const profile: ScoringProfile = profileFromSettings(DEFAULT_SETTINGS);

interface LabelledCase extends Omit<ScoringInput, 'posted_at' | 'first_seen_at' | 'deadline_at'> {
  id: string;
  expected: 'apply' | 'maybe' | 'skip';
  /** Held at Maybe by an eligibility check. */
  check?: boolean;
  posted_days_ago: number;
}
const labelled = (read('fixtures/rules/labelled-postings.json') as { cases: LabelledCase[] }).cases;

function input(c: LabelledCase): ScoringInput {
  const posted = new Date(NOW.getTime() - c.posted_days_ago * 86_400_000).toISOString();
  return { ...c, posted_at: posted, first_seen_at: posted, deadline_at: null };
}
const byId = (id: string) => labelled.find((c) => c.id === id)!;
const score = (o: ScoringInput, p: ScoringProfile = profile, c = compiled) =>
  scoreOpportunity(o, c, p, NOW);
const kinds = (r: ReturnType<typeof score>, kind: string) =>
  r.breakdown.signals.filter((s) => s.kind === kind);

describe('rules file', () => {
  it('seeds/rules.json is valid; strictness picks the thresholds', () => {
    expect(rules.strictness).toBe('normal');
    expect(STRICTNESS[rules.strictness]).toEqual({ apply: 65, maybe: 40 });
    expect(() => parseRules({ ...rulesRaw, strictness: 'loose' })).toThrow();
    expect(() => parseRules({ ...rulesRaw, extra: 1 })).toThrow();
  });

  it('converts version 1 rules (saved or synced) and keeps every list', () => {
    // The last version 1 seed converts to exactly today's seed.
    expect(parseRules(read('fixtures/rules/rules-v1.json'))).toEqual(rules);
  });
});

describe('labelled postings (SPEC M4)', () => {
  it('has at least 30 labelled postings covering every verdict and the checks', () => {
    expect(labelled.length).toBeGreaterThanOrEqual(30);
    expect(new Set(labelled.map((c) => c.expected))).toEqual(new Set(['apply', 'maybe', 'skip']));
    expect(labelled.some((c) => c.check)).toBe(true);
  });

  it.each(labelled.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const r = score(input(c));
    expect(r.verdict).toBe(c.expected);
    expect(kinds(r, 'check').length > 0).toBe(c.check ?? false);
  });
});

describe('scoring details', () => {
  it('four factors weighted by importance, bonuses on top; the summary explains it', () => {
    const r = score(input(byId('ml-intern-paris-visa')));
    expect(r.breakdown.version).toBe(2);
    expect(kinds(r, 'factor').map((s) => [s.id, s.importance, s.rating])).toEqual([
      ['role', 'high', 'strong'],
      ['internship', 'low', 'strong'],
      ['skills', 'normal', 'strong'],
      ['location', 'low', 'strong'],
    ]);
    expect(kinds(r, 'bonus').map((s) => [s.id, s.points, s.detail])).toEqual([
      ['visa', 10, '“We sponsor”'],
      ['watchlist', 5, 'On your watchlist'],
    ]);
    expect(r.breakdown.summary).toBe('AI/ML title, Python + PyTorch, internship, remote');
    // Factors alone add up to the score when no bonus applies.
    const plain = score(input(byId('frontend-intern-paris')));
    expect(plain.breakdown.signals.reduce((n, s) => n + s.points, 0)).toBe(plain.score);
  });

  it('importance moves the score; Off removes a factor', () => {
    const base = input(byId('data-engineer-intern-tunis'));
    const offLocation = structuredClone(rules);
    offLocation.factors.location.importance = 'off';
    const before = score(base);
    const after = score(base, profile, compileRules(offLocation));
    expect(kinds(after, 'factor').find((s) => s.id === 'location')!.points).toBe(0);
    expect(after.score).not.toBe(before.score);
    const allOff = structuredClone(rules);
    for (const f of Object.values(allOff.factors)) f.importance = 'off';
    // Only the watchlist bonus is left (Entrelacs).
    expect(score(base, profile, compileRules(allOff)).score).toBe(BONUS_POINTS.watchlist);
  });

  it('out reasons lead the summary; out postings keep a score for sorting', () => {
    const senior = score(input(byId('senior-ml-engineer')));
    expect(senior.verdict).toBe('skip');
    expect(senior.breakdown.summary).toBe('Out: “Senior” in title');
    expect(senior.score).toBeGreaterThan(0);
    const lock = score(input(byId('us-persons-only')));
    expect(kinds(lock, 'out').map((s) => s.detail)).toEqual([
      'Work authorization: “US persons only”',
    ]);
    const passed = score({
      ...input(byId('frontend-intern-paris')),
      deadline_at: new Date(NOW.getTime() - 86_400_000).toISOString(),
    });
    expect(passed.breakdown.summary).toBe('Out: Deadline passed');
  });

  it('a check holds a high score at Maybe and says what to check', () => {
    const gpa = score(input(byId('ugrip-gpa')));
    expect(gpa.score).toBeGreaterThanOrEqual(65);
    expect(gpa.verdict).toBe('maybe');
    expect(gpa.breakdown.summary).toBe('Check first: GPA: “CGPA of 3.5/4” asked');
    expect(gpa.eligibilityNotes).toBe(
      'GPA requirement: “CGPA of 3.5/4” requested. Your 15/20 is unverified',
    );
    const auth = score(input(byId('authorized-to-work-us')));
    expect(auth.eligibilityNotes).toBe(
      'Work authorization: “must be authorized to work” may exclude you',
    );
    const pfe = score(input(byId('pfe-rl-tunis-watchlist')));
    expect(pfe.eligibilityNotes).toBe(
      'School agreement: “Convention de stage” mentioned. Check with your school before applying',
    );
    expect(pfe.verdict).toBe('apply'); // an agreement note is information, not a check
  });

  it('strictness moves where Apply starts', () => {
    const devops = input(byId('devops-intern-warsaw'));
    expect(score(devops).verdict).toBe('maybe');
    const relaxed = compileRules({ ...rules, strictness: 'relaxed' });
    expect(score(devops, profile, relaxed).verdict).toBe('apply');
    const strict = compileRules({ ...rules, strictness: 'strict' });
    const ds = input(byId('right-to-work-uk'));
    expect(score(ds).verdict).toBe('maybe');
    expect(score(ds, profile, strict).verdict).toBe('skip');
  });

  it('search mode "all" keeps regular jobs; "internships" puts them out', () => {
    const job = input(byId('fulltime-backend-not-internship'));
    expect(score(job).verdict).toBe('skip');
    const all = score(job, { ...profile, searchMode: 'all' });
    expect(all.verdict).toBe('apply');
    expect(kinds(all, 'out')).toEqual([]);
  });

  it('a remote-only or on-site-only preference puts the other workplace out', () => {
    const onsite = input(byId('cv-research-intern-london-visa'));
    expect(score(onsite, { ...profile, remotePreference: 'remote_only' }).breakdown.summary).toBe(
      'Out: on-site (you want remote only)',
    );
    const remote = input(byId('backend-intern-remote-eu'));
    expect(score(remote, { ...profile, remotePreference: 'onsite_only' }).verdict).toBe('skip');
  });

  it('student titles may contain "manager" (a partial role) but never "senior"', () => {
    const pm = score(input(byId('product-manager-intern-allowed')));
    expect(pm.verdict).toBe('maybe');
    expect(kinds(pm, 'factor')[0]).toMatchObject({
      rating: 'partial',
      detail: '“AI” in title, but a “Manager” role',
    });
    const seniorIntern = { ...input(byId('ml-intern-paris-visa')), title: 'Senior ML Intern' };
    expect(score(seniorIntern).verdict).toBe('skip');
  });

  it('matches accents both ways and on word boundaries', () => {
    expect(fold('Développeur Back-End')).toBe('developpeur back-end');
    const fr = { ...input(byId('software-intern-sfax')), title: 'Developpeur backend stagiaire' };
    expect(score(fr).breakdown.signals[0]!.points).toBeGreaterThan(0);
    const internal = {
      ...input(byId('fulltime-backend-not-internship')),
      title: 'Internal Tools Specialist',
    };
    expect(score(internal).breakdown.signals[0]!.points).toBe(0);
  });

  it('quotes matched terms from the original text when fold changes the length', () => {
    // "…" folds to "...": positions after it used to shift ("Python" came out as "thon").
    const text = 'We scale… fast. ﬁne-tuning. Strong Python and PyTorch skills.';
    const folded = fold(text);
    const at = folded.indexOf('python');
    expect(originalSpan(text, folded, at, 'python'.length)).toBe('Python');
    expect(originalSpan(text, folded, folded.indexOf('fine'), 4)).toBe('ﬁne');
    expect(originalSpan('Plain Python', 'plain python', 6, 6)).toBe('Python');
    const o = { ...input(byId('ml-intern-paris-visa')), description: text };
    expect(score(o).breakdown.summary).toContain('Python + PyTorch');
  });

  it('freshness and a future deadline no longer move the score', () => {
    const base = input(byId('frontend-intern-paris'));
    const later = score({
      ...base,
      deadline_at: new Date(NOW.getTime() + 30 * 86_400_000).toISOString(),
    });
    const old = score({ ...base, posted_at: '2025-01-01T00:00:00.000Z' });
    expect(later.score).toBe(score(base).score);
    expect(old.score).toBe(score(base).score);
  });

  it('settings keys that change scores', () => {
    expect(SCORING_SETTING_KEYS).toContain('targetRegions');
    expect(profileFromSettings(DEFAULT_SETTINGS).gradeRaw).toBe('15/20');
  });
});

describe('rescoreAll', () => {
  let t: ReturnType<typeof tempDb>;
  beforeEach(() => {
    t = tempDb();
    migrate(t.db);
  });
  afterEach(() => t.cleanup());

  function store(c: LabelledCase): number {
    const src = insertSource(
      t.db,
      { kind: 'ashby', name: `Board ${c.id}`, access_method: 'api' },
      NOW,
    );
    const i = input(c);
    return upsertOpportunity(
      t.db,
      {
        dedupe_key: c.id,
        source_id: src.id,
        org: i.org,
        title: i.title,
        location: i.location,
        remote_type: i.remote_type,
        opportunity_type: i.opportunity_type,
        language: i.language,
        url: `https://example.com/${c.id}`,
        description: i.description,
        posted_at: i.posted_at,
      },
      NOW,
    ).opportunity.id;
  }

  it('changing the rules changes the verdict after re-score (SPEC M4)', () => {
    const id = store(byId('data-engineer-intern-tunis'));
    expect(rescoreAll(t.db, compiled, profile, NOW).byVerdict.maybe).toBe(1);
    expect(getOpportunityDetail(t.db, id)!.verdict).toBe('maybe');

    const heavier: Rules = structuredClone(rules);
    heavier.factors.role.groups.find((g) => g.label === 'Engineering title')!.match = 'strong';
    rescoreAll(t.db, compileRules(heavier), profile, NOW);
    const after = getOpportunityDetail(t.db, id)!;
    expect(after.verdict).toBe('apply');
    expect(after.breakdown?.signals[0]).toMatchObject({ id: 'role', rating: 'strong' });
  });

  it('stores flags, is idempotent and leaves development sample rows alone', () => {
    // Stored as an internship: program postings are left unscored by rescoreAll.
    const id = store({ ...byId('ugrip-gpa'), opportunity_type: 'internship' });
    loadSampleData(t.db, read('fixtures/sample-opportunities.json'), NOW);
    const first = rescoreAll(t.db, compiled, profile, NOW);
    expect(first.scored).toBe(1);
    const row = getOpportunityDetail(t.db, id)!;
    expect(row.verdict).toBe('maybe');
    expect(row.eligibility_notes).toMatch(/^GPA requirement/);
    expect(rescoreAll(t.db, compiled, profile, NOW)).toEqual(first);
    const sampleScores = t.db
      .prepare(
        "SELECT o.score FROM opportunities o JOIN sources s ON s.id = o.source_id WHERE s.kind = 'sample' ORDER BY o.score DESC LIMIT 1",
      )
      .pluck()
      .get();
    expect(sampleScores).toBe(92); // the fixture's own score
  });
});
