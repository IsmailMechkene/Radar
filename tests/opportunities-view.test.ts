import { describe, expect, it } from 'vitest';
import type { OpportunityDetail, OpportunityListItem } from '../src/core/db/schemas';
import {
  calendarDaysBetween,
  formatLongDate,
  formatShortDate,
  formatVisit,
  longAge,
  shortAge,
} from '../src/renderer/src/lib/dates';
import {
  anyFilter,
  deadlineChip,
  deepReviewText,
  describeEmpty,
  listQuery,
  monogram,
  monogramHue,
  newSinceFor,
  NO_FILTERS,
  orderedSignals,
  parseEligibilityNotes,
  placeLine,
  scoreHeadline,
  type Ctx,
} from '../src/renderer/src/lib/opportunities';

const NOW = new Date('2026-10-16T08:00:00.000Z'); // 09:00 in Tunis
const TZ = 'Africa/Tunis';
const ctx: Ctx = { now: NOW, timeZone: TZ, newSince: '2026-10-15T00:00:00.000Z' };
const inDays = (d: number, hourUtc = 21) => {
  const x = new Date(NOW.getTime() + d * 86_400_000);
  x.setUTCHours(hourUtc, 59, 0, 0);
  return x.toISOString();
};

let nextId = 1;
function item(over: Partial<OpportunityListItem> = {}): OpportunityListItem {
  return {
    id: nextId++,
    org: 'Acme',
    title: 'ML Intern',
    location: 'Paris',
    remote_type: 'onsite',
    opportunity_type: 'internship',
    url: 'https://example.com/x',
    apply_url: null,
    posted_at: '2026-10-14T08:00:00.000Z',
    deadline_at: null,
    deadline_status: 'unknown',
    score: 50,
    verdict: 'maybe',
    starred: false,
    first_seen_at: '2026-10-14T08:00:00.000Z',
    source_name: 'Greenhouse',
    source_kind: 'greenhouse',
    source_access_method: 'api',
    source_count: 1,
    summary: null,
    ...over,
  };
}

describe('dates in the user time zone', () => {
  it('counts calendar days, not 24-hour blocks', () => {
    expect(calendarDaysBetween(NOW, new Date(inDays(0)), TZ)).toBe(0); // 22:59 Tunis, same day
    expect(calendarDaysBetween(NOW, new Date(inDays(0, 23)), TZ)).toBe(1); // 00:59 next day in Tunis
    expect(calendarDaysBetween(NOW, new Date(inDays(-2)), TZ)).toBe(-2);
  });

  it('formats dates and ages', () => {
    expect(formatShortDate('2026-11-12T21:59:00.000Z', TZ)).toBe('Nov 12');
    expect(formatLongDate('2026-11-12T21:59:00.000Z', TZ)).toBe('Thu, Nov 12, 2026');
    expect(formatVisit('2026-11-02T17:40:00.000Z', TZ)).toBe('Mon, Nov 2 · 18:40');
    expect(shortAge('2026-10-16T07:30:00.000Z', NOW)).toBe('now');
    expect(shortAge('2026-10-16T02:00:00.000Z', NOW)).toBe('6h');
    expect(shortAge('2026-10-14T08:00:00.000Z', NOW)).toBe('2d');
    expect(shortAge('2026-10-02T08:00:00.000Z', NOW)).toBe('2w');
    expect(longAge('2026-10-15T08:00:00.000Z', NOW)).toBe('1 day ago');
    expect(longAge('2026-10-16T01:00:00.000Z', NOW)).toBe('today');
  });
});

