import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/core/db/migrate';
import { getOpportunityDetail, upsertOpportunity } from '../src/core/db/opportunities';
import { insertSource } from '../src/core/db/sources';
import { loadSampleData } from '../src/core/dev/sample';
import { DEFAULT_TECH, DEFAULT_WHEN } from '../src/core/rules/defaults';
import {
  compileRules,
  originalSpan,
  scoreOpportunity,
  type ScoringInput,
  type ScoringProfile,
} from '../src/core/rules/engine';
import { profileFromSettings, SCORING_SETTING_KEYS } from '../src/core/rules/profile';
import { rescoreAll } from '../src/core/rules/rescore';
import { parseRules, type Rules } from '../src/core/rules/schema';
import { STRICTNESS } from '../src/core/rules/thresholds';
import { visaStance } from '../src/core/rules/visa';
import { monthIndex, periodFits, readLengths, readPeriods } from '../src/core/rules/when';
import { fold } from '../src/core/text';
import { STUDENT_SETTINGS, tempDb } from './helpers';

const NOW = new Date('2026-10-16T08:00:00.000Z');
const read = (rel: string) =>
  JSON.parse(readFileSync(join(__dirname, '..', rel), 'utf8')) as unknown;
const rulesRaw = read('seeds/rules.json') as Rules;
const rules = parseRules(rulesRaw);
const compiled = compileRules(rules);
const profile: ScoringProfile = profileFromSettings(STUDENT_SETTINGS);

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
const part = (r: ReturnType<typeof score>, id: string) =>
  r.breakdown.signals.find((s) => s.kind === 'fit' && s.id === id);

