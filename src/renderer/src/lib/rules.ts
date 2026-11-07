// Rules page (rules version 3): which parts of the rules are editable and how. Pure; the engine
// scores the preview.
import {
  compileRules,
  FIT_MAX,
  PERK_POINTS,
  ROLE_POINTS,
  scoreOpportunity,
  type ScoreResult,
  type ScoringProfile,
} from '../../../core/rules/engine';
import type { Access, RoleLevel, Rules, Strictness } from '../../../core/rules/schema';
import type { PreviewItem } from '../../../core/rules/store';

/** Copy-on-write helpers keep the draft immutable (React state). */
const clone = (r: Rules): Rules => structuredClone(r);

export const STRICTNESS_SEGMENTS: readonly { value: Strictness; label: string }[] = [
  { value: 'relaxed', label: 'Relaxed' },
  { value: 'normal', label: 'Normal' },
  { value: 'strict', label: 'Strict' },
];

export const LEVEL_SEGMENTS: readonly { value: RoleLevel; label: string }[] = [
  { value: 'top', label: `Top ${ROLE_POINTS.top}` },
  { value: 'good', label: `Good ${ROLE_POINTS.good}` },
  { value: 'some', label: `Some ${ROLE_POINTS.some}` },
];

export const ACCESS_SEGMENTS: readonly { value: Access; label: string }[] = [
  { value: 'easy', label: 'Easy' },
  { value: 'possible', label: 'Visa needed' },
  { value: 'hard', label: 'Hard' },
];

export const ACCESS_HELP: Record<Access, string> = {
  easy: 'Passes',
  possible: 'Passes, with a visa note',
  hard: 'Apply waits until you have checked',
};

/** The fit budget, in the order the drawer shows it. */
export const FIT_PARTS: readonly {
  id: keyof typeof FIT_MAX;
  label: string;
  description: string;
}[] = [
  {
    id: 'role',
    label: 'Role',
    description: 'The best role group the title matches. Your roles from Settings count as Good.',
  },
  {
    id: 'skills',
    label: 'Skills',
    description: 'Share of the tools the posting names that are yours (out of at least 3)',
  },
  { id: 'company', label: 'Company', description: 'On your watchlist' },
  {
    id: 'perks',
    label: 'Perks',
    description: `Visa or relocation help +${PERK_POINTS.visa}, pay or housing +${PERK_POINTS.paid}`,
  },
  {
    id: 'preference',
    label: 'Preference',
    description: 'A target region from Settings (60%) and the workplace you prefer (40%)',
  },
];

export function setStrictness(r: Rules, v: Strictness): Rules {
  return { ...clone(r), strictness: v };
}

export function setGroupLevel(r: Rules, index: number, level: RoleLevel): Rules {
  const next = clone(r);
  next.role.groups[index]!.level = level;
  return next;
}

export function setWhen(r: Rules, patch: Partial<Rules['when']>): Rules {
  const next = clone(r);
  next.when = { ...next.when, ...patch };
  return next;
}

/** Why the window cannot be saved, or null. Mirrors the schema's checks. */
export function whenProblem(w: Rules['when']): string | null {
  const ym = /^20\d\d-(0[1-9]|1[0-2])$/;
  if (!ym.test(w.from) || !ym.test(w.to)) return 'Pick a month for both ends';
  if (w.from > w.to) return 'The window must end after it starts';
  if (!(w.minMonths >= 0.5 && w.maxMonths <= 24)) return 'Lengths go from 0.5 to 24 months';
  if (w.minMonths > w.maxMonths) return 'The shortest length must be under the longest';
  return null;
}

export function setCountryAccess(r: Rules, index: number, access: Access): Rules {
  const next = clone(r);
  next.access.countries[index]!.access = access;
  return next;
}

export function setCountryNote(r: Rules, index: number, note: string): Rules {
  const next = clone(r);
  next.access.countries[index]!.note = note;
  return next;
}

/** A new country starts as "Visa needed" with its name as the only location keyword. */
export function addCountry(r: Rules, name: string): Rules {
  const next = clone(r);
  next.access.countries.push({
    name,
    access: 'possible',
    note: 'You need a visa or work permit for this internship; check the employer helps',
    terms: [name.toLowerCase()],
  });
  return next;
}

