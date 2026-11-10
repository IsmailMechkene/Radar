// Rules engine (SPEC section 6), rules version 3: plain, explainable rules; no LLM. Pure: pass
// rules, profile and clock. Three questions, answered separately:
// 1. Can you apply? Gates (when, length, where you can work) and the out lists put a posting out
//    with one reason; checks hold Apply at Maybe until you have looked.
// 2. Do you want it? Fit out of 100: role 45, skills 25, company 10, perks 10, preference 10.
// 3. Verdict: out -> Skip; fit >= Apply cut-off -> Apply (Maybe while a check holds it or the
//    title names none of your roles); fit >= Maybe cut-off -> Maybe; else Skip.
import { wordRegExp } from '../adapters/normalize';
import type { OpportunityRow, ScoreBreakdown, ScoreSignal } from '../db/schemas';
import type { Access, RoleLevel, Rules } from './schema';
import { STRICTNESS } from './thresholds';
import { monthIndex, monthLabel, periodFits, readLengths, readPeriods } from './when';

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
  /**
   * Every distinct term that occurs in `text`, in list order (original casing). A match inside a
   * longer one is not counted again ("Node" inside "Node.js").
   */
  all(text: string): string[];
}

const NEVER: Matcher = { find: () => null, all: () => [] };

function matcher(terms: readonly string[]): Matcher {
  if (!terms.length) return NEVER;
  const folded = terms.map(fold);
  const any = wordRegExp(folded);
  const each = folded.map((t) => wordRegExp([t]));
  return {
    find: (text) => {
      const f = fold(text);
      const m = any.exec(f);
      return m ? originalSpan(text, f, m.index, m[0].length) : null;
    },
    all: (text) => {
      const f = fold(text);
      const spans = each
        .map((re) => re.exec(f))
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => ({ at: m.index, end: m.index + m[0].length }));
      return spans
        .filter(
          (s) =>
            !spans.some(
              (o) => o !== s && o.at <= s.at && o.end >= s.end && o.end - o.at > s.end - s.at,
            ),
        )
        .map((s) => originalSpan(text, f, s.at, s.end - s.at));
    },
  };
}