describe('rules file', () => {
  it('seeds/rules.json is valid; strictness picks the fit cut-offs', () => {
    expect(rules.version).toBe(3);
    expect(rules.strictness).toBe('normal');
    expect(STRICTNESS[rules.strictness]).toEqual({ apply: 70, maybe: 45 });
    expect(rules.when).toEqual(DEFAULT_WHEN);
    expect(() => parseRules({ ...rulesRaw, strictness: 'loose' })).toThrow();
    expect(() => parseRules({ ...rulesRaw, extra: 1 })).toThrow();
    expect(() => parseRules({ ...rulesRaw, when: { ...rules.when, from: '2027-13' } })).toThrow();
  });

  it('converts version 2 and version 1 rules (saved or synced) and keeps every list', () => {
    const v2 = read('fixtures/rules/rules-v2.json') as {
      factors: { role: { groups: { terms: string[] }[] }; skills: { terms: string[] } };
      bonuses: { visa: string[]; watchlist: string[] };
      out: { titleWords: string[]; workAuth: string[] };
      checks: unknown;
      regions: unknown;
    };
    const fromV2 = parseRules(v2);
    expect(fromV2.role.groups.map((g) => g.level)).toEqual(['top', 'good', 'some']);
    expect(fromV2.role.groups.map((g) => g.terms)).toEqual(
      v2.factors.role.groups.map((g) => g.terms),
    );
    expect(fromV2.skills.terms).toEqual(v2.factors.skills.terms);
    expect(fromV2.perks.visa).toEqual(v2.bonuses.visa);
    expect(fromV2.watchlist).toEqual(v2.bonuses.watchlist);
    expect(fromV2.out.titleWords).toEqual(v2.out.titleWords);
    expect(fromV2.out.workAuth).toEqual(v2.out.workAuth);
    expect(fromV2.checks).toEqual(v2.checks);
    expect(fromV2.regions).toEqual(v2.regions);
    // The new parts take the seed's values.
    expect(fromV2.when).toEqual(rules.when);
    expect(fromV2.access).toEqual(rules.access);
    expect(fromV2.out.otherRoles).toEqual(rules.out.otherRoles);
    // The seed's other-tools list is personal (tools you know moved to your skills).
    expect(fromV2.skills.tech).toEqual(DEFAULT_TECH);
    // The last version 1 seed converts to exactly the last version 2 seed, then on.
    expect(parseRules(read('fixtures/rules/rules-v1.json'))).toEqual(fromV2);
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

describe('when and how long (parser)', () => {
  const W = { from: monthIndex('2027-06'), to: monthIndex('2027-09') };
  const fits = (title: string, description = '') =>
    readPeriods(title, description, 2).map((p) => periodFits(p, W.from, W.to, 2));

  it('reads seasons, month ranges and start months with a year', () => {
    expect(fits('Software Engineer Intern (Summer 2027)')).toEqual([true]);
    expect(fits('Summer Internship Program 2027')).toEqual([true]);
    expect(fits('2027 Summer Intern')).toEqual([true]);
    expect(fits('Stage - Été 2027')).toEqual([true]);
    expect(fits('Intern (Fall 2026)')).toEqual([false]);
    expect(fits('Intern', 'Fall 2027 term.')).toEqual([false]); // one month inside the window
    expect(fits('Co-op (Winter 2027)')).toEqual([false]);
    expect(fits('Intern', 'From June to August 2027.')).toEqual([true]);
    expect(fits('Intern', 'From June 14 through August 6, 2027.')).toEqual([true]);
    expect(fits('Intern', 'Du juin au septembre 2027.')).toEqual([true]);
    expect(fits('Intern', 'Starting in January 2027.')).toEqual([false]);
    expect(fits('Intern', 'Start date: June 2027.')).toEqual([true]);
    expect(fits('Intern', 'À partir de juin 2027.')).toEqual([true]);
  });

  it('ignores dates that are not the internship period', () => {
    expect(readPeriods('Intern', 'Apply by March 31, 2027.', 2)).toEqual([]);
    expect(readPeriods('Intern', 'La société a été créée en 2019.', 2)).toEqual([]);
    expect(readPeriods('Intern', 'Founded in 2015, we raised in 2024.', 2)).toEqual([]);
    // A year in the title only counts when nothing else is stated.
    expect(readPeriods('Intern 2026', '', 2)).toMatchObject([{ yearOnly: true }]);
    expect(readPeriods('Intern 2026', 'Summer 2027.', 2)).toHaveLength(1);
  });

  it('reads lengths in months and weeks, not experience or schedules', () => {
    const l = (d: string) => readLengths('', d).map(({ min, max }) => [min, max]);
    expect(l('A 6-month internship.')).toEqual([[6, 6]]);
    expect(l('Stage de 6 mois.')).toEqual([[6, 6]]);
    expect(l('Six months, remote.')).toEqual([[6, 6]]);
    expect(l('Duration: 3 to 6 months.')).toEqual([[3, 6]]);
    expect(l('A 12-week program.')).toEqual([[2.8, 2.8]]);
    expect(l('6 months of experience with PyTorch.')).toEqual([]);
    expect(l('6+ months experience.')).toEqual([]);
    expect(l('Paid every 2 weeks; we shipped a lot in the past 6 months.')).toEqual([]);
    expect(l('€800 a month.')).toEqual([]);
    expect(l('Preferred duration: at least 6 months.')).toEqual([[6, 6]]);
    expect(l('You were in a team for at least 6 months.')).toEqual([]);
  });

  it('stays linear on long hostile input', () => {
    const t = `${'summer internship '.repeat(20_000)}${'june '.repeat(20_000)}${'6 '.repeat(20_000)}`;
    const start = performance.now();
    readPeriods(t, t, 2);
    readLengths(t, t);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('scoring details', () => {
  it('one score out of 100 from its parts; the summary explains it', () => {
    const r = score(input(byId('ml-intern-paris-visa')));
    expect(r.breakdown.version).toBe(3);
    expect(kinds(r, 'fit').map((s) => [s.id, s.state, s.points, s.max])).toEqual([
      ['role', undefined, 30, 30],
      ['access', 'yes', 25, 25],
      ['when', 'yes', 12, 12],
      ['length', 'unclear', 6, 8],
      ['skills', undefined, 15, 15],
      ['extras', undefined, 10, 10],
    ]);
    expect(r.breakdown.summary).toBe('AI/ML title, 3/3 tools, Summer 2027, watchlist');
    expect(r.score).toBe(98);
    // The parts add up to the score.
    const plain = score(input(byId('frontend-intern-paris')));
    expect(kinds(plain, 'fit').reduce((n, s) => n + s.points, 0)).toBe(plain.score);
  });

  it('the label is always the band the score is in, and out means no score', () => {
    const at = STRICTNESS.normal;
    for (const c of labelled) {
      const r = score(input(c));
      if (r.score === null) {
        expect(r.verdict, c.id).toBe('skip');
        expect(r.breakdown.summary, c.id).toMatch(/^Out: /);
        continue;
      }
      const band = r.score >= at.apply ? 'apply' : r.score >= at.maybe ? 'maybe' : 'skip';
      expect(r.verdict, c.id).toBe(band);
      expect(r.score, c.id).toBeLessThanOrEqual(100);
    }
  });

  it('a non-engineering role is out even with an AI word in the title', () => {
    const sales = score(input(byId('ai-sales-intern')));
    expect(sales.breakdown.summary).toBe('Out: “Sales” role, not engineering');
    // ...unless the title also names engineering work.
    const eng = score({ ...input(byId('ai-sales-intern')), title: 'Sales Engineer Intern' });
    expect(kinds(eng, 'out')).toEqual([]);
  });

  it('a period or length outside your window keeps an internship under Strong, never out', () => {
    const fall = score(input(byId('fall-2026-intern')));
    expect(fall.verdict).toBe('maybe');
    expect(kinds(fall, 'out')).toEqual([]);
    expect(part(fall, 'when')).toMatchObject({ state: 'no', points: 0 });
    expect(kinds(fall, 'check')[0]!.detail).toBe(
      'When: “Fall 2026” (Sep–Dec 2026), you are free Jun–Sep 2027',
    );
    const stage = score(input(byId('stage-ia-paris-fr')));
    expect(stage.breakdown.summary).toBe(
      'Check first: Length: “6 mois”, you can stay up to 3 months',
    );
    expect(stage.eligibilityNotes).toContain('Length: “6 mois”');
    // A month and year in the title is the start, with no "starting" word needed.
    expect(score(input(byId('stage-janvier-title-fr'))).breakdown.summary).toBe(
      'Check first: When: “Janvier 2027” (Jan–Feb 2027), you are free Jun–Sep 2027',
    );
    // Dates that are behind us are another matter: the posting was left online.
    const summer = { ...input(byId('fall-2026-intern')), title: 'Software Intern (Summer 2026)' };
    expect(score({ ...summer, description: 'Python.' })).toMatchObject({
      score: null,
      breakdown: { summary: 'Out: “Summer 2026” is over' },
    });
    // A longer stay allowed in the rules lets it in.
    const longer = compileRules({ ...rules, when: { ...rules.when, maxMonths: 6 } });
    expect(score(input(byId('stage-ia-paris-fr')), profile, longer).verdict).toBe('apply');
    // A PFE's length is not checked.
    const pfe = { ...input(byId('stage-ia-paris-fr')), opportunity_type: 'pfe' as const };
    expect(part(score(pfe), 'length')!.state).toBe('unclear');
  });

  it('a known country outside your table needs a visa; relocation help is no visa', () => {
    const sg = score(input(byId('ml-intern-singapore-visa-needed')));
    expect(part(sg, 'access')).toMatchObject({ state: 'unclear', points: 16 });
    expect(part(sg, 'access')!.detail).toMatch(/^Singapore: You need a visa/);
    const us = score(input(byId('ml-intern-us-relocation-only')));
    expect(part(us, 'access')).toMatchObject({ state: 'unclear', points: 4 });
    expect(us.breakdown.summary).toMatch(/^Check first: Work there: United States/);
    // A named visa still passes there.
    const sponsored = {
      ...input(byId('ml-intern-us-relocation-only')),
      description: 'Python and PyTorch. Visa sponsorship is available.',
    };
    expect(part(score(sponsored), 'access')).toMatchObject({ state: 'yes', points: 25 });
  });

  it('a place outside the regions you search is out; home and remote never are', () => {
    const europe = { ...profile, targetRegions: ['Europe'] };
    const us = score(input(byId('us-onsite-no-sponsorship-info')), europe);
    expect(us.score).toBeNull();
    expect(us.breakdown.summary).toBe('Out: United States: not where you search');
    expect(score(input(byId('software-intern-sfax')), europe).score).not.toBeNull();
    expect(score(input(byId('remote-emea-open')), europe).score).not.toBeNull();
  });

  it('where you can work: remote limits, hard countries and visa help', () => {
    expect(score(input(byId('remote-us-only'))).breakdown.summary).toBe(
      'Out: Remote only from “US”, not where you live',
    );
    expect(part(score(input(byId('remote-emea-open'))), 'access')).toMatchObject({
      state: 'yes',
      detail: 'Remote from “EMEA”, open to you',
    });
    const us = score(input(byId('us-onsite-no-sponsorship-info')));
    expect(us.verdict).toBe('maybe');
    expect(us.breakdown.summary).toMatch(/^Check first: Work there: United States/);
    // Visa help in the posting opens a hard country.
    const sponsored = score({
      ...input(byId('us-onsite-no-sponsorship-info')),
      description: 'LLM evaluation with Python and PyTorch. Summer 2027. We sponsor visas.',
    });
    expect(sponsored.verdict).toBe('apply');
    // France is easy; Germany passes with a visa note.
    expect(part(score(input(byId('frontend-intern-paris'))), 'access')!.state).toBe('yes');
    const berlin = score(input(byId('fullstack-intern-berlin')));
    expect(part(berlin, 'access')!.state).toBe('unclear');
    expect(berlin.verdict).toBe('apply');
    expect(berlin.eligibilityNotes).toMatch(/^Work there: Germany\. You need a visa/);
  });

  it('reads the country from the city, and relocation help is not called a visa', () => {
    const paris = input(byId('frontend-intern-paris'));
    const la = score({ ...paris, location: 'Los Altos, CA' });
    expect(part(la, 'access')).toMatchObject({ points: 4 });
    expect(part(la, 'access')!.detail).toMatch(/^United States/);
    const title = 'Software Engineer Intern (2027) - Austin, TX';
    const austin = score({ ...paris, title, location: 'In-Office' });
    expect(part(austin, 'access')!.detail).toMatch(/^United States/);
    const help = 'React. We offer relocation assistance.';
    const london = score({ ...paris, location: 'London', description: help });
    expect(part(london, 'access')).toMatchObject({ points: 20, state: 'unclear' });
    expect(london.breakdown.summary).toContain('relocation help');
  });

  it('"Masters or PhD" takes master\'s students; "PhD intern" does not', () => {
    const ml = input(byId('ml-intern-paris-visa'));
    const both = { ...ml, title: 'AI Scientist (Internship, Masters or PhD)' };
    expect(score(both).verdict).toBe('apply');
    expect(score({ ...ml, title: 'AI Scientist Intern (PhD)' }).verdict).toBe('skip');
  });

  it('reads software titles in French and German', () => {
    const paris = input(byId('frontend-intern-paris'));
    for (const title of [
      "STAGE - Développement d'un ordonnanceur en Python",
      'Stage - Développement logiciel',
      'Praktikum Softwareentwicklung',
    ]) {
      expect([title, score({ ...paris, title }).verdict]).not.toEqual([title, 'skip']);
    }
  });

  it('remote, but listed under a US city: ask first', () => {
    const remote = { ...input(byId('frontend-intern-paris')), remote_type: 'remote' as const };
    const sf = score({ ...remote, location: 'San Francisco, California' });
    expect(part(sf, 'access')).toMatchObject({ points: 8, state: 'unclear' });
    expect(sf.score).toBeLessThan(70);
    for (const location of ['Remote', 'Remote (worldwide)', 'Paris', 'US or anywhere']) {
      expect(part(score({ ...remote, location }), 'access')!.points).toBeGreaterThanOrEqual(18);
    }
    const sponsored = { ...remote, location: 'San Francisco', description: 'We sponsor visas.' };
    expect(part(score(sponsored), 'access')).toMatchObject({ points: 25 });
  });

  it('visa sentences are judged whole: refused, open or offered', () => {
    const kinds: Record<string, string[]> = {
      no: [
        'U.S. Person status is required, and TNC does not provide visa sponsorship for these roles.',
        'This position is ineligible for visa sponsorship.',
        'Please note that we are unable to provide visa sponsorship for this position.',
        'Legally authorized to work in the U.S. without requiring current or future visa sponsorship.',
        'You must not require sponsorship for employment now or in the future.',
        "The right to work in the UK (we can't sponsor visas)",
        'Visa sponsorship available: no',
        'We are unable to offer any type of employment-based immigration sponsorship.',
      ],
      maybe: [
        'Relocation and visa support may be considered individually.',
        'Lucid may but is not obligated to sponsor foreign national employees.',
      ],
      yes: [
        'We sponsor US visas',
        'Candidates requiring visa sponsorship are welcome to apply',
        'Benefits\n- Visa sponsorship\n- Medical',
        'International students: air tickets, visa support, and temporary housing will be provided',
        'Visa sponsorship is not required to apply; we arrange your visa.',
      ],
      mentioned: [
        'Visa sponsorship is not specified.',
        'Your authorization to receive technology without sponsorship for an export license.',
        'If you are eligible to work without sponsorship, we encourage you to apply.',
      ],
    };
    for (const [kind, texts] of Object.entries(kinds)) {
      for (const t of texts) expect([t, visaStance(fold(t))?.kind]).toEqual([t, kind]);
    }
    for (const t of ['Work with clinical trial sponsors.', 'Company-sponsored lunches.', 'React']) {
      expect([t, visaStance(fold(t))]).toEqual([t, null]);
    }
  });

  it('a refused visa puts a posting out; "may be considered" is not called visa help', () => {
    const paris = input(byId('frontend-intern-paris'));
    const at = (location: string, description: string) =>
      score({ ...paris, location, description: `React. ${description}` });
    const refused = at('Cardiff, Wales', 'We are unable to provide visa sponsorship.');
    expect(refused).toMatchObject({ verdict: 'skip', score: null });
    expect(refused.eligibilityNotes).toContain('unable to provide visa sponsorship');
    const open = at('London', 'Visa support may be considered individually.');
    expect(part(open, 'access')).toMatchObject({ points: 20, state: 'unclear' });
    const us = at('San Francisco, CA', 'Visa support may be considered individually.');
    expect(part(us, 'access')).toMatchObject({ points: 4 });
    const none = at('London', 'We are unable to provide relocation assistance.');
    expect(part(none, 'access')).toMatchObject({ points: 16 });
  });

  it('skills are coverage of the tools named, counted once each', () => {
    const r = score({
      ...input(byId('fullstack-intern-berlin')),
      description: 'Node.js, React, Java, Kotlin, Kafka and AWS.',
    });
    const skills = kinds(r, 'fit').find((s) => s.id === 'skills')!;
    expect(skills.detail).toBe(
      '3 of 6 tools named are yours: Node.js, React, AWS · not yours: Java, Kotlin, Kafka',
    );
    expect(skills.points).toBe(8);
  });

  it('out reasons lead the summary, and an out posting has no score', () => {
    const senior = score(input(byId('senior-ml-engineer')));
    expect(senior).toMatchObject({ verdict: 'skip', score: null });
    expect(senior.breakdown.summary).toBe('Out: Not an internship (you search internships only)');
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

  it('a check keeps the score just under Strong and says what to check', () => {
    const gpa = score(input(byId('ugrip-gpa')));
    expect(gpa.score).toBe(69);
    expect(gpa.verdict).toBe('maybe');
    expect(gpa.breakdown.summary).toBe('Check first: GPA: “CGPA of 3.5/4” asked');
    expect(gpa.eligibilityNotes).toBe(
      'GPA requirement: “CGPA of 3.5/4” requested. Your 15/20 is unverified',
    );
    const noGrade = score(input(byId('ugrip-gpa')), { ...profile, gradeRaw: '' });
    expect(noGrade.eligibilityNotes).toBe(
      'GPA requirement: “CGPA of 3.5/4” requested. Compare it with your own',
    );
    const auth = score(input(byId('authorized-to-work-us')));
    expect(auth.eligibilityNotes).toMatch(
      /^Work authorization: “must be authorized to work” may exclude you/,
    );
    const pfe = score(input(byId('pfe-rl-tunis-watchlist')));
    expect(pfe.eligibilityNotes).toBe(
      'School agreement: “Convention de stage” mentioned. Check with your school before applying',
    );
    expect(pfe.verdict).toBe('apply'); // an agreement note is information, not a check
  });

  it('strictness moves where Strong starts', () => {
    const relaxed = compileRules({ ...rules, strictness: 'relaxed' });
    expect(score(input(byId('data-engineer-intern-tunis')), profile, relaxed).verdict).toBe(
      'apply',
    );
    const strict = compileRules({ ...rules, strictness: 'strict' });
    const devops = input(byId('devops-intern-warsaw'));
    expect(score(devops).verdict).toBe('apply');
    expect(score(devops, profile, strict).verdict).toBe('maybe');
  });

  it('DevOps and cloud titles are Top roles; cloud tools you know count as yours', () => {
    const cloud = score(input(byId('cloud-engineer-intern-aws')));
    expect(part(cloud, 'role')!.points).toBe(30);
    expect(part(cloud, 'skills')!.points).toBe(15);
    expect(cloud.breakdown.summary).toMatch(/^DevOps\/Cloud title, Netherlands, 4\/4 tools/);
    // GCP and Azure are not yours: they lower coverage instead.
    const gcp = part(score(input(byId('infra-intern-gcp-only'))), 'skills')!;
    expect(gcp.detail).toMatch(/^0 of \d+ tools named are yours/);
  });

  it('search mode "both" keeps regular jobs; "internships" puts them out', () => {
    const job = input(byId('fulltime-backend-not-internship'));
    expect(score(job).verdict).toBe('skip');
    const all = score(job, { ...profile, searchMode: 'both' });
    expect(kinds(all, 'out')).toEqual([]);
    expect(all.verdict).not.toBe('skip');
  });

  it('a remote-only or on-site-only preference puts the other workplace out', () => {
    const onsite = input(byId('cv-research-intern-london-visa'));
    expect(score(onsite, { ...profile, remotePreference: 'remote_only' }).breakdown.summary).toBe(
      'Out: on-site, not the workplace you search',
    );
    const remote = input(byId('remote-emea-open'));
    expect(score(remote, { ...profile, remotePreference: 'onsite_only' }).verdict).toBe('skip');
  });

  it('student titles may contain "manager" (a lesser role) but never "senior"', () => {
    const pm = score(input(byId('product-manager-intern-allowed')));
    expect(pm.verdict).toBe('maybe');
    expect(kinds(pm, 'fit')[0]).toMatchObject({
      points: 12,
      detail: '“AI” in title, but a “Manager” role',
    });
    const seniorIntern = { ...input(byId('ml-intern-paris-visa')), title: 'Senior ML Intern' };
    expect(score(seniorIntern).verdict).toBe('skip');
  });

  it('matches accents both ways and on word boundaries', () => {
    expect(fold('Développeur Back-End')).toBe('developpeur back-end');
    const both = { ...profile, searchMode: 'both' as const };
    const role = (o: ScoringInput) => part(score(o, both), 'role')!.points;
    const fr = { ...input(byId('software-intern-sfax')), title: 'Developpeur backend stagiaire' };
    expect(role(fr)).toBeGreaterThan(0);
    const internal = {
      ...input(byId('fulltime-backend-not-internship')),
      title: 'Internal Tools Specialist',
    };
    expect(role(internal)).toBe(0);
  });

  it('quotes matched terms from the original text when fold changes the length', () => {
    // "…" folds to "...": positions after it used to shift ("Python" came out as "thon").
    const text = 'We scale… fast. ﬁne-tuning. Strong Python and PyTorch skills.';
    const folded = fold(text);
    const at = folded.indexOf('python');
    expect(originalSpan(text, folded, at, 'python'.length)).toBe('Python');
    expect(originalSpan(text, folded, folded.indexOf('fine'), 4)).toBe('ﬁne');
    expect(originalSpan('Plain Python', 'plain python', 6, 6)).toBe('Python');
    const o = { ...input(byId('ml-intern-paris-visa')), description: `${text} Summer… 2027` };
    expect(part(score(o), 'skills')!.detail).toContain('Python, PyTorch');
  });

  it('freshness and a future deadline do not move the score', () => {
    const base = input(byId('frontend-intern-paris'));
    const later = score({
      ...base,
      deadline_at: new Date(NOW.getTime() + 30 * 86_400_000).toISOString(),
    });
    expect(later.score).toBe(score(base).score);
    expect(score({ ...base, posted_at: '2026-04-01T00:00:00.000Z' }).score).toBe(score(base).score);
    // Over a year old is a warning: many of those were filled long ago.
    const old = score({
      ...input(byId('sre-intern-paris')),
      posted_at: '2025-01-01T00:00:00.000Z',
    });
    expect(old).toMatchObject({ verdict: 'maybe', score: 69 });
    expect(old.breakdown.summary).toMatch(/^Check first: Posted 21 months ago/);
  });

  it('settings keys that change scores', () => {
    expect(SCORING_SETTING_KEYS).toContain('targetRegions');
    expect(profileFromSettings(STUDENT_SETTINGS).gradeRaw).toBe('15/20');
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
    heavier.role.groups.find((g) => g.label === 'Engineering title')!.level = 'top';
    rescoreAll(t.db, compileRules(heavier), profile, NOW);
    const after = getOpportunityDetail(t.db, id)!;
    expect(after.verdict).toBe('apply');
    expect(after.breakdown?.signals.find((s) => s.id === 'role')).toMatchObject({
      kind: 'fit',
      points: 30,
    });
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
