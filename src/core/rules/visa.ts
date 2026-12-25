// What a posting says about sponsoring a visa, judged sentence by sentence: "visa sponsorship"
// alone proves nothing, because most sentences that contain it refuse it.

export interface VisaStance {
  /** Refused, left open ("may be considered"), offered, or mentioned without an answer. */
  kind: 'no' | 'maybe' | 'yes' | 'mentioned';
  /** Where the sentence part is in the folded text. */
  index: number;
  length: number;
}

/** What the sentence is about. "Company-sponsored lunches" is not a visa. */
const KEY =
  /(?<![\p{L}-])(?:sponsor(?:s|ship|ing)?|visa (?:support|assistance|help)|(?:arrange|obtain|get|support|handle|organi[sz]e|cover|help with) (?:you )?(?:a |an |the |your |j-1 |work )?visas?)(?!\p{L})/gu;
const BOUNDARY = /[.\n!?;•]/;
/** How far around the key a sentence is read. */
const BEFORE = 200;
const AFTER = 110;

/** "do not …", "unable to …", "ineligible for …", right before the key in the same clause. */
const REFUSED_BEFORE =
  /(?:(?:\bnot|n't)(?! only\b)(?! obligated\b)(?! guarantee)|\bcannot|\bunable to|\bineligible for|\bno)\b(?:(?!\bbut\b|\bhowever\b|\bwe\b|\bworry\b)[^:]){0,90}$/u;
/** "authorized to work without …", "must not require …": the applicant has to manage alone. */
const WITHOUT_BEFORE = /\bwithout\b[^:]{0,80}$/u;
const REFUSED_AFTER =
  /^(?:(?!\b(?:who|that|but|we|if)\b)[^:]){0,50}?(?:(?:\b(?:is|are|will|can|could|does|do|may)\s*(?:not|n't)|\bcannot|\b(?:is|are|wo|ca)n't)(?!\s+(?:be\s+)?(?:required|needed|necessary|an? (?:issue|problem)|guaranteed))|\bunavailable\b)|^[^:]{0,20}:\s*(?:no|none|not available)\b/u;
const NOT_NEEDED = /^[^:]{0,30}\bnot\s+(?:be\s+)?(?:required|needed|necessary)\b/u;
/** Job-board summaries: "Visa sponsorship is not specified". Export licences are another matter. */
const NO_ANSWER =
  /^[^:]{0,20}\b(?:policy|not (?:specified|stated|mentioned|disclosed))\b|^ for an export licen/u;
/** "Clinical trial sponsors" and "global sponsorship activations" are about something else. */
const ABOUT_WORK =
  /\bvisas?\b|\bimmigration|\bh-?1-?b\b|\bpermits?\b|\binternational|\bforeign|\bemployment|\bcandidates?\b|sponsorship (?:is )?available/u;
const OPEN_BEFORE =
  /\b(?:may|might|not obligated|not guarantee|case[- ]by[- ]case|discretion)\b[^:]{0,90}$/u;
const OPEN_AFTER =
  /^[^]{0,70}\b(?:may|might|not (?:be )?(?:obligated|guaranteed)|case[- ]by[- ]case|considered|evaluated)\b/u;
/** "Candidates who require sponsorship …" asks; it only offers when the sentence goes on so. */
const ASKED_BEFORE = /\b(?:requir|need)\w*(?:\s+\S+){0,4}\s*$/u;
const WELCOME =
  /\b(?:welcome|encourage|happy|glad|provided?|available|offer(?:ed)?|we (?:can|will|do))\b/u;

const RANK = { no: 3, yes: 2, maybe: 1, mentioned: 0 } as const;

function judge(before: string, key: string, after: string): VisaStance['kind'] | null {
  if (NOT_NEEDED.test(after) || NO_ANSWER.test(after)) return 'mentioned';
  // "If you are eligible to work without sponsorship, …" describes one group of applicants.
  if (WITHOUT_BEFORE.test(before)) return /\bif\b/.test(before) ? 'mentioned' : 'no';
  if (REFUSED_BEFORE.test(before)) {
    return /\bif\b[^,]*$/.test(before) ? 'mentioned' : 'no';
  }
  if (REFUSED_AFTER.test(after)) return 'no';
  if (!ABOUT_WORK.test(`${before}${key}${after}`)) return null;
  if (OPEN_BEFORE.test(before) || OPEN_AFTER.test(after)) return 'maybe';
  if (ASKED_BEFORE.test(before) && !WELCOME.test(after)) return 'mentioned';
  return 'yes';
}

/** The strongest statement about sponsoring in a folded text; a refusal beats an offer. */
export function visaStance(folded: string): VisaStance | null {
  if (!folded.includes('sponsor') && !folded.includes('visa')) return null;
  // The dots of "U.S." and "e.g." do not end a sentence. Same length, so positions stay right.
  const f = folded.replace(/(?<!\p{L})(u\.s\.|e\.g\.|i\.e\.|u\.k\.)/gu, (m) =>
    m.replace(/\./g, ' '),
  );
  let best: VisaStance | null = null;
  for (const m of f.matchAll(KEY)) {
    const end = m.index + m[0].length;
    const before = f
      .slice(Math.max(0, m.index - BEFORE), m.index)
      .split(BOUNDARY)
      .pop()!;
    const after = f.slice(end, end + AFTER).split(BOUNDARY)[0]!;
    const kind = judge(before, m[0], after);
    if (!kind) continue;
    if (best && RANK[best.kind] >= RANK[kind]) continue;
    const from = kind === 'no' || kind === 'maybe' ? clause(before) : 0;
    const tail = kind === 'no' || kind === 'maybe' ? after.slice(0, 40).replace(/\S*$/, '') : '';
    best = { kind, index: m.index - from, length: from + m[0].length + tail.trimEnd().length };
    if (kind === 'no') break;
  }
  return best;
}

/** Length of the last words of `before` worth quoting. */
function clause(before: string): number {
  if (before.length <= 60) return before.trimStart().length;
  const cut = before.slice(-60);
  return cut.length - cut.indexOf(' ') - 1;
}

/** "We are unable to provide relocation assistance", "relocation support is not offered". */
export const NO_RELOCATION =
  /(?:\bnot|n't|\bunable to|\bno)\b[^.\n:]{0,40}\brelocation|\brelocation (?:support|package|assistance)[^.\n:]{0,20}\b(?:not|unavailable)\b/u;
