// Rules engine (SPEC section 6): plain, explainable rules; no LLM. Pure: pass rules, profile and
// clock. Filter first (out, with a reason), then rank: four factors rated 0..1 and weighted by
// importance, plus flat bonuses. Every point is a named signal, so the drawer shows why.
import { wordRegExp } from '../adapters/normalize';
import type { OpportunityRow, ScoreBreakdown, ScoreSignal } from '../db/schemas';
import type { Importance, Rules } from './schema';
import { STRICTNESS } from './thresholds';

export type ScoringInput = Pick<
  OpportunityRow,
  | 'org'
  | 'title'
  | 'location'
  | 'remote_type'
  | 'opportunity_type'
  | 'language'
  | 'description'
  | 'posted_at'
  | 'first_seen_at'
  | 'deadline_at'
>;

export interface ScoringProfile {
  searchMode: 'internships' | 'all';
  rolesOfInterest: readonly string[];
  targetRegions: readonly string[];
  remotePreference: 'onsite_preferred' | 'remote_preferred' | 'onsite_only' | 'remote_only' | 'any';
  /** As the user wrote it (e.g. "15/20"); quoted in GPA flags, never converted. */
  gradeRaw: string;
}

export interface ScoreResult {
  score: number;
  verdict: 'apply' | 'maybe' | 'needs_review' | 'skip';
  breakdown: ScoreBreakdown;
  /** One flag per line, "Label: detail" (drawer format). Null when nothing to flag. */
  eligibilityNotes: string | null;
}

/** Lowercase, accents removed, typographic apostrophes straightened: "Développeur" -> "developpeur". */
export function fold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toLowerCase();
}

/**
 * The original text behind `folded[index, index + length)`. fold() usually keeps the length, but
 * NFKD expands some characters ("…" -> "...", "ﬁ" -> "fi"), which shifts every later position; then
 * each original character is folded on its own to map positions back.
 */
export function originalSpan(text: string, folded: string, index: number, length: number): string {
  if (folded.length === text.length) return text.slice(index, index + length);
  let f = 0;
  let start = -1;
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i)!);
    const next = f + fold(ch).length;
    if (start < 0 && next > index) start = i;
    if (start >= 0 && next >= index + length) return text.slice(start, i + ch.length);
    f = next;
    i += ch.length;
  }
  return start < 0 ? '' : text.slice(start);
}

interface Matcher {
  /** First match in `text` (original casing), or null. */
  find(text: string): string | null;
  /** Every distinct term that occurs in `text`, in list order (original casing). */
  all(text: string): string[];
}

function matcher(terms: readonly string[]): Matcher {
  const folded = terms.map(fold);
  const any = wordRegExp(folded);
  const each = folded.map((t) => wordRegExp([t]));
  const pick = (text: string, re: RegExp): string | null => {
    const folded = fold(text);
    const m = re.exec(folded);
    return m ? originalSpan(text, folded, m.index, m[0].length) : null;
  };
  return {
    find: (text) => pick(text, any),
    all: (text) => each.map((re) => pick(text, re)).filter((m): m is string => m !== null),
  };
}

const LANGUAGES: Record<string, string[]> = {
  german: ['german', 'deutsch', 'deutschkenntnisse', 'allemand'],
  dutch: ['dutch', 'nederlands', 'neerlandais'],
  spanish: ['spanish', 'espanol', 'espagnol'],
  italian: ['italian', 'italiano', 'italien'],
  portuguese: ['portuguese', 'portugais'],
  swedish: ['swedish', 'svenska'],
  danish: ['danish', 'dansk'],
  norwegian: ['norwegian', 'norsk'],
  finnish: ['finnish', 'suomi'],
  polish: ['polish', 'polski'],
  czech: ['czech'],
  japanese: ['japanese'],
  korean: ['korean'],
  mandarin: ['mandarin', 'chinese'],
  hebrew: ['hebrew'],
  turkish: ['turkish'],
  russian: ['russian'],
  english: ['english', 'anglais', 'englisch'],
  french: ['french', 'francais', 'franzosisch'],
  arabic: ['arabic', 'arabe'],
};
const REQUIREMENT =
  'fluent|fluency|native|proficien\\w*|business[ -]level|c1|c2|b2|required|mandatory|speaker|speaking|kenntnisse|courant|maitrise|verhandlungssicher|fliessend';

