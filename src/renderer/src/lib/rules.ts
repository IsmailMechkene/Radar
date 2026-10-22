// Rules page: which parts of the rules are editable and how. Pure; the engine scores the preview.
import {
  compileRules,
  scoreOpportunity,
  type ScoreResult,
  type ScoringProfile,
} from '../../../core/rules/engine';
import type { Importance, Rules, Strictness } from '../../../core/rules/schema';
import type { PreviewItem } from '../../../core/rules/store';

/** Copy-on-write helpers keep the draft immutable (React state). */
const clone = (r: Rules): Rules => structuredClone(r);

export type FactorId = keyof Rules['factors'];

export const IMPORTANCE_SEGMENTS: readonly { value: Importance; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
];

export const STRICTNESS_SEGMENTS: readonly { value: Strictness; label: string }[] = [
  { value: 'relaxed', label: 'Relaxed' },
  { value: 'normal', label: 'Normal' },
  { value: 'strict', label: 'Strict' },
];

export interface FactorDef {
  id: FactorId;
  label: string;
  description: string;
  /** The keyword list rated by this factor (role has its groups instead). */
  list?: string;
}

export const FACTORS: FactorDef[] = [
  {
    id: 'role',
    label: 'Role',
    description: 'What the title says. Your roles from Settings always count as strong.',
  },
  {
    id: 'skills',
    label: 'Skills',
    description: 'Your skill keywords in the posting. Three or more is strong.',
    list: 'skills',
  },
  {
    id: 'internship',
    label: 'Internship',
    description: 'Internship, PFE or program is strong; a junior role or a student word partial.',
    list: 'internship',
  },
  {
    id: 'location',
    label: 'Location',
    description: 'In a target region from Settings, and the workplace you prefer.',
  },
];

export function setImportance(r: Rules, id: FactorId, v: Importance): Rules {
  const next = clone(r);
  next.factors[id].importance = v;
  return next;
}

export function setStrictness(r: Rules, v: Strictness): Rules {
  return { ...clone(r), strictness: v };
}

/** A role group counts as a strong or a partial role match. */
export function setGroupMatch(r: Rules, index: number, match: 'strong' | 'partial'): Rules {
  const next = clone(r);
  next.factors.role.groups[index]!.match = match;
  return next;
}

export interface ListDef {
  id: string;
  title: string;
  description: string;
  noun: string;
  tone: 'default' | 'danger';
  get: (r: Rules) => string[];
  set: (r: Rules, items: string[]) => Rules;
}

function list(
  def: Omit<ListDef, 'get' | 'set'>,
  get: (r: Rules) => string[],
  put: (r: Rules, items: string[]) => void,
): ListDef {
  return {
    ...def,
    get,
    set: (r, items) => {
      const next = clone(r);
      put(next, items);
      return next;
    },
  };
}

export function roleGroupList(index: number): ListDef {
  return list(
    { id: `role-${index}`, title: '', description: '', noun: 'keyword', tone: 'default' },
    (r) => r.factors.role.groups[index]?.terms ?? [],
    (r, items) => {
      r.factors.role.groups[index]!.terms = items;
    },
  );
}