describe('deadline chip (design rules)', () => {
  it('no date, rolling, overdue, today, soon and later', () => {
    expect(deadlineChip(item(), ctx)).toMatchObject({ short: 'No deadline', tone: 'none' });
    expect(deadlineChip(item({ deadline_status: 'rolling' }), ctx).short).toBe('Rolling');
    expect(
      deadlineChip(item({ deadline_at: inDays(-2), deadline_status: 'confirmed' }), ctx),
    ).toMatchObject({
      short: 'Overdue',
      long: 'Overdue by 2 days',
      tone: 'red',
    });
    expect(
      deadlineChip(item({ deadline_at: inDays(0), deadline_status: 'confirmed' }), ctx).short,
    ).toBe('Closes today');
    expect(
      deadlineChip(item({ deadline_at: inDays(9), deadline_status: 'confirmed' }), ctx),
    ).toMatchObject({
      short: '9 days left',
      long: 'Closes in 9 days',
      tone: 'amber',
      expected: false,
    });
    expect(
      deadlineChip(item({ deadline_at: inDays(27), deadline_status: 'confirmed' }), ctx),
    ).toMatchObject({
      short: 'Nov 12',
      long: 'Closes Nov 12',
      tone: 'neutral',
    });
  });

  it('expected dates are marked, never shown as confirmed', () => {
    expect(
      deadlineChip(item({ deadline_at: inDays(2), deadline_status: 'expected' }), ctx),
    ).toMatchObject({
      short: '~ 2 days left',
      long: 'Expected in 2 days',
      expected: true,
    });
    expect(
      deadlineChip(item({ deadline_at: inDays(60), deadline_status: 'expected' }), ctx),
    ).toMatchObject({
      short: '~ Dec 15',
      long: 'Expected Dec 15',
    });
  });
});

describe('what the list asks for', () => {
  it('turns the view and filters into one query', () => {
    const base = { search: '', sort: 'score' as const, limit: 50, newSince: ctx.newSince };
    expect(listQuery({ ...base, view: 'foryou', filters: NO_FILTERS })).toEqual({
      view: 'foryou',
      country: null,
      remoteOnly: false,
      closingSoon: false,
      newSince: null,
      ids: null,
      search: '',
      sort: 'score',
      limit: 50,
    });
    const f = { ...NO_FILTERS, country: 'France', newOnly: true, matches: [3, 4] };
    expect(listQuery({ ...base, view: 'strong', filters: f })).toMatchObject({
      country: 'France',
      newSince: ctx.newSince,
      ids: [3, 4],
    });
    expect(anyFilter(NO_FILTERS)).toBe(false);
    expect(anyFilter(f)).toBe(true);
  });

  it('new since last visit', () => {
    expect(newSinceFor(null, NOW)).toBe('2026-10-13T08:00:00.000Z');
    expect(newSinceFor('2026-10-10T00:00:00.000Z', NOW)).toBe('2026-10-10T00:00:00.000Z');
  });

  it('explains an empty result', () => {
    expect(
      describeEmpty('strong', { ...NO_FILTERS, closingSoon: true, country: 'Germany' }, ''),
    ).toBe('No strong roles closing within 14 days in Germany.');
    expect(describeEmpty('starred', NO_FILTERS, 'rust')).toBe(
      'No roles that you starred matching “rust”.',
    );
  });

  it('one role in several places is one line', () => {
    expect(placeLine({ location: 'Paris', ids: [1] })).toBe('Paris');
    expect(placeLine({ location: 'Paris', ids: [1, 2] })).toBe('Paris +1 place');
    expect(placeLine({ location: null, ids: [1, 2, 3] })).toBe('— +2 places');
  });
});