/** "fluent German", "German (C1) required", "Deutschkenntnisse", "Dutch speaker". */
function languageRequirement(text: string, spoken: readonly string[]): string | null {
  const ok = new Set(spoken.map(fold));
  const names = Object.entries(LANGUAGES)
    .filter(([lang]) => !ok.has(lang))
    .flatMap(([, aliases]) => aliases);
  if (!names.length) return null;
  const lang = `(?:${names.join('|')})`;
  const re = new RegExp(
    `(?<![\\p{L}])(?:deutschkenntnisse|${lang}(?![\\p{L}])[^.\\n]{0,40}?(?<![\\p{L}])(?:${REQUIREMENT})(?![\\p{L}])|(?:${REQUIREMENT})(?![\\p{L}])[^.\\n]{0,40}?(?<![\\p{L}])${lang}(?![\\p{L}]))`,
    'iu',
  );
  const folded = fold(text);
  const m = re.exec(folded);
  return m ? originalSpan(text, folded, m.index, m[0].length).trim() : null;
}

/** "GPA 3.5/4", "CGPA of 3.5 out of 4", "top 20% of class". Quoted, never converted. */
const GPA_RE =
  /(?<![\p{L}])(?:c?gpa|grade point average)(?![\p{L}])[^.\n]{0,30}?\d(?:[.,]\d+)?\s*(?:\/|out of|on)\s*\d+(?:[.,]\d+)?|(?<![\p{L}])top \d{1,2}\s?%(?: of (?:the |your )?class)?/iu;

export interface CompiledRules {
  rules: Rules;
  /** Strong groups first, so a title matching both counts as strong. */
  role: { label: string; match: 'strong' | 'partial'; m: Matcher }[];
  skills: Matcher;
  studentTerms: Matcher;
  regions: Map<string, Matcher>;
  visa: Matcher;
  watchlist: Set<string>;
  titleWords: Matcher;
  allowedInStudentTitles: Set<string>;
  lock: Matcher;
  ambiguous: Matcher;
  experience: Matcher;
  agreement: Matcher;
}

/** Builds the matchers once; reuse the result for every posting. */
export function compileRules(rules: Rules): CompiledRules {
  return {
    rules,
    role: [...rules.factors.role.groups]
      .sort((a, b) => (a.match === b.match ? 0 : a.match === 'strong' ? -1 : 1))
      .map((g) => ({ label: g.label, match: g.match, m: matcher(g.terms) })),
    skills: matcher(rules.factors.skills.terms),
    studentTerms: matcher(rules.factors.internship.terms),
    regions: new Map(Object.entries(rules.regions).map(([name, t]) => [fold(name), matcher(t)])),
    visa: matcher(rules.bonuses.visa),
    watchlist: new Set(rules.bonuses.watchlist.map(fold)),
    titleWords: matcher(rules.out.titleWords),
    allowedInStudentTitles: new Set(rules.out.allowedInStudentTitles.map(fold)),
    lock: matcher(rules.out.workAuth),
    ambiguous: matcher(rules.checks.workAuth),
    experience: matcher(rules.checks.experience),
    agreement: matcher(rules.checks.agreement),
  };
}

const TYPE_LABEL: Record<ScoringInput['opportunity_type'], string> = {
  internship: 'Internship',
  pfe: 'PFE',
  program: 'Program',
  junior: 'Junior role',
  fulltime: 'Regular job',
};
const REMOTE_LABEL = {
  remote: 'remote',
  hybrid: 'hybrid',
  onsite: 'on-site',
  unknown: 'workplace not stated',
};
const WORKPLACE_FIT: Record<ScoringProfile['remotePreference'], Record<string, number>> = {
  onsite_preferred: { onsite: 1, hybrid: 1, remote: 2 / 3, unknown: 0 },
  remote_preferred: { remote: 1, hybrid: 2 / 3, onsite: 0, unknown: 0 },
  onsite_only: { onsite: 1, hybrid: 1, remote: 0, unknown: 0 },
  remote_only: { remote: 1, hybrid: 0, onsite: 0, unknown: 0 },
  any: { remote: 1, hybrid: 1, onsite: 1, unknown: 1 },
};

/** How much each factor counts in the score. */
export const IMPORTANCE_WEIGHT: Record<Importance, number> = { off: 0, low: 1, normal: 2, high: 3 };
/** Flat points added on top of the factors. */
export const BONUS_POINTS = { visa: 10, watchlist: 5 } as const;

/** A partial match (Engineering title, junior role) counts a third of a strong one. */
const PARTIAL = 1 / 3;

