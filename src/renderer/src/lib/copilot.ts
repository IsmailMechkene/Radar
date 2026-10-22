import type {
  CopilotCheck,
  CopilotItem,
  CopilotJob,
  CopilotStatus,
  Dimension,
  Grade,
  Review,
} from '../../../shared/ipc';

/** One line under "Claude Code" in Settings after a check. */
export function checkLine(check: CopilotCheck): string {
  if (check.ok) {
    const took =
      check.durationMs === null ? '' : ` · answered in ${(check.durationMs / 1000).toFixed(1)} s`;
    return `${check.version || 'Claude Code'}${took}`;
  }
  switch (check.code) {
    case 'not-found':
      return 'Not found. Install Claude Code, or paste the path to claude.';
    case 'not-signed-in':
      return 'Not signed in. Run claude once in a terminal and log in.';
    case 'timeout':
      return 'No answer in time. Check your connection and try again.';
    default:
      return check.problem;
  }
}

/** Under "Master CV": how much is there. */
export function cvLine(cv: string): string {
  const words = cv.trim() ? cv.trim().split(/\s+/).length : 0;
  return words === 0
    ? 'Paste your full CV. Reviews and tailored CVs start from it.'
    : `${words.toLocaleString('en')} words · reviews and tailored CVs start from it`;
}

export const DIMENSION_LABELS: Record<Dimension, string> = {
  roleFit: 'Role fit',
  skills: 'Skills match',
  level: 'Level',
  location: 'Location and visa',
  language: 'Language',
  company: 'Company and team',
  growth: 'Growth',
  pay: 'Pay',
  odds: 'Interview odds',
  timing: 'Timing',
};

/** A and B are worth applying (green), C is borderline (amber), D and F are not (gray). */
export function gradeTone(grade: Grade): 'green' | 'amber' | 'gray' {
  if (grade === 'A' || grade === 'B') return 'green';
  return grade === 'C' ? 'amber' : 'gray';
}

/** Where one job (a review or a CV) of a posting stands in the queue; null: not in it. */
export function jobState(
  kind: CopilotJob['kind'],
  id: number,
  status: CopilotStatus | null,
): { state: 'running' | 'queued' } | { state: 'failed'; problem: string } | null {
  if (!status) return null;
  if (status.current?.kind === kind && status.current.id === id) return { state: 'running' };
  if (status.queued.some((j) => j.kind === kind && j.id === id)) return { state: 'queued' };
  const failed = status.failures.find((f) => f.kind === kind && f.id === id);
  return failed ? { state: 'failed', problem: failed.problem } : null;
}

export type ItemState = 'reviewed' | 'reviewing' | 'queued' | 'failed' | 'waiting';

/** The review state shown in the list. */
export function itemState(item: CopilotItem, status: CopilotStatus | null): ItemState {
  const job = jobState('review', item.id, status);
  if (job?.state === 'running') return 'reviewing';
  if (job?.state === 'queued') return 'queued';
  if (job?.state === 'failed') return 'failed';
  return item.stored ? 'reviewed' : 'waiting';
}

export function matchesText(item: CopilotItem, text: string): boolean {
  const q = text.trim().toLowerCase();
  return !q || `${item.title} ${item.org} ${item.location ?? ''}`.toLowerCase().includes(q);
}

/** List groups, in order: what to apply to first, then what is left to review. */
export type GroupId = 'apply' | 'borderline' | 'skip' | 'waiting';

export const GROUPS: { id: GroupId; label: string }[] = [
  { id: 'apply', label: 'Worth applying' },
  { id: 'borderline', label: 'Borderline' },
  { id: 'skip', label: 'Not worth it' },
  { id: 'waiting', label: 'Waiting for a review' },
];

export function groupOf(item: CopilotItem): GroupId {
  const grade = item.stored?.grade;
  if (!grade) return 'waiting';
  if (grade === 'A' || grade === 'B') return 'apply';
  return grade === 'C' ? 'borderline' : 'skip';
}

/** The headline of a review: A/B apply, C consider, D/F skip. */
export function verdictLabel(grade: Grade): string {
  if (grade === 'A' || grade === 'B') return 'Worth applying';
  return grade === 'C' ? 'Borderline' : 'Skip';
}

/**
 * The one-line reason under the verdict: for a good grade the strongest point, otherwise what
 * holds it back most (a red flag, else a gap, else the note of the lowest rating).
 */
export function reasonLine(review: Review, grade: Grade): string {
  if (grade === 'A' || grade === 'B') return review.strengths[0] ?? review.summary;
  return review.redFlags[0] ?? review.gaps[0] ?? sortedRatings(review)[0]?.note ?? review.summary;
}

/** The ten ratings, lowest first (what holds a posting back reads first). */
export function sortedRatings(
  review: Review,
): { dimension: Dimension; label: string; score: number; note: string }[] {
  return (Object.keys(DIMENSION_LABELS) as Dimension[])
    .map((d) => ({
      dimension: d,
      label: DIMENSION_LABELS[d],
      score: review.dimensions[d].score,
      note: review.dimensions[d].note,
    }))
    .sort((a, b) => a.score - b.score);
}

/** 1-2 red (a problem), 3 amber (so-so), 4-5 green (good). */
export function ratingTone(score: number): 'red' | 'amber' | 'green' {
  if (score <= 2) return 'red';
  return score === 3 ? 'amber' : 'green';
}

/** "Toronto, ON, CA" -> "Toronto". */
export function shortLocation(location: string | null): string | null {
  const first = location?.split(/[,;/|]/)[0]?.trim();
  return first ? first : null;
}

/** About 15 s per review. "about 3 h 27 min", "about 5 min". */
export function reviewTime(count: number): string {
  const minutes = Math.max(1, Math.round((count * 15) / 60));
  if (minutes < 60) return `about ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `about ${h} h${m ? ` ${m} min` : ''}`;
}

/** How many postings "Review next" queues. */
export const REVIEW_BATCH = 20;

/** Header line: what the queue is doing, or how many are reviewed. */
export function statusLine(items: readonly CopilotItem[], status: CopilotStatus | null): string {
  if (status?.running) {
    const now = status.current
      ? `${status.current.kind === 'cv' ? 'Writing a CV for' : 'Reviewing'} ${status.current.org}`
      : 'Starting';
    return status.queued.length > 0 ? `${now} · ${status.queued.length} more queued` : now;
  }
  const reviewed = items.filter((i) => i.stored).length;
  const waiting = items.length - reviewed;
  return `${reviewed} reviewed · ${waiting} waiting`;
}

/** "Reviewed Oct 20 · Sonnet" (local date). */
export function reviewedLine(reviewedAt: string, model: string, timeZone: string): string {
  const day = new Date(reviewedAt).toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    timeZone,
  });
  return `Reviewed ${day}${model ? ` · ${model.charAt(0).toUpperCase()}${model.slice(1)}` : ''}`;
}