/** `^(?:terms)` on folded text: what a "remote …" phrase is limited to. */
function anchored(terms: readonly string[]): RegExp | null {
  if (!terms.length) return null;
  const alts = [...new Set(terms.map(fold))]
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+'));
  return new RegExp(`^(?:${alts.join('|')})(?![\\p{L}\\p{N}])`, 'u');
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

/** "Remote (Europe)", "remote within the EU", "Remote - US", "work remotely from anywhere". */
const REMOTE_PHRASE =
  /(?<![\p{L}])remote(?:ly)?[ \t]*(?:[(\-–—,:/|][ \t]*)?(?:only[ \t]+)?(?:(?:within|across|in|from|based in|throughout)[ \t]+)?(?:the[ \t]+)?/gu;

/** A title naming another job family is still yours when it also names engineering work. */
const ENGINEERING_NOUNS = matcher([
  'engineer',
  'engineering',
  'developer',
  'scientist',
  'researcher',
  'programmer',
  'ingenieur',
  'developpeur',
  'entwickler',
]);

/** Fit budget (out of 100). */
export const FIT_MAX = { role: 45, skills: 25, company: 10, perks: 10, preference: 10 } as const;
export const ROLE_POINTS: Record<RoleLevel, number> = { top: 45, good: 35, some: 20 };
/** Your roles from Settings. */
const YOUR_ROLE_LEVEL: RoleLevel = 'good';
export const PERK_POINTS = { visa: 10, paid: 5 } as const;
/** Coverage is counted out of at least this many tools, so one listed tool is not "100%". */
const MIN_LISTED_TOOLS = 3;

export interface CompiledRules {
  rules: Rules;
  /** Highest level first, so a title matching two groups gets the better one. */
  role: { label: string; level: RoleLevel; m: Matcher }[];
  skills: Matcher;
  tech: Matcher;
  regions: Map<string, Matcher>;
  visa: Matcher;
  paid: Matcher;
  watchlist: Set<string>;
  titleWords: Matcher;
  allowedInStudentTitles: Set<string>;
  otherRoles: Matcher;
  lock: Matcher;
  ambiguous: Matcher;
  experience: Matcher;
  agreement: Matcher;
  home: RegExp | null;
  homeM: Matcher;
  places: RegExp | null;
  countries: { name: string; access: Access; note: string; m: Matcher }[];
  /** Month indexes. */
  when: { from: number; to: number; minMonths: number; maxMonths: number };
}

/** Builds the matchers once; reuse the result for every posting. */
export function compileRules(rules: Rules): CompiledRules {
  const homeTerms = new Set(rules.access.home.map(fold));
  const placeTerms = [
    ...Object.entries(rules.regions)
      .filter(([name]) => fold(name) !== 'remote')
      .flatMap(([, t]) => t),
    ...rules.access.countries.flatMap((c) => c.terms),
  ].filter((t) => !homeTerms.has(fold(t)));
  return {
    rules,
    role: [...rules.role.groups]
      .sort((a, b) => ROLE_POINTS[b.level] - ROLE_POINTS[a.level])
      .map((g) => ({ label: g.label, level: g.level, m: matcher(g.terms) })),
    skills: matcher(rules.skills.terms),
    tech: matcher(rules.skills.tech),
    regions: new Map(Object.entries(rules.regions).map(([name, t]) => [fold(name), matcher(t)])),
    visa: matcher(rules.perks.visa),
    paid: matcher(rules.perks.paid),
    watchlist: new Set(rules.watchlist.map(fold)),
    titleWords: matcher(rules.out.titleWords),
    allowedInStudentTitles: new Set(rules.out.allowedInStudentTitles.map(fold)),
    otherRoles: matcher(rules.out.otherRoles),
    lock: matcher(rules.out.workAuth),
    ambiguous: matcher(rules.checks.workAuth),
    experience: matcher(rules.checks.experience),
    agreement: matcher(rules.checks.agreement),
    home: anchored(rules.access.home),
    homeM: matcher(rules.access.home),
    places: anchored(placeTerms),
    countries: rules.access.countries.map((c) => ({ ...c, m: matcher(c.terms) })),
    when: {
      from: monthIndex(rules.when.from),
      to: monthIndex(rules.when.to),
      minMonths: rules.when.minMonths,
      maxMonths: rules.when.maxMonths,
    },
  };
}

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

const quote = (s: string) => `“${s}”`;
const months = (n: number) => (n === 1 ? '1 month' : `${n} months`);
const span = (from: number, to: number) =>
  from === to ? monthLabel(from) : `${monthLabel(from).split(' ')[0]}–${monthLabel(to)}`;

type GateState = 'yes' | 'unclear' | 'no';
interface Gate {
  id: 'when' | 'length' | 'access';
  label: string;
  state: GateState;
  detail: string;
  /** Few words for the summary line when the gate is a clear yes. */
  short?: string;
}
interface Part {
  id: keyof typeof FIT_MAX;
  label: string;
  points: number;
  detail: string;
  /** Few words for the summary line when the part gives points. */
  short: string | null;
}

/** First "remote …" limit in the text: open to you (home) or limited to somewhere else. */
function remoteLimit(text: string, c: CompiledRules): { home: boolean; place: string } | null {
  const f = fold(text);
  let found: { home: boolean; place: string } | null = null;
  for (const m of f.matchAll(REMOTE_PHRASE)) {
    const at = m.index + m[0].length;
    const rest = f.slice(at, at + 40);
    const home = c.home?.exec(rest);
    if (home) return { home: true, place: originalSpan(text, f, at, home[0].length) };
    const place: RegExpExecArray | null | undefined = found ? null : c.places?.exec(rest);
    if (place) found = { home: false, place: originalSpan(text, f, at, place[0].length) };
  }
  return found;
}

export function scoreOpportunity(
  o: ScoringInput,
  c: CompiledRules,
  profile: ScoringProfile,
  now: Date,
): ScoreResult {
  const r = c.rules;
  const title = o.title;
  const description = o.description ?? '';
  const text = `${title}\n${description}`;
  const foldedText = fold(text);
  const quoteAt = (index: number, length: number) =>
    quote(originalSpan(text, foldedText, index, length).trim());
  const studentType = r.out.studentTypes.includes(o.opportunity_type);
  const outs: string[] = [];
  const checks: string[] = [];
  const notes: string[] = [];

  // --- Out lists ---
  const word = c.titleWords.find(title);
  const managerWord = studentType && word && c.allowedInStudentTitles.has(fold(word)) ? word : null;
  if (word && !managerWord) outs.push(`${quote(word)} in title`);
  const other = c.otherRoles.find(title);
  if (other && !ENGINEERING_NOUNS.find(title)) outs.push(`${quote(other)} role, not engineering`);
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

  // --- Gate: when ---
  const w = c.when;
  const window = span(w.from, w.to);
  const periods = readPeriods(title, description, w.minMonths);
  let whenGate: Gate;
  const fitting = periods.find((p) => periodFits(p, w.from, w.to, w.minMonths));
  if (!periods.length) {
    whenGate = { id: 'when', label: 'When', state: 'unclear', detail: 'No dates stated' };
  } else if (fitting?.yearOnly) {
    whenGate = {
      id: 'when',
      label: 'When',
      state: 'unclear',
      detail: `${quoteAt(fitting.index, fitting.length)} in title, no months stated`,
    };
  } else if (fitting) {
    const q = quoteAt(fitting.index, fitting.length);
    whenGate = {
      id: 'when',
      label: 'When',
      state: 'yes',
      detail: `${q} (${span(fitting.from, fitting.to)}) fits ${window}`,
      short: q.slice(1, -1),
    };
  } else {
    const p = periods[0]!;
    const detail = `${quoteAt(p.index, p.length)} (${span(p.from, p.to)}), you are free ${window}`;
    whenGate = { id: 'when', label: 'When', state: 'no', detail };
    // An internship is never put out for its dates: it waits at Maybe for you to decide.
    if (studentType) {
      checks.push(`When: ${detail}`);
      notes.push(`When: ${detail}`);
    } else outs.push(`When: ${detail}`);
  }

  // --- Gate: length (a PFE is as long as your school says, so it is not checked) ---
  let lengthGate: Gate;
  const stay =
    w.minMonths === w.maxMonths ? months(w.maxMonths) : `${w.minMonths}–${months(w.maxMonths)}`;
  if (o.opportunity_type === 'pfe') {
    lengthGate = {
      id: 'length',
      label: 'Length',
      state: 'unclear',
      detail: 'A PFE: length not checked',
    };
  } else {
    const lengths = readLengths(title, description);
    const ok = lengths.find((l) => l.min <= w.maxMonths);
    if (!lengths.length) {
      lengthGate = { id: 'length', label: 'Length', state: 'unclear', detail: 'No length stated' };
    } else if (ok) {
      lengthGate = {
        id: 'length',
        label: 'Length',
        state: 'yes',
        detail: `${quoteAt(ok.index, ok.length)}, you can stay ${stay}`,
      };
    } else {
      const l = lengths[0]!;
      const detail = `${quoteAt(l.index, l.length)}, you can stay up to ${months(w.maxMonths)}`;
      lengthGate = { id: 'length', label: 'Length', state: 'no', detail };
      // Same for its length (most French stages run 4 to 6 months).
      if (studentType) {
        checks.push(`Length: ${detail}`);
        notes.push(`Length: ${detail}`);
      } else outs.push(`Length: ${detail}`);
    }
  }

  // --- Gate: can you work there ---
  const visa = c.visa.find(description);
  const amb = lock ? null : c.ambiguous.find(description);
  let accessGate: Gate;
  const gate = (state: GateState, detail: string): Gate => ({
    id: 'access',
    label: 'Work there',
    state,
    detail,
  });
  if (lock) {
    accessGate = gate('no', `${quote(lock)}`);
  } else if (o.remote_type === 'remote') {
    const limit = remoteLimit(`${o.location ?? ''}\n${text}`, c);
    if (limit && !limit.home && !visa) {
      const detail = `Remote only from ${quote(limit.place)}, not where you live`;
      accessGate = gate('no', detail);
      outs.push(`Work there: ${detail}`);
      notes.push(`Work there: remote only from ${quote(limit.place)}`);
    } else if (amb) {
      accessGate = gate('unclear', `${quote(amb)}`);
      checks.push(`Work authorization: ${quote(amb)}`);
      notes.push(`Work authorization: ${quote(amb)} may exclude you`);
    } else if (limit?.home) {
      accessGate = gate('yes', `Remote from ${quote(limit.place)}, open to you`);
    } else if (visa) {
      accessGate = gate('yes', `Remote, and visa help: ${quote(visa)}`);
    } else {
      accessGate = gate('unclear', 'Remote, no country limit stated');
    }
  } else {
    const loc = o.location ?? '';
    const atHome = c.homeM.find(loc);
    const country = c.countries.find((k) => k.m.find(loc));
    // Relocation help or "international students" is not a visa: it passes only where a visa
    // is within reach (a known country that is not hard).
    const visaNamed = visa !== null && /visa|sponsor|permit/i.test(visa);
    if (atHome && !country) {
      accessGate = gate('yes', `${loc}: where you live`);
    } else if (visa && (visaNamed || (country && country.access !== 'hard'))) {
      accessGate = gate('yes', `Visa help: ${quote(visa)}`);
    } else if (amb) {
      accessGate = gate('unclear', `${quote(amb)}`);
      checks.push(`Work authorization: ${quote(amb)}`);
      notes.push(`Work authorization: ${quote(amb)} may exclude you`);
    } else if (!country) {
      accessGate = gate(
        'unclear',
        loc ? `${loc}: country not in your list` : 'Location not stated',
      );
      // A place the country table does not know may need a visa: Apply waits until you looked.
      if (loc) checks.push(`Work there: ${quote(loc)} is not in your country list`);
    } else if (country.access === 'easy') {
      accessGate = gate('yes', `${country.name}: ${country.note}`);
    } else if (country.access === 'possible') {
      accessGate = gate('unclear', `${country.name}: ${country.note}`);
      notes.push(`Work there: ${country.name}. ${country.note}`);
    } else {
      accessGate = gate('unclear', `${country.name}: ${country.note}`);
      checks.push(
        `Work there: ${country.name}, ${country.note.charAt(0).toLowerCase()}${country.note.slice(1)}`,
      );
      notes.push(`Work there: ${country.name}. ${country.note}`);
    }
  }

  // --- Checks: Apply waits until you have checked ---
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

  // --- Fit ---
  let role: Part = {
    id: 'role',
    label: 'Role',
    points: 0,
    detail: 'No role keyword in title',
    short: null,
  };
  for (const g of c.role) {
    const hit = g.m.find(title);
    if (!hit) continue;
    const level: RoleLevel = managerWord ? 'some' : g.level;
    role = {
      ...role,
      points: ROLE_POINTS[level],
      detail: managerWord
        ? `${quote(hit)} in title, but a ${quote(managerWord)} role`
        : `${g.label}: ${quote(hit)} in title`,
      short: g.label,
    };
    break;
  }
  if (!managerWord && role.points < ROLE_POINTS[YOUR_ROLE_LEVEL]) {
    for (const mine of profile.rolesOfInterest) {
      if (matcher([mine]).find(title)) {
        role = {
          ...role,
          points: ROLE_POINTS[YOUR_ROLE_LEVEL],
          detail: `Matches your role ${quote(mine)}`,
          short: 'your role',
        };
        break;
      }
    }
  }

  const distinct = (xs: string[]) => [...new Map(xs.map((s) => [fold(s), s])).values()];
  const yours = distinct(c.skills.all(text));
  const yourKeys = new Set(yours.map(fold));
  const others = distinct(c.tech.all(text)).filter((t) => !yourKeys.has(fold(t)));
  const listed = yours.length + others.length;
  const skills: Part = {
    id: 'skills',
    label: 'Skills',
    points: Math.round((FIT_MAX.skills * yours.length) / Math.max(MIN_LISTED_TOOLS, listed)),
    detail: !listed
      ? 'No tools named'
      : [
          `${yours.length} of ${listed} tools named are yours${yours.length ? `: ${yours.slice(0, 5).join(', ')}` : ''}`,
          others.length ? `not yours: ${others.slice(0, 3).join(', ')}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
    short: yours.length ? `${yours.length}/${listed} tools` : null,
  };

  const watch = c.watchlist.has(fold(o.org.trim()));
  const company: Part = {
    id: 'company',
    label: 'Company',
    points: watch ? FIT_MAX.company : 0,
    detail: watch ? 'On your watchlist' : 'Not on your watchlist',
    short: watch ? 'watchlist' : null,
  };

  const paid = c.paid.find(description);
  const perks: Part = {
    id: 'perks',
    label: 'Perks',
    points: Math.min(FIT_MAX.perks, (visa ? PERK_POINTS.visa : 0) + (paid ? PERK_POINTS.paid : 0)),
    detail:
      [visa && `Visa help: ${quote(visa)}`, paid && `Pay: ${quote(paid)}`]
        .filter(Boolean)
        .join(' · ') || 'No visa help or pay mentioned',
    short: visa ? 'visa help' : paid ? 'paid' : null,
  };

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
  const preference: Part = {
    id: 'preference',
    label: 'Preference',
    points: Math.round(FIT_MAX.preference * ((region ? 0.6 : 0) + 0.4 * fit)),
    detail: [
      o.location ? `${o.location}${region ? ` (${region})` : ''}` : 'Location not stated',
      REMOTE_LABEL[o.remote_type],
    ].join(' · '),
    short: o.remote_type === 'remote' ? 'remote' : region,
  };

  const parts = [role, skills, company, perks, preference];
  const gates = [whenGate, lengthGate, accessGate];
  const signals: ScoreSignal[] = [
    ...gates.map((g) => ({
      id: g.id,
      kind: 'gate' as const,
      label: g.label,
      detail: g.detail,
      state: g.state,
      points: 0,
    })),
    ...parts.map((p) => ({
      id: p.id,
      kind: 'fit' as const,
      label: p.label,
      detail: p.detail,
      points: p.points,
      max: FIT_MAX[p.id],
    })),
    ...outs.map((detail) => ({ id: 'out', kind: 'out' as const, label: 'Out', detail, points: 0 })),
  ];
  const score = Math.min(
    100,
    parts.reduce((n, p) => n + p.points, 0),
  );
  const t = STRICTNESS[r.strictness];
  // Apply needs a role you named; without one a high fit (skills, perks) waits at Maybe.
  if (!role.points && score >= t.apply) checks.push('Role: the title names none of your roles');
  // A posting that is out needs no checking (its notes still say what was found).
  if (!outs.length)
    for (const detail of checks)
      signals.push({ id: 'check', kind: 'check', label: 'Check', detail, points: 0 });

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
    ...parts
      .filter((p) => p.short && p.points > 0)
      .sort((a, b) => b.points - a.points)
      .map((p) => p.short!),
    ...(whenGate.short ? [whenGate.short] : []),
  ];
  const summary = outs.length
    ? `Out: ${outs[0]}`
    : checks.length && score >= t.apply
      ? `Check first: ${checks[0]}`
      : [...new Set(strengths)].slice(0, 4).join(', ') || 'No strong signals';

  return {
    score,
    verdict,
    breakdown: { version: 3, summary, signals },
    eligibilityNotes: notes.length ? notes.join('\n') : null,
  };
}