export const LISTS: ListDef[] = [
  list(
    {
      id: 'titleWords',
      title: 'Title words',
      description: 'A title with one of these words is out',
      noun: 'word',
      tone: 'danger',
    },
    (r) => r.out.titleWords,
    (r, items) => {
      r.out.titleWords = items;
    },
  ),
  list(
    {
      id: 'allowedInStudentTitles',
      title: 'Allowed in intern titles',
      description: 'Keep “Product Manager Intern” in, as a partial role match',
      noun: 'word',
      tone: 'default',
    },
    (r) => r.out.allowedInStudentTitles,
    (r, items) => {
      r.out.allowedInStudentTitles = items;
    },
  ),
  list(
    {
      id: 'workAuthOut',
      title: 'Work authorization that excludes you',
      description: '“US persons only”, “unable to sponsor”',
      noun: 'phrase',
      tone: 'danger',
    },
    (r) => r.out.workAuth,
    (r, items) => {
      r.out.workAuth = items;
    },
  ),
  list(
    {
      id: 'spokenLanguages',
      title: 'Languages you work in',
      description: 'A posting that requires another language is out',
      noun: 'language',
      tone: 'default',
    },
    (r) => r.out.spokenLanguages,
    (r, items) => {
      r.out.spokenLanguages = items;
    },
  ),
  list(
    { id: 'skills', title: 'Skills', description: '', noun: 'keyword', tone: 'default' },
    (r) => r.factors.skills.terms,
    (r, items) => {
      r.factors.skills.terms = items;
    },
  ),
  list(
    { id: 'internship', title: 'Student words', description: '', noun: 'keyword', tone: 'default' },
    (r) => r.factors.internship.terms,
    (r, items) => {
      r.factors.internship.terms = items;
    },
  ),
  list(
    {
      id: 'visa',
      title: 'Visa friendly',
      description: 'Sponsorship or relocation mentioned',
      noun: 'phrase',
      tone: 'default',
    },
    (r) => r.bonuses.visa,
    (r, items) => {
      r.bonuses.visa = items;
    },
  ),
  list(
    {
      id: 'watchlist',
      title: 'Watchlist company',
      description: 'A company you follow',
      noun: 'company',
      tone: 'default',
    },
    (r) => r.bonuses.watchlist,
    (r, items) => {
      r.bonuses.watchlist = items;
    },
  ),
  list(
    {
      id: 'workAuthCheck',
      title: 'Work authorization unclear',
      description: '“must be authorized to work”, “right to work in”',
      noun: 'phrase',
      tone: 'default',
    },
    (r) => r.checks.workAuth,
    (r, items) => {
      r.checks.workAuth = items;
    },
  ),
  list(
    {
      id: 'experience',
      title: 'Experience asked',
      description: '“5+ years”',
      noun: 'phrase',
      tone: 'default',
    },
    (r) => r.checks.experience,
    (r, items) => {
      r.checks.experience = items;
    },
  ),
  list(
    {
      id: 'agreement',
      title: 'School agreement',
      description: 'Only noted on the posting; it never holds the verdict',
      noun: 'phrase',
      tone: 'default',
    },
    (r) => r.checks.agreement,
    (r, items) => {
      r.checks.agreement = items;
    },
  ),
];

export const listById = (id: string) => LISTS.find((l) => l.id === id);

/** Lists cannot be emptied (the rules schema needs at least one term). */
export const canRemove = (items: readonly string[]) => items.length > 1;

export function sameRules(a: Rules, b: Rules): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export const signed = (v: number) => (v > 0 ? `+${v}` : String(v));

export interface PreviewRow {
  item: PreviewItem;
  result: ScoreResult;
  delta: number | null;
  /** The saved verdict differs from the one these rules give. */
  verdictChanged: boolean;
}

/** Scores the preview postings with draft rules, exactly as the engine will after saving. */
export function scorePreview(
  items: readonly PreviewItem[],
  rules: Rules,
  profile: ScoringProfile,
  now: Date,
): PreviewRow[] {
  const compiled = compileRules(rules);
  return items.map((item) => {
    const result = scoreOpportunity(item, compiled, profile, now);
    return {
      item,
      result,
      delta: item.score === null ? null : result.score - item.score,
      verdictChanged: item.verdict !== null && item.verdict !== result.verdict,
    };
  });
}

/**
 * One line under a preview row: why it got its verdict. The summary already leads with why a
 * posting is out or what to check; a low score says so; a check under Apply is named too.
 */
export function verdictReason(result: ScoreResult, maybeFrom: number): string {
  const { summary, signals } = result.breakdown;
  if (summary.startsWith('Out: ') || summary.startsWith('Check first: ')) return summary;
  if (result.verdict === 'skip') return `Under Maybe (${maybeFrom}) · ${summary}`;
  const check = signals.find((s) => s.kind === 'check');
  return check ? `${summary} · check ${check.detail}` : summary;
}

/** "Re-scored 377: 6 apply, 2 maybe, 369 skip" */
export function rescoreSummary(
  r: { scored: number; byVerdict: Record<string, number> } | null,
): string {
  if (!r) return 'Nothing to re-score';
  const v = r.byVerdict;
  return `Re-scored ${r.scored}: ${v['apply'] ?? 0} apply, ${v['maybe'] ?? 0} maybe, ${v['skip'] ?? 0} skip`;
}
