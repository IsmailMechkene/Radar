import { ChevronDown, ChevronRight, CircleCheck, CircleX } from 'lucide-react';
import { useState } from 'react';
import type { StoredReview } from '../../../../shared/ipc';
import { Icon } from '../../../components/Icon';
import { cn } from '../../../components/lib/cn';
import {
  gradeTone,
  ratingTone,
  reasonLine,
  reviewedLine,
  sortedRatings,
  verdictLabel,
} from '../../lib/copilot';

const GRADE_TILE = {
  green: 'bg-green-soft text-green',
  amber: 'bg-amber-soft text-amber',
  gray: 'bg-gray-soft text-fg-2',
} as const;

const RATING_FILL = { red: 'bg-red', amber: 'bg-amber', green: 'bg-green' } as const;

/** Five small segments, filled up to the score (1 to 5) in the rating's color. */
function Meter({ score }: { score: number }) {
  const fill = RATING_FILL[ratingTone(score)];
  return (
    <span className="flex gap-0.5" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={cn('h-1.5 w-3 rounded-full', n <= score ? fill : 'bg-fill-2')} />
      ))}
    </span>
  );
}

function Points({
  title,
  points,
  tone,
  empty,
}: {
  title: string;
  points: string[];
  tone: 'red' | 'green';
  empty: string;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="m-0 text-footnote font-semibold text-fg-2">{title}</h3>
      {points.length === 0 ? (
        <p className="m-0 text-subhead text-fg-3">{empty}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {points.map((p, i) => (
            <li key={i} className="flex gap-2 text-body">
              <Icon
                icon={tone === 'red' ? CircleX : CircleCheck}
                size={14}
                className={cn('mt-0.5 shrink-0', tone === 'red' ? 'text-red' : 'text-green')}
              />
              <span>{p}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * One review, most useful first: the verdict and why, both scores labelled, what holds it back
 * next to what works, the next step, then the ten ratings (lowest first, folded away).
 */
export function ReviewView({
  stored,
  ruleScore,
  timeZone,
}: {
  stored: StoredReview;
  ruleScore: number | null;
  timeZone: string;
}) {
  const [showRatings, setShowRatings] = useState(false);
  const r = stored.review;
  const tone = gradeTone(stored.grade);
  const ratings = sortedRatings(r);
  const holdingBack = [...r.redFlags, ...r.gaps];

  return (
    <div className="flex flex-col gap-5 px-5 py-4.5">
      <div className="flex items-start gap-4">
        <div
          aria-hidden="true"
          className={cn(
            'grid size-14 shrink-0 place-items-center rounded-xl text-title-1 font-bold',
            GRADE_TILE[tone],
          )}
        >
          {stored.grade}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-title-3 font-semibold">
            <span className="sr-only">Grade {stored.grade}: </span>
            {verdictLabel(stored.grade)}
          </h3>
          <p className="m-0 mt-0.5 text-body text-fg-2">{reasonLine(r, stored.grade)}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-footnote text-fg-3">
            <span>
              <b className="font-semibold text-fg tabular-nums">{r.score.toFixed(1)}</b> / 5 AI
              review
            </span>
            <span>
              <b className="font-semibold text-fg tabular-nums">
                {ruleScore === null ? '–' : Math.round(ruleScore)}
              </b>{' '}
              / 100 your rules
            </span>
            <span>{reviewedLine(stored.reviewedAt, stored.model, timeZone)}</span>
          </div>
        </div>
      </div>

      <div className="rounded-lg bg-accent-soft px-3.5 py-2.75 text-body">
        <span className="font-semibold text-accent">Next step: </span>
        {r.nextStep}
      </div>

      <div className="grid grid-cols-2 gap-6">
        <Points title="Holding it back" points={holdingBack} tone="red" empty="Nothing major." />
        <Points title="What works" points={r.strengths} tone="green" empty="Nothing stands out." />
      </div>

      <div className="flex flex-col gap-1 text-body">
        <p className="m-0">{r.summary}</p>
        <p className="m-0 text-fg-2">
          <span className="font-semibold text-fg">Pay: </span>
          {r.salary ?? 'not stated in the posting.'}
        </p>
      </div>

      <section className="flex flex-col">
        <button
          type="button"
          aria-expanded={showRatings}
          onClick={() => setShowRatings((v) => !v)}
          className="focus-ring flex items-center gap-1.5 self-start rounded-2xs py-1 text-footnote font-semibold text-fg-2 hover:text-fg"
        >
          <Icon icon={showRatings ? ChevronDown : ChevronRight} size={13} />
          All 10 ratings, lowest first
        </button>
        {showRatings &&
          ratings.map((x) => (
            <div
              key={x.dimension}
              className="grid grid-cols-[132px_70px_minmax(0,1fr)] items-baseline gap-3 py-1.75 hairline-b border-line"
            >
              <span className="text-subhead font-medium">{x.label}</span>
              <span className="self-center">
                <Meter score={x.score} />
                <span className="sr-only">{x.score} of 5</span>
              </span>
              <span className="text-subhead text-fg-2">{x.note}</span>
            </div>
          ))}
      </section>
    </div>
  );
}