export function removeCountry(r: Rules, index: number): Rules {
  const next = clone(r);
  next.access.countries.splice(index, 1);
  return next;
}

export interface ListDef {
  id: string;
  title: string;
  description: string;
  noun: string;
  tone: 'default' | 'danger';
  /** The rules schema needs at least this many items. */
  min: 0 | 1;
  get: (r: Rules) => string[];
  set: (r: Rules, items: string[]) => Rules;
}

function list(
  def: Omit<ListDef, 'get' | 'set' | 'min'> & { min?: 0 | 1 },
  get: (r: Rules) => string[],
  put: (r: Rules, items: string[]) => void,
): ListDef {
  return {
    min: 1,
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
    (r) => r.role.groups[index]?.terms ?? [],
    (r, items) => {
      r.role.groups[index]!.terms = items;
    },
  );
}

export function countryList(index: number): ListDef {
  return list(
    { id: `country-${index}`, title: '', description: '', noun: 'place', tone: 'default' },
    (r) => r.access.countries[index]?.terms ?? [],
    (r, items) => {
      r.access.countries[index]!.terms = items;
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
      description: 'Keep “Product Manager Intern” in, as a Some role',
      noun: 'word',
      tone: 'default',
      min: 0,
    },
    (r) => r.out.allowedInStudentTitles,
    (r, items) => {
      r.out.allowedInStudentTitles = items;
    },
  ),
  list(
    {
      id: 'otherRoles',
      title: 'Not your kind of role',
      description: '“AI Sales Intern” is out, unless the title also says engineer, developer…',
      noun: 'word',
      tone: 'danger',
      min: 0,
    },
    (r) => r.out.otherRoles,
    (r, items) => {
      r.out.otherRoles = items;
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
    {
      id: 'home',
      title: 'Where you live',
      description: 'Remote roles limited to one of these are open to you (“Remote, EMEA”)',
      noun: 'place',
      tone: 'default',
    },
    (r) => r.access.home,
    (r, items) => {
      r.access.home = items;
    },
  ),
  list(
    {
      id: 'skills',
      title: 'Your skills',
      description: 'Points for the share of the tools a posting names that are yours',
      noun: 'skill',
      tone: 'default',
    },
    (r) => r.skills.terms,
    (r, items) => {
      r.skills.terms = items;
    },
  ),
  list(
    {
      id: 'tech',
      title: 'Other tools',
      description: 'Tools you do not have, so a posting asking for them counts against coverage',
      noun: 'tool',
      tone: 'default',
      min: 0,
    },
    (r) => r.skills.tech,
    (r, items) => {
      r.skills.tech = items;
    },
  ),
  list(
    {
      id: 'watchlist',
      title: 'Watchlist',
      description: 'Companies you follow',
      noun: 'company',
      tone: 'default',
    },
    (r) => r.watchlist,
    (r, items) => {
      r.watchlist = items;
    },
  ),
  list(
    {
      id: 'visa',
      title: 'Visa help',
      description: 'Sponsorship or relocation mentioned; also opens “Work there” on site',
      noun: 'phrase',
      tone: 'default',
    },
    (r) => r.perks.visa,
    (r, items) => {
      r.perks.visa = items;
    },
  ),
  list(
    {
      id: 'paid',
      title: 'Pay',
      description: 'Paid, stipend, housing',
      noun: 'phrase',
      tone: 'default',
      min: 0,
    },
    (r) => r.perks.paid,
    (r, items) => {
      r.perks.paid = items;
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

/** A list keeps at least `min` items (the rules schema refuses fewer). */
export const canRemove = (items: readonly string[], min: 0 | 1 = 1) => items.length > min;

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
 * posting is out or what to check; a low fit says so; a check under Apply is named too.
 */
export function verdictReason(result: ScoreResult, maybeFrom: number): string {
  const { summary, signals } = result.breakdown;
  if (summary.startsWith('Out: ') || summary.startsWith('Check first: ')) return summary;
  if (result.verdict === 'skip') return `Fit under Maybe (${maybeFrom}) · ${summary}`;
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
