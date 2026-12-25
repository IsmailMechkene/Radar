// Pure view logic for the Opportunities page: deadline chips, views, the list query and the
// copy-for-review text. Filtering and sorting happen in the database (opportunity-query.ts). Unit tested; no DOM or React.
import {
  CLOSING_SOON_DAYS,
  type OpportunityQuery,
  type SortId,
  type ViewId,
} from '../../../core/db/opportunity-query';
import type { OpportunityDetail, OpportunityListItem, ScoreSignal } from '../../../core/db/schemas';
import { calendarDaysBetween, formatLongDate, formatShortDate } from './dates';

type Item = OpportunityListItem;
export type Verdict = NonNullable<Item['verdict']>;
export type RemoteType = Item['remote_type'];

export interface Ctx {
  now: Date;
  timeZone: string;
  /** Items first seen after this instant count as new. */
  newSince: string;
}

// ---------- deadline chip (design `chip()`) ----------

export type DeadlineTone = 'red' | 'amber' | 'neutral' | 'none';

export interface DeadlineChip {
  short: string;
  long: string;
  tone: DeadlineTone;
  /** Inferred from a past cycle: dashed outline, "~" prefix, never presented as confirmed. */
  expected: boolean;
  /** Days until the deadline in the user's time zone; null when there is no date. */
  days: number | null;
}

export function daysUntilDeadline(item: Pick<Item, 'deadline_at'>, ctx: Ctx): number | null {
  if (!item.deadline_at) return null;
  return calendarDaysBetween(ctx.now, new Date(item.deadline_at), ctx.timeZone);
}

export function deadlineChip(
  item: Pick<Item, 'deadline_at' | 'deadline_status'>,
  ctx: Ctx,
): DeadlineChip {
  const days = daysUntilDeadline(item, ctx);
  if (days === null || !item.deadline_at) {
    return item.deadline_status === 'rolling'
      ? { short: 'Rolling', long: 'Rolling deadline', tone: 'none', expected: false, days: null }
      : { short: 'No deadline', long: 'No deadline', tone: 'none', expected: false, days: null };
  }
  const label = formatShortDate(item.deadline_at, ctx.timeZone);
  let short: string;
  let long: string;
  let tone: DeadlineTone;
  if (days < 0) {
    short = 'Overdue';
    long = days === -1 ? 'Overdue by 1 day' : `Overdue by ${-days} days`;
    tone = 'red';
  } else if (days === 0) {
    short = 'Closes today';
    long = 'Closes today';
    tone = 'amber';
  } else if (days <= 14) {
    short = days === 1 ? '1 day left' : `${days} days left`;
    long = days === 1 ? 'Closes tomorrow' : `Closes in ${days} days`;
    tone = 'amber';
  } else {
    short = label;
    long = `Closes ${label}`;
    tone = 'neutral';
  }
  const expected = item.deadline_status === 'expected';
  if (expected) {
    short = `~ ${short}`;
    long = days >= 0 && days <= 14 ? `Expected in ${days} days` : `Expected ${label}`;
  }
  return { short, long, tone, expected, days };
}

// ---------- views and filters ----------

export const VIEWS: readonly { id: ViewId; label: string }[] = [
  { id: 'foryou', label: 'For you' },
  { id: 'strong', label: 'Strong' },
  { id: 'starred', label: 'Starred' },
  { id: 'hidden', label: 'Hidden' },
];
export type { ViewId, SortId };

export const VERDICT_LABELS: Record<Verdict, string> = {
  apply: 'Strong',
  maybe: 'Possible',
  needs_review: 'Needs review',
  skip: 'Hidden',
};

export const REMOTE_LABELS: Record<RemoteType, string> = {
  remote: 'Remote',
  hybrid: 'Hybrid',
  onsite: 'On-site',
  unknown: 'Not stated',
};

export interface Filters {
  country: string | null;
  remoteOnly: boolean;
  closingSoon: boolean;
  newOnly: boolean;
  /** Exactly these postings (opened from a new-match alert). */
  matches: number[] | null;
}

export const NO_FILTERS: Filters = {
  country: null,
  remoteOnly: false,
  closingSoon: false,
  newOnly: false,
  matches: null,
};

