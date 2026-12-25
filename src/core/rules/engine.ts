// Rules engine (SPEC section 6), rules version 3: plain, explainable rules; no LLM. Pure: pass
// rules, profile and clock. Two steps:
// 1. Hard filters: outside your search (type, level, field, region, workplace, language, work
//    authorization) is out, with one reason and no score.
// 2. One score out of 100 (FIT_MAX) from role, where you can work, dates and length (or the
//    experience a job asks), skills and extras. The label is a band of that score, so the two
//    can never disagree; something you must check first keeps the score just under Strong.
import { wordRegExp } from '../adapters/normalize';
import type { OpportunityRow, ScoreBreakdown, ScoreSignal } from '../db/schemas';
import type { Access, RoleLevel, Rules } from './schema';
import { PLACES, placesOf } from '../places';
import { levelAsked, outOfScope, STUDENT_TYPES, type Experience, type SearchMode } from '../scope';
import { fold } from '../text';
import { STRICTNESS } from './thresholds';
import { NO_RELOCATION, visaStance } from './visa';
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
  searchMode: SearchMode;
  experience: Experience;
  rolesOfInterest: readonly string[];
  targetRegions: readonly string[];
  remotePreference: 'any' | 'onsite_only' | 'remote_only';
  /** As the user wrote it (e.g. "15/20"), or empty; quoted in GPA flags, never converted. */
  gradeRaw: string;
}