describe('detail helpers', () => {
  it('parses eligibility notes', () => {
    expect(parseEligibilityNotes('Language: German C1 required\n\nNeeds a convention')).toEqual([
      { label: 'Language', detail: 'German C1 required' },
      { label: 'Needs a convention', detail: '' },
    ]);
    expect(parseEligibilityNotes(null)).toEqual([]);
  });

  it('builds the deep-review text', () => {
    const d: OpportunityDetail = {
      id: 1,
      dedupe_key: 'k',
      source_id: 1,
      org: 'Acme',
      title: 'ML Intern',
      location: 'Paris',
      remote_type: 'remote',
      opportunity_type: 'internship',
      language: 'en',
      url: 'https://example.com/1',
      apply_url: 'https://example.com/1/apply',
      description: 'Python.',
      posted_at: null,
      deadline_at: '2026-11-12T21:59:00.000Z',
      deadline_status: 'confirmed',
      deadline_text: 'Apply by 12 November.',
      eligibility_notes: 'Language: French B2',
      score: 80,
      verdict: 'apply',
      first_seen_at: NOW.toISOString(),
      last_seen_at: NOW.toISOString(),
      closed_at: null,
      starred: false,
      dismissed_at: null,
      breakdown: {
        version: 1,
        summary: 's',
        signals: [
          { id: 'role', label: 'Role match', detail: 'ML', points: 30 },
          { id: 'senior', label: 'Senior wording', detail: 'None', points: -5 },
        ],
      },
      sources: [
        {
          source_id: 1,
          name: 'Greenhouse',
          access_method: 'api',
          url: 'https://example.com/1',
          first_seen_at: NOW.toISOString(),
        },
      ],
      otherPlaces: [],
    };
    const text = deepReviewText(d, { now: NOW, timeZone: TZ });
    expect(text).toContain('ML Intern\nAcme · Paris · Remote\nLink: https://example.com/1/apply');
    expect(text).toContain('Score: 80/100 (Strong)');
    expect(text).toContain('- Role match: +30 (ML)');
    expect(text).toContain('- Senior wording: -5 (None)');
    expect(text).toContain('- Language: French B2');
    expect(text).toContain('Deadline: Thu, Nov 12, 2026 (confirmed, closes nov 12)');
    expect(text).toContain('Quoted: “Apply by 12 November.”');
    expect(text).toContain('- Greenhouse: https://example.com/1');
    expect(text.endsWith('Description:\nPython.')).toBe(true);
  });

  it('orders a version 2 breakdown: out, checks, factors by points, bonuses; Out headline', () => {
    const breakdown = {
      version: 2 as const,
      summary: 'Out: “Senior” in title',
      signals: [
        {
          id: 'role',
          kind: 'factor' as const,
          label: 'Role',
          detail: 'ML',
          points: 20,
          rating: 'partial' as const,
          importance: 'high' as const,
        },
        { id: 'skills', kind: 'factor' as const, label: 'Skills', detail: 'Python', points: 30 },
        { id: 'visa', kind: 'bonus' as const, label: 'Visa friendly', detail: 'x', points: 10 },
        { id: 'check', kind: 'check' as const, label: 'Check', detail: 'GPA', points: 0 },
        { id: 'out', kind: 'out' as const, label: 'Out', detail: '“Senior” in title', points: 0 },
      ],
    };
    expect(orderedSignals(breakdown).map((s) => s.id)).toEqual([
      'out',
      'check',
      'skills',
      'role',
      'visa',
    ]);
    expect(scoreHeadline({ verdict: 'skip', breakdown })).toBe('Filtered out');
    expect(scoreHeadline({ verdict: 'apply', breakdown: { ...breakdown, signals: [] } })).toBe(
      'Strong match',
    );
    expect(scoreHeadline({ verdict: null, breakdown: null })).toBe('Not scored yet');
    // Version 1, until re-scored: biggest first.
    expect(
      orderedSignals({
        version: 1,
        summary: '',
        signals: [
          { id: 'a', label: 'A', detail: '', points: -5 },
          { id: 'b', label: 'B', detail: '', points: 30 },
        ],
      }).map((s) => s.id),
    ).toEqual(['b', 'a']);
  });

  it('monograms and hues are stable', () => {
    expect(monogram('Hugging Face')).toBe('HF');
    expect(monogram('Mistral AI')).toBe('M');
    expect(monogram('MBZUAI')).toBe('MB');
    expect(monogram('Erasmus+ (via my school)')).toBe('EV');
    expect(monogram('Erasmus+ office')).toBe('E+');
    expect(monogram('InstaDeep')).toBe('ID');
    expect(monogram('DeepL')).toBe('D');
    expect(monogramHue('Acme')).toBe(monogramHue('Acme'));
    expect(monogramHue('Acme')).toBeGreaterThanOrEqual(0);
    expect(monogramHue('Acme')).toBeLessThan(360);
  });
});