export const anyFilter = (f: Filters): boolean =>
  f.country !== null || f.remoteOnly || f.closingSoon || f.newOnly || f.matches !== null;

/** What the page asks the database for. */
export function listQuery(o: {
  view: ViewId;
  filters: Filters;
  search: string;
  sort: SortId;
  limit: number;
  newSince: string;
}): OpportunityQuery {
  return {
    view: o.view,
    country: o.filters.country,
    remoteOnly: o.filters.remoteOnly,
    closingSoon: o.filters.closingSoon,
    newSince: o.filters.newOnly ? o.newSince : null,
    ids: o.filters.matches,
    search: o.search,
    sort: o.sort,
    limit: o.limit,
  };
}

/** First visit: the last 3 days count as new. */
export function newSinceFor(lastSeenAt: string | null, now: Date): string {
  return lastSeenAt ?? new Date(now.getTime() - 3 * 86_400_000).toISOString();
}

export const SORTS: readonly { id: SortId; label: string }[] = [
  { id: 'score', label: 'Best match' },
  { id: 'deadline', label: 'Deadline' },
  { id: 'newest', label: 'Newest' },
];

/** "Paris, France" or "Paris, France +3 places" for a role posted in several places. */
export function placeLine(item: { location: string | null; ids: readonly number[] }): string {
  const more = item.ids.length - 1;
  const first = item.location ?? '—';
  return more > 0 ? `${first} +${more} place${more === 1 ? '' : 's'}` : first;
}

/** One sentence explaining why nothing matches, e.g. "No strong roles in France." */
export function describeEmpty(view: ViewId, f: Filters, query: string): string {
  const parts = [
    view === 'strong' ? 'No strong roles' : view === 'hidden' ? 'No hidden roles' : 'No roles',
  ];
  if (view === 'starred') parts.push('that you starred');
  if (f.remoteOnly) parts.push('that are remote');
  if (f.closingSoon) parts.push(`closing within ${CLOSING_SOON_DAYS} days`);
  if (f.country) parts.push(`in ${f.country}`);
  if (f.newOnly) parts.push('new since your last visit');
  if (f.matches) parts.push('from the new-match alert');
  if (query.trim()) parts.push(`matching “${query.trim()}”`);
  return `${parts.join(' ')}.`;
}

// ---------- detail helpers ----------

export const VERDICT_HEADLINES: Record<Verdict, string> = {
  apply: 'Strong match',
  maybe: 'Worth a look',
  needs_review: 'Check eligibility first',
  skip: 'Weak match',
};

/** "Filtered out" when a rule put the posting out, else the verdict's headline. */
export function scoreHeadline(d: Pick<OpportunityDetail, 'verdict' | 'breakdown'>): string {
  if (!d.verdict) return 'Not scored yet';
  if (d.breakdown?.signals.some((s) => s.kind === 'out')) return 'Filtered out';
  return VERDICT_HEADLINES[d.verdict];
}

export const IMPORTANCE_LABELS = {
  off: 'Off',
  low: 'Low importance',
  normal: 'Normal importance',
  high: 'High importance',
} as const;
export const RATING_LABELS = { strong: 'Strong', partial: 'Partial', none: 'None' } as const;

export const GATE_LABELS = { yes: 'Yes', unclear: 'Unclear', no: 'No' } as const;

const KIND_ORDER = { out: 0, check: 1, gate: 2, fit: 3, factor: 3, bonus: 4 } as const;

/**
 * Score card order. Why it is out, what to check, the gates (in engine order), then the fit parts
 * (version 3) or factors and bonuses (version 2) by points. Version 1 (until re-scored): biggest
 * contributions first, penalties last.
 */
export function orderedSignals(b: OpportunityDetail['breakdown']): ScoreSignal[] {
  if (!b) return [];
  if (b.version === 1) return [...b.signals].sort((x, y) => y.points - x.points);
  return [...b.signals].sort(
    (x, y) =>
      KIND_ORDER[x.kind ?? 'factor'] - KIND_ORDER[y.kind ?? 'factor'] ||
      (x.kind === 'gate' ? 0 : y.points - x.points),
  );
}

export interface EligibilityNote {
  label: string;
  detail: string;
}