export interface ScoreResult {
  /** null when a hard filter put it out: there is nothing to rate. */
  score: number | null;
  verdict: 'apply' | 'maybe' | 'needs_review' | 'skip';
  breakdown: ScoreBreakdown;
  /** One flag per line, "Label: detail" (drawer format). Null when nothing to flag. */
  eligibilityNotes: string | null;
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

/** Your role words are the same for every posting: build each matcher once. */
const roleMatchers = new Map<string, Matcher>();
function roleMatcher(role: string): Matcher {
  let m = roleMatchers.get(role);
  if (!m) roleMatchers.set(role, (m = matcher([role])));
  return m;
}

/** Fit budget (out of 100). A regular job has `experience` where an internship has when + length. */
export const FIT_MAX = {
  role: 30,
  access: 25,
  when: 12,
  length: 8,
  experience: 20,
  skills: 15,
  extras: 10,
} as const;
export const ROLE_POINTS: Record<RoleLevel, number> = { top: 30, good: 26, some: 12 };
/** Your own role words. */
const YOUR_ROLE_LEVEL: RoleLevel = 'good';
export const EXTRA_POINTS = { watchlist: 5, visa: 5, paid: 3 } as const;
/** Can you work there: open to you, relocation help, remote without a stated limit, visa needed, unknown, hard. */
export const ACCESS_POINTS = {
  open: 25,
  relocation: 20,
  remoteUnstated: 18,
  visaNeeded: 16,
  unknown: 12,
  unclear: 8,
  hard: 4,
} as const;
const NOT_STATED = { when: 8, length: 6, experience: 14, skills: 6 } as const;
/** Coverage is counted out of at least this many tools, so one listed tool is not "100%". */
const MIN_LISTED_TOOLS = 3;
/** Older postings that state no fitting date may be dead. */
const STALE_DAYS = 365;

/** Title words about seniority: for regular jobs the experience choice decides instead. */
const SENIORITY = new Set(
  `senior sr staff principal lead manager director head of vp vice president chief 5+ years
   new grad new graduate`
    .split(/\n/)
    .flatMap((l) => [l.trim(), ...l.trim().split(' ')])
    .concat(['head of', 'vice president', '5+ years', 'new grad', 'new graduate']),
);

export interface CompiledRules {
  rules: Rules;
  /** Highest level first, so a title matching two groups gets the better one. */
  role: { label: string; level: RoleLevel; m: Matcher }[];
  skills: Matcher;
  tech: Matcher;
  /** Relocation help and the like, which is not yet a visa. */
  relocation: Matcher;
  visa: Matcher;
  paid: Matcher;
  watchlist: Set<string>;
  titleWords: Matcher;
  jobTitleWords: Matcher;
  allowedInStudentTitles: Set<string>;
  otherRoles: Matcher;
  lock: Matcher;
  ambiguous: Matcher;
  experience: Matcher;
  agreement: Matcher;
  home: RegExp | null;
  homeM: Matcher;
  places: RegExp | null;
  /** Best access first, so a posting in Paris and New York counts as Paris. */
  countries: { name: string; access: Access; note: string; m: Matcher }[];
  /** Month indexes. */
  when: { from: number; to: number; minMonths: number; maxMonths: number };
}

const WORLDWIDE = /worldwide|world wide|anywhere|global|international/;
const NAMES_VISA = /visa|sponsor|permit/i;
const ACCESS_RANK: Record<Access, number> = { easy: 0, possible: 1, hard: 2 };

/** Builds the matchers once; reuse the result for every posting. */
export function compileRules(rules: Rules): CompiledRules {
  const homeTerms = new Set(rules.access.home.map(fold));
  const placeTerms = [
    ...new Set([
      ...Object.entries(rules.regions)
        .filter(([name]) => fold(name) !== 'remote')
        .flatMap(([, t]) => t),
      ...rules.access.countries.flatMap((c) => c.terms),
      ...PLACES.flatMap((p) => p.terms),
    ]),
  ].filter((t) => !homeTerms.has(fold(t)));
  return {
    rules,
    role: [...rules.role.groups]
      .sort((a, b) => ROLE_POINTS[b.level] - ROLE_POINTS[a.level])
      .map((g) => ({ label: g.label, level: g.level, m: matcher(g.terms) })),
    skills: matcher(rules.skills.terms),
    tech: matcher(rules.skills.tech),
    relocation: matcher(rules.perks.visa.filter((t) => !NAMES_VISA.test(t))),
    visa: matcher(rules.perks.visa.filter((t) => NAMES_VISA.test(t))),
    paid: matcher(rules.perks.paid),
    watchlist: new Set(rules.watchlist.map(fold)),
    titleWords: matcher(rules.out.titleWords),
    jobTitleWords: matcher(rules.out.titleWords.filter((w) => !SENIORITY.has(fold(w)))),
    allowedInStudentTitles: new Set(rules.out.allowedInStudentTitles.map(fold)),
    otherRoles: matcher(rules.out.otherRoles),
    lock: matcher(rules.out.workAuth),
    ambiguous: matcher(rules.checks.workAuth),
    experience: matcher(rules.checks.experience),
    agreement: matcher(rules.checks.agreement),
    home: anchored(rules.access.home),
    homeM: matcher(rules.access.home),
    places: anchored(placeTerms),
    countries: [...rules.access.countries]
      .sort((a, b) => ACCESS_RANK[a.access] - ACCESS_RANK[b.access])
      .map((c) => ({ ...c, m: matcher(c.terms) })),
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

const quote = (s: string) => `“${s}”`;
const months = (n: number) => (n === 1 ? '1 month' : `${n} months`);
const span = (from: number, to: number) =>
  from === to ? monthLabel(from) : `${monthLabel(from).split(' ')[0]}–${monthLabel(to)}`;

type State = 'yes' | 'unclear' | 'no';
interface Part {
  id: keyof typeof FIT_MAX;
  label: string;
  points: number;
  detail: string;
  state?: State;
  /** Few words for the summary line when the part speaks for the posting. */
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

const PHD = /^(?:phd|ph\.d\.?|doctoral|doctorate)$/;
const BELOW_PHD =
  /(?<!\p{L})(?:masters?|master's|msc|ms|meng|bachelors?|bachelor's|bs|bsc|undergrad\w*)(?!\p{L})/u;

/** "… from a university in Canada": where the school has to be. */
const SCHOOL_IN =
  /(?:universit(?:y|ies)|colleges?|schools?|institutions?)[ ,]+(?:(?:located|based)[ ]+)?(?:in|within)[ ]+(?:the[ ]+)?/gu;
const STUDYING = /enrolled|enrolment|pursuing|studying|students? (?:at|from|in)/;

/** Work authorization or a school the user cannot have; the phrase that says so, or null. */
function shutOut(description: string, c: CompiledRules): string | null {
  const listed = c.lock.find(description);
  if (listed) return listed;
  const f = fold(description);
  const stance = visaStance(f);
  if (stance?.kind === 'no') {
    return originalSpan(description, f, stance.index, stance.length).trim();
  }
  for (const m of f.matchAll(SCHOOL_IN)) {
    const end = m.index + m[0].length;
    const rest = f.slice(end, end + 40);
    if (c.home?.test(rest)) continue;
    const place = c.places?.exec(rest);
    const sentence = f
      .slice(Math.max(0, m.index - 140), m.index)
      .split(/[.\n]/)
      .pop()!;
    if (place && STUDYING.test(sentence)) {
      return originalSpan(description, f, m.index, m[0].length + place[0].length).trim();
    }
  }
  return null;
}

/** Regions the user searches; a posting whose every known country is elsewhere is out. */
function outsideRegions(
  o: ScoringInput,
  c: CompiledRules,
  wanted: readonly string[],
): string | null {
  if (!o.location || o.remote_type === 'remote') return null;
  const places = placesOf(o.location);
  if (!places.length || c.homeM.find(o.location)) return null;
  if (places.some((p) => wanted.includes(p.region))) return null;
  return `${places.map((p) => p.name).join(', ')}: not where you search`;
}

function outResult(outs: string[], notes: string[]): ScoreResult {
  return {
    score: null,
    verdict: 'skip',
    breakdown: {
      version: 3,
      summary: `Out: ${outs[0]}`,
      signals: outs.map((detail) => ({ id: 'out', kind: 'out', label: 'Out', detail, points: 0 })),
    },
    eligibilityNotes: notes.length ? notes.join('\n') : null,
  };
}

/**
 * One posting against your search. Out (a hard filter): no score at all. Otherwise one score out
 * of 100 that also decides the label: `apply` (Strong) and `maybe` (Possible) are bands of the
 * score, and something you must check first keeps the score under Strong.
 */
export function scoreOpportunity(
  o: ScoringInput,
  c: CompiledRules,
  profile: ScoringProfile,
  now: Date,
): ScoreResult {
  const r = c.rules;
  const title = o.title;
  const studentType = STUDENT_TYPES.has(o.opportunity_type);

  // --- Out, cheapest first: these need only the title and the place ---
  const scope = outOfScope(o, { mode: profile.searchMode, experience: profile.experience });
  if (scope) return outResult([scope], []);
  const found = (studentType ? c.titleWords : c.jobTitleWords).find(title);
  // "Internship, Masters or PhD" takes master's students too.
  const word = found && PHD.test(fold(found)) && BELOW_PHD.test(fold(title)) ? null : found;
  const managerWord = studentType && word && c.allowedInStudentTitles.has(fold(word)) ? word : null;
  if (word && !managerWord) return outResult([`${quote(word)} in title`], []);
  const other = c.otherRoles.find(title);
  if (other && !ENGINEERING_NOUNS.find(title)) {
    return outResult([`${quote(other)} role, not engineering`], []);
  }
  if (
    (profile.remotePreference === 'remote_only' &&
      (o.remote_type === 'onsite' || o.remote_type === 'hybrid')) ||
    (profile.remotePreference === 'onsite_only' && o.remote_type === 'remote')
  ) {
    return outResult([`${REMOTE_LABEL[o.remote_type]}, not the workplace you search`], []);
  }
  const elsewhere = outsideRegions(o, c, profile.targetRegions);
  if (elsewhere) return outResult([elsewhere], []);
  if (o.deadline_at && new Date(o.deadline_at).getTime() < now.getTime()) {
    return outResult(['Deadline passed'], []);
  }

  const description = o.description ?? '';
  const text = `${title}\n${description}`;
  const foldedText = fold(text);
  const quoteAt = (index: number, length: number) =>
    quote(originalSpan(text, foldedText, index, length).trim());
  const loc = o.location ?? '';
  const remote = o.remote_type === 'remote';
  const atHome = !remote && c.homeM.find(loc) !== null;
  const outs: string[] = [];
  /** What keeps the score under Strong until you have checked it. */
  const checks: string[] = [];
  const notes: string[] = [];

  const lock = atHome ? null : shutOut(description, c);
  if (lock) {
    outs.push(`Work authorization: ${quote(lock)}`);
    notes.push(`Work authorization: ${quote(lock)} excludes you`);
  }
  const langReq = languageRequirement(text, r.out.spokenLanguages);
  if (langReq) {
    outs.push(`Language: ${quote(langReq)} required`);
    notes.push(`Language: ${quote(langReq)}`);
  }

  // --- Can you work there ---
  const f = fold(description);
  const stance = visaStance(f);
  const said = stance && originalSpan(description, f, stance.index, stance.length).trim();
  // The words of the rules alone count only where no sentence says more.
  const visa = stance ? (stance.kind === 'yes' ? said : null) : c.visa.find(description);
  const visaMaybe = stance?.kind === 'maybe' ? said : null;
  const relocation = NO_RELOCATION.test(f) ? null : c.relocation.find(description);
  const amb = lock ? null : c.ambiguous.find(description);
  const access = (state: State, points: number, detail: string, short?: string): Part => ({
    id: 'access',
    label: 'Work there',
    state,
    points,
    detail,
    short: short ?? null,
  });
  const mayExclude = (phrase: string) => {
    checks.push(`Work authorization: ${quote(phrase)}`);
    notes.push(`Work authorization: ${quote(phrase)} may exclude you`);
    return access('unclear', ACCESS_POINTS.unclear, quote(phrase));
  };
  // "Los Altos, CA" names no country the rules' own words find; the places table does.
  // "In-Office" names no place at all; the title may ("… Intern - Austin, TX").
  const inLocation = placesOf(o.location);
  const places = inLocation.length ? inLocation : placesOf(title);
  const ruled =
    c.countries.find((k) => k.m.find(loc)) ??
    c.countries.find((k) => places.some((p) => p.name === k.name));
  // Countries the rules do not list still count as "visa needed" when Radar knows them.
  const known = ruled ? null : places[0];
  const country =
    ruled ??
    (known && {
      name: known.name,
      access: 'possible' as const,
      note: 'You need a visa or work permit there; check the employer helps',
    });
  let accessPart: Part;
  if (remote) {
    // "Remote (Spain, Portugal)": the countries a job board lists as allowed.
    const list = /^remote \((.+)\)$/i.exec(loc)?.[1];
    const limit = list
      ? c.homeM.find(list)
        ? { home: true, place: c.homeM.find(list)! }
        : { home: false, place: list.length > 60 ? `${list.slice(0, 57)}…` : list }
      : remoteLimit(`${loc}\n${text}`, c);
    if (limit && !limit.home && !visa) {
      outs.push(`Remote only from ${quote(limit.place)}, not where you live`);
      notes.push(`Work there: remote only from ${quote(limit.place)}`);
      accessPart = access('no', 0, `Remote only from ${quote(limit.place)}`);
    } else if (amb) accessPart = mayExclude(amb);
    else if (limit?.home) {
      const detail = `Remote from ${quote(limit.place)}, open to you`;
      accessPart = access('yes', ACCESS_POINTS.open, detail, 'remote, open to you');
    } else if (visa) {
      accessPart = access('yes', ACCESS_POINTS.open, `Remote, and visa help: ${quote(visa)}`);
    } else if (country?.access === 'hard' && !WORLDWIDE.test(fold(loc))) {
      // "Remote" listed under San Francisco usually means remote within that country.
      const ask = `listed for ${country.name}, ask whether you can work from where you live`;
      checks.push(`Remote: ${ask}`);
      notes.push(`Work there: remote, ${ask}`);
      accessPart = access('unclear', ACCESS_POINTS.unclear, `Remote, ${ask}`);
    } else {
      const detail = 'Remote, no country limit stated';
      accessPart = access('unclear', ACCESS_POINTS.remoteUnstated, detail, 'remote');
    }
  } else {
    if (atHome) {
      accessPart = access('yes', ACCESS_POINTS.open, `${loc}: where you live`, 'where you live');
    } else if (visa) {
      accessPart = access('yes', ACCESS_POINTS.open, `Visa help: ${quote(visa)}`, 'visa help');
    } else if ((visaMaybe || relocation) && country?.access === 'possible') {
      const detail = `${country.name}: ${quote((visaMaybe ?? relocation)!)}; ask whether they help with the visa`;
      const short = visaMaybe ? 'visa help possible' : 'relocation help';
      accessPart = access('unclear', ACCESS_POINTS.relocation, detail, short);
      if (amb) checks.push(`Work authorization: ${quote(amb)}`);
    } else if (amb) accessPart = mayExclude(amb);
    else if (!country) {
      const detail = loc ? `${loc}: country not recognised` : 'Location not stated';
      accessPart = access('unclear', ACCESS_POINTS.unknown, detail);
    } else if (country.access === 'easy') {
      const detail = `${country.name}: ${country.note}`;
      accessPart = access('yes', ACCESS_POINTS.open, detail, country.name);
    } else {
      const hard = country.access === 'hard';
      accessPart = access(
        'unclear',
        hard ? ACCESS_POINTS.hard : ACCESS_POINTS.visaNeeded,
        `${country.name}: ${country.note}`,
        hard ? undefined : country.name,
      );
      notes.push(`Work there: ${country.name}. ${country.note}`);
      if (hard) {
        checks.push(
          `Work there: ${country.name}, ${country.note.charAt(0).toLowerCase()}${country.note.slice(1)}`,
        );
      }
    }
  }
  if (outs.length) return outResult(outs, notes);

  // --- When and how long (internships), or the experience asked (jobs) ---
  const timing: Part[] = [];
  if (studentType) {
    const w = c.when;
    const window = span(w.from, w.to);
    const periods = readPeriods(title, description, w.minMonths);
    const fitting = periods.find((p) => periodFits(p, w.from, w.to, w.minMonths));
    const when: Part = {
      id: 'when',
      label: 'When',
      state: 'unclear',
      points: NOT_STATED.when,
      detail: 'No dates stated',
      short: null,
    };
    if (fitting?.yearOnly) {
      when.detail = `${quoteAt(fitting.index, fitting.length)} in title, no months stated`;
    } else if (fitting) {
      const q = quoteAt(fitting.index, fitting.length);
      when.state = 'yes';
      when.points = FIT_MAX.when;
      when.detail = `${q} (${span(fitting.from, fitting.to)}) fits ${window}`;
      when.short = q.slice(1, -1);
    } else if (periods.length) {
      const p = periods[0]!;
      // Every date it names is behind us: the posting was left online.
      const thisMonth = now.getUTCFullYear() * 12 + now.getUTCMonth();
      if (periods.every((x) => x.to < thisMonth)) {
        return outResult([`${quoteAt(p.index, p.length)} is over`], notes);
      }
      when.state = 'no';
      when.points = 0;
      when.detail = `${quoteAt(p.index, p.length)} (${span(p.from, p.to)}), you are free ${window}`;
      checks.push(`When: ${when.detail}`);
      notes.push(`When: ${when.detail}`);
    }
    const length: Part = {
      id: 'length',
      label: 'Length',
      state: 'unclear',
      points: NOT_STATED.length,
      detail: 'No length stated',
      short: null,
    };
    // A PFE is as long as your school says, so its length is not checked.
    if (o.opportunity_type === 'pfe') length.detail = 'A PFE: length not checked';
    else {
      const stay =
        w.minMonths === w.maxMonths ? months(w.maxMonths) : `${w.minMonths}–${months(w.maxMonths)}`;
      const lengths = readLengths(title, description);
      const ok = lengths.find((l) => l.min <= w.maxMonths);
      if (ok) {
        length.state = 'yes';
        length.points = FIT_MAX.length;
        length.detail = `${quoteAt(ok.index, ok.length)}, you can stay ${stay}`;
      } else if (lengths.length) {
        const l = lengths[0]!;
        length.state = 'no';
        length.points = 0;
        length.detail = `${quoteAt(l.index, l.length)}, you can stay up to ${months(w.maxMonths)}`;
        checks.push(`Length: ${length.detail}`);
        notes.push(`Length: ${length.detail}`);
      }
    }
    timing.push(when, length);
    const exp = c.experience.find(text);
    if (exp) {
      checks.push(`Experience: ${quote(exp)} asked`);
      notes.push(`Experience: ${quote(exp)} asked`);
    }
  } else {
    const asked = levelAsked(o);
    timing.push({
      id: 'experience',
      label: 'Experience',
      state: asked ? 'yes' : 'unclear',
      points: asked ? FIT_MAX.experience : NOT_STATED.experience,
      detail: asked ? `Within your level: ${asked.why}` : 'No experience stated',
      short: null,
    });
  }

  // --- Other things to check first ---
  if (o.posted_at && timing[0]!.state !== 'yes') {
    const days = Math.floor((now.getTime() - Date.parse(o.posted_at)) / 86_400_000);
    if (days > STALE_DAYS) {
      const age = months(Math.round(days / 30.4));
      checks.push(`Posted ${age} ago: make sure it is still open`);
      notes.push(`Old posting: published ${age} ago, it may no longer be open`);
    }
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
    const yours = profile.gradeRaw
      ? `Your ${profile.gradeRaw} is unverified`
      : 'Compare it with your own';
    notes.push(`GPA requirement: ${quote(gpa)} requested. ${yours}`);
  }
  if (o.language === 'other') {
    checks.push('Language: posting not in English or French');
    notes.push('Language: the posting is not in English or French');
  }
  const agreement = c.agreement.find(description);
  if (agreement) {
    notes.push(
      `School agreement: ${quote(agreement)} mentioned. Check with your school before applying`,
    );
  }

  // --- Role ---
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
      if (roleMatcher(mine).find(title)) {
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
  if (!role.points) checks.push('Role: the title names none of your roles');

  // --- Skills ---
  const distinct = (xs: string[]) => [...new Map(xs.map((s) => [fold(s), s])).values()];
  const yours = distinct(c.skills.all(text));
  const yourKeys = new Set(yours.map(fold));
  const others = distinct(c.tech.all(text)).filter((t) => !yourKeys.has(fold(t)));
  const listed = yours.length + others.length;
  const skills: Part = {
    id: 'skills',
    label: 'Skills',
    points: listed
      ? Math.round((FIT_MAX.skills * yours.length) / Math.max(MIN_LISTED_TOOLS, listed))
      : NOT_STATED.skills,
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

  // --- Extras ---
  const watch = c.watchlist.has(fold(o.org.trim()));
  const paid = c.paid.find(description);
  const help = visa ?? relocation;
  const extras: Part = {
    id: 'extras',
    label: 'Extras',
    points: Math.min(
      FIT_MAX.extras,
      (watch ? EXTRA_POINTS.watchlist : 0) +
        (help ? EXTRA_POINTS.visa : 0) +
        (paid ? EXTRA_POINTS.paid : 0),
    ),
    detail:
      [
        watch && 'On your watchlist',
        help && `Visa or relocation help: ${quote(help)}`,
        paid && `Pay: ${quote(paid)}`,
      ]
        .filter(Boolean)
        .join(' · ') || 'No visa help or pay mentioned',
    short: watch ? 'watchlist' : paid ? 'paid' : null,
  };

  const parts = [role, accessPart, ...timing, skills, extras];
  const t = STRICTNESS[r.strictness];
  const sum = parts.reduce((n, p) => n + p.points, 0);
  const score = Math.min(100, checks.length ? Math.min(sum, t.apply - 1) : sum);
  const verdict = score >= t.apply ? 'apply' : score >= t.maybe ? 'maybe' : 'skip';

  const strengths = parts
    .filter((p) => p.short && p.points > 0)
    .sort((a, b) => b.points - a.points)
    .map((p) => p.short!);
  const summary =
    checks.length && verdict !== 'skip'
      ? `Check first: ${checks[0]}`
      : [...new Set(strengths)].slice(0, 4).join(', ') || 'No strong signals';
  const signals: ScoreSignal[] = [
    ...parts.map((p) => ({
      id: p.id,
      kind: 'fit' as const,
      label: p.label,
      detail: p.detail,
      points: p.points,
      max: FIT_MAX[p.id],
      ...(p.state ? { state: p.state } : {}),
    })),
    ...checks.map((detail) => ({
      id: 'check',
      kind: 'check' as const,
      label: 'Check',
      detail,
      points: 0,
    })),
  ];
  return {
    score,
    verdict,
    breakdown: { version: 3, summary, signals },
    eligibilityNotes: notes.length ? notes.join('\n') : null,
  };
}