export type Rating = 'strong' | 'partial' | 'none';
export const ratingOf = (value: number): Rating =>
  value >= 0.75 ? 'strong' : value >= 0.25 ? 'partial' : 'none';

const quote = (s: string) => `“${s}”`;

interface Factor {
  id: 'role' | 'internship' | 'skills' | 'location';
  label: string;
  /** 0..1 */
  value: number;
  detail: string;
  /** Few words for the one-line summary when the factor counts. */
  short: string | null;
}

export function scoreOpportunity(
  o: ScoringInput,
  c: CompiledRules,
  profile: ScoringProfile,
  now: Date,
): ScoreResult {
  const r = c.rules;
  const title = o.title;
  const text = `${o.title}\n${o.description ?? ''}`;
  const description = o.description ?? '';
  const studentType = r.out.studentTypes.includes(o.opportunity_type);
  const outs: string[] = [];
  const checks: string[] = [];
  const notes: string[] = [];

  // --- Out: any one of these puts the posting out, with that reason ---
  const word = c.titleWords.find(title);
  if (word && !(studentType && c.allowedInStudentTitles.has(fold(word)))) {
    outs.push(`${quote(word)} in title`);
  }
  if (profile.searchMode === 'internships' && !studentType) {
    outs.push('Not an internship (search mode: internships only)');
  }
  const lock = c.lock.find(description);
  if (lock) {
    outs.push(`Work authorization: ${quote(lock)}`);
    notes.push(`Work authorization: ${quote(lock)} excludes you`);
  }
  const langReq = languageRequirement(text, r.out.spokenLanguages);
  if (langReq) {
    outs.push(`Language: ${quote(langReq)} required`);
    notes.push(`Language: ${quote(langReq)}`);
  }
  if (
    (profile.remotePreference === 'remote_only' &&
      (o.remote_type === 'onsite' || o.remote_type === 'hybrid')) ||
    (profile.remotePreference === 'onsite_only' && o.remote_type === 'remote')
  ) {
    outs.push(
      `${REMOTE_LABEL[o.remote_type]} (you want ${profile.remotePreference.replace('_', ' ')})`,
    );
  }
  if (o.deadline_at && new Date(o.deadline_at).getTime() < now.getTime()) {
    outs.push('Deadline passed');
  }

  // --- Checks: Apply waits until you have checked ---
  const amb = lock ? null : c.ambiguous.find(description);
  if (amb) {
    checks.push(`Work authorization: ${quote(amb)}`);
    notes.push(`Work authorization: ${quote(amb)} may exclude you`);
  }
  const foldedDescription = fold(description);
  const gpaMatch = GPA_RE.exec(foldedDescription);
  if (gpaMatch) {
    const gpa = originalSpan(
      description,
      foldedDescription,
      gpaMatch.index,
      gpaMatch[0].length,
    ).trim();
    checks.push(`GPA: ${quote(gpa)} asked`);
    notes.push(`GPA requirement: ${quote(gpa)} requested. Your ${profile.gradeRaw} is unverified`);
  }
  const exp = c.experience.find(text);
  if (exp) {
    checks.push(`Experience: ${quote(exp)} asked`);
    notes.push(`Experience: ${quote(exp)} asked`);
  }
  if (!langReq && o.language === 'other') {
    checks.push('Language: posting not in English or French');
    notes.push('Language: the posting is not in English or French');
  }
  const agreement = c.agreement.find(description);
  if (agreement) {
    notes.push(
      `School agreement: ${quote(agreement)} mentioned. Check with your school before applying`,
    );
  }

  // --- Factors: each rated 0..1, weighted by its importance ---
  const factors: Factor[] = [];

  let role: Factor = {
    id: 'role',
    label: 'Role',
    value: 0,
    detail: 'No role keyword in title',
    short: null,
  };
  // A word allowed only in student titles ("Product Manager Intern") keeps it in, but not as your role.
  const managerWord = studentType && word && c.allowedInStudentTitles.has(fold(word)) ? word : null;
  for (const g of c.role) {
    const hit = g.m.find(title);
    if (hit) {
      role = {
        ...role,
        value: g.match === 'strong' && !managerWord ? 1 : PARTIAL,
        detail: managerWord
          ? `${quote(hit)} in title, but a ${quote(managerWord)} role`
          : `${quote(hit)} in title`,
        short: g.label,
      };
      break;
    }
  }
  if (role.value < 1 && !managerWord) {
    for (const mine of profile.rolesOfInterest) {
      if (matcher([mine]).find(title)) {
        role = {
          ...role,
          value: 1,
          detail: `Matches your role ${quote(mine)}`,
          short: 'your role',
        };
        break;
      }
    }
  }
  factors.push(role);

  const term = c.studentTerms.find(text);
  const internshipValue = studentType ? 1 : o.opportunity_type === 'junior' || term ? PARTIAL : 0;
  factors.push({
    id: 'internship',
    label: 'Internship',
    value: internshipValue,
    detail: [TYPE_LABEL[o.opportunity_type], term && quote(term)].filter(Boolean).join(' · '),
    short: internshipValue ? TYPE_LABEL[o.opportunity_type].toLowerCase() : null,
  });

  const skills = [...new Map(c.skills.all(text).map((s) => [fold(s), s])).values()];
  factors.push({
    id: 'skills',
    label: 'Skills',
    value: Math.min(1, skills.length / 3),
    detail: skills.length ? skills.slice(0, 5).join(', ') : 'None of your skill keywords',
    short: skills.length ? skills.slice(0, 2).join(' + ') : null,
  });

  const loc = o.location ?? '';
  let region: string | null = null;
  for (const name of profile.targetRegions) {
    const m = c.regions.get(fold(name)) ?? matcher([name]);
    if (m.find(loc) || (fold(name) === 'remote' && o.remote_type === 'remote')) {
      region = name;
      break;
    }
  }
  const fit = WORKPLACE_FIT[profile.remotePreference][o.remote_type] ?? 0;
  factors.push({
    id: 'location',
    label: 'Location',
    value: (region ? 0.6 : 0) + 0.4 * fit,
    detail: [
      o.location ? `${o.location}${region ? ` (${region})` : ''}` : 'Location not stated',
      REMOTE_LABEL[o.remote_type],
    ].join(' · '),
    short: o.remote_type === 'remote' ? 'remote' : region,
  });

  const importance = (id: Factor['id']) => r.factors[id].importance;
  const total = factors.reduce((n, f) => n + IMPORTANCE_WEIGHT[importance(f.id)], 0);
  const signals: ScoreSignal[] = factors.map((f) => ({
    id: f.id,
    kind: 'factor',
    label: f.label,
    detail: f.detail,
    importance: importance(f.id),
    rating: ratingOf(f.value),
    points: total ? Math.round((100 * IMPORTANCE_WEIGHT[importance(f.id)] * f.value) / total) : 0,
  }));

  // --- Bonuses (listed only when they apply) ---
  const visa = c.visa.find(description);
  if (visa) {
    signals.push({
      id: 'visa',
      kind: 'bonus',
      label: 'Visa friendly',
      detail: quote(visa),
      points: BONUS_POINTS.visa,
    });
  }
  if (c.watchlist.has(fold(o.org.trim()))) {
    signals.push({
      id: 'watchlist',
      kind: 'bonus',
      label: 'Watchlist company',
      detail: 'On your watchlist',
      points: BONUS_POINTS.watchlist,
    });
  }
  for (const detail of outs)
    signals.push({ id: 'out', kind: 'out', label: 'Out', detail, points: 0 });
  // A posting that is out needs no checking (its notes still say what was found).
  if (!outs.length)
    for (const detail of checks)
      signals.push({ id: 'check', kind: 'check', label: 'Check', detail, points: 0 });

  const score = Math.min(
    100,
    signals.reduce((n, s) => n + s.points, 0),
  );
  const t = STRICTNESS[r.strictness];
  const verdict: ScoreResult['verdict'] = outs.length
    ? 'skip'
    : score >= t.apply
      ? checks.length
        ? 'maybe'
        : 'apply'
      : score >= t.maybe
        ? 'maybe'
        : 'skip';

  // One line, most important first: why it is out, what to check, else what it has going for it.
  const strengths = [
    ...factors
      .map((f, i) => ({ f, points: signals[i]!.points }))
      .filter(({ f, points }) => f.short && points > 0 && ratingOf(f.value) !== 'none')
      .sort((a, b) => b.points - a.points)
      .map(({ f }) => f.short!),
    ...(visa ? ['visa friendly'] : []),
  ];
  const summary = outs.length
    ? `Out: ${outs[0]}`
    : checks.length && score >= t.apply
      ? `Check first: ${checks[0]}`
      : [...new Set(strengths)].slice(0, 4).join(', ') || 'No strong signals';

  return {
    score,
    verdict,
    breakdown: { version: 2, summary, signals },
    eligibilityNotes: notes.length ? notes.join('\n') : null,
  };
}