/** One note per line; "Label: detail" splits at the first colon. */
export function parseEligibilityNotes(text: string | null): EligibilityNote[] {
  if (!text) return [];
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf(': ');
      return i > 0
        ? { label: line.slice(0, i), detail: line.slice(i + 2) }
        : { label: line, detail: '' };
    });
}

export function wordCount(text: string | null): number {
  return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

/** Plain text for "Copy for deep review": everything needed to judge the posting elsewhere. */
export function deepReviewText(d: OpportunityDetail, ctx: Pick<Ctx, 'now' | 'timeZone'>): string {
  const lines: string[] = [
    `${d.title}`,
    `${[d.org, d.location, REMOTE_LABELS[d.remote_type]].filter(Boolean).join(' · ')}`,
  ];
  lines.push(`Link: ${d.apply_url ?? d.url}`);
  if (d.score !== null) {
    lines.push(
      '',
      `Score: ${Math.round(d.score)}/100${d.verdict ? ` (${VERDICT_LABELS[d.verdict]})` : ''}`,
    );
  }
  if (d.breakdown?.signals.length) {
    for (const s of d.breakdown.signals) {
      if (s.kind === 'out' || s.kind === 'check') {
        lines.push(`- ${s.kind === 'out' ? 'Out' : 'Check first'}: ${s.detail}`);
        continue;
      }
      if (s.kind === 'gate') {
        lines.push(`- ${s.label}: ${s.state ? GATE_LABELS[s.state] : ''} (${s.detail})`);
        continue;
      }
      if (s.kind === 'fit') {
        lines.push(`- ${s.label}: ${s.points}/${s.max ?? '?'} (${s.detail})`);
        continue;
      }
      const pts = s.points > 0 ? `+${s.points}` : `${s.points}`;
      const detail = [s.rating && RATING_LABELS[s.rating], s.detail].filter(Boolean).join(' · ');
      lines.push(`- ${s.label}: ${pts}${detail ? ` (${detail})` : ''}`);
    }
  }
  const notes = parseEligibilityNotes(d.eligibility_notes);
  if (notes.length) {
    lines.push('', 'Eligibility notes:');
    for (const n of notes) lines.push(`- ${n.label}${n.detail ? `: ${n.detail}` : ''}`);
  }
  const chip = deadlineChip(d, { ...ctx, newSince: '' });
  lines.push(
    '',
    d.deadline_at
      ? `Deadline: ${formatLongDate(d.deadline_at, ctx.timeZone)} (${d.deadline_status}, ${chip.long.toLowerCase()})`
      : `Deadline: ${chip.long.toLowerCase()}`,
  );
  if (d.deadline_text) lines.push(`Quoted: “${d.deadline_text}”`);
  if (d.sources.length) {
    lines.push('', 'Sources:');
    for (const s of d.sources) lines.push(`- ${s.name}: ${s.url}`);
  }
  if (d.description) lines.push('', 'Description:', d.description);
  return lines.join('\n');
}

// ---------- org monogram ----------

const SUFFIXES = new Set(['ai', 'inc', 'inc.', 'ltd', 'llc', 'gmbh', 'sas', 'sa', 'ag', 'office']);

/** "Hugging Face" -> "HF", "Mistral AI" -> "M", "MBZUAI" -> "MB", "InstaDeep" -> "ID", "Erasmus+ office" -> "E+". */
export function monogram(org: string): string {
  // Words that start with a letter or digit only ("Erasmus+ (via my school)" -> "EV", not "E(").
  const words = org
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+/u, ''))
    .filter((w) => w && !SUFFIXES.has(w.toLowerCase()));
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  const w = words[0] ?? org;
  if (/^[A-Z0-9]{3,}$/.test(w)) return w.slice(0, 2);
  if (w.endsWith('+')) return `${w[0]!.toUpperCase()}+`;
  // CamelCase: capitals that start a lowercase run ("InstaDeep" -> "ID", "DeepL" -> "D").
  const caps = w.match(/[A-Z](?=[a-z])/g);
  if (caps && caps.length >= 2) return caps.slice(0, 2).join('');
  return w[0]?.toUpperCase() ?? '?';
}

/** Stable hue (0-359) per organisation for the monogram tile. */
export function monogramHue(org: string): number {
  let h = 0;
  for (const ch of org) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}
