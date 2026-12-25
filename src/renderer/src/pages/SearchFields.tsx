import { Briefcase, CalendarRange, Globe, House, MapPin, Radar, TrendingUp } from 'lucide-react';
import { useMemo } from 'react';
import { countryNames, REGIONS } from '../../../core/places';
import { FIELDS } from '../../../core/rules/personal';
import type { SearchAnswers } from '../../../core/settings/schema';
import { GroupedRow } from '../../components/GroupedList';
import { ChoiceChip } from '../../components/Pill';
import { SegmentedControl } from '../../components/SegmentedControl';
import { Select } from '../../components/Select';
import {
  defaultAvailability,
  EXPERIENCE_SEGMENTS,
  LENGTH_OPTIONS,
  MODE_CHOICES,
  monthOptions,
  toggled,
  withAvailability,
  WORKPLACE_SEGMENTS,
} from '../lib/search';

interface SearchFieldsProps {
  value: SearchAnswers;
  onChange: <K extends keyof SearchAnswers>(key: K, value: SearchAnswers[K]) => void;
  /** One step of the first launch, which asks the mode by itself; all rows without it. */
  part?: 'target' | 'terms';
}

const COUNTRIES = countryNames().map((c) => ({ value: c, label: c }));
const FIELD_IDS = FIELDS.map((f) => f.id);

/** The search questions as settings rows: used by the first launch (in steps) and by Settings > Search. */
export function SearchFields({ value: v, onChange, part }: SearchFieldsProps) {
  const now = useMemo(() => new Date(), []);
  const free = v.availability ?? defaultAvailability(now);
  const setFree = (patch: Partial<typeof free>) =>
    onChange('availability', withAvailability(free, patch));
  const lengths = (current: number) =>
    [...new Set([...LENGTH_OPTIONS, current])]
      .sort((a, b) => a - b)
      .map((n) => ({ value: String(n), label: n === 1 ? '1 month' : `${n} months` }));

  return (
    <>
      {!part && (
        <GroupedRow
          icon={Radar}
          tile="blue"
          title="Looking for"
          description={MODE_CHOICES.find((m) => m.value === v.searchMode)?.description}
        >
          <SegmentedControl
            label="Looking for"
            value={v.searchMode}
            segments={MODE_CHOICES.map(({ value, label }) => ({ value, label }))}
            onChange={(m) => onChange('searchMode', m)}
          />
        </GroupedRow>
      )}
      {part !== 'target' && v.searchMode !== 'internships' && (
        <GroupedRow
          icon={TrendingUp}
          tile="indigo"
          title="Experience"
          description="Jobs that ask for more are never shown"
        >
          <SegmentedControl
            label="Experience"
            value={v.experience}
            segments={EXPERIENCE_SEGMENTS}
            onChange={(e) => onChange('experience', e)}
          />
        </GroupedRow>
      )}
      {part !== 'terms' && (
        <>
          <GroupedRow
            icon={Briefcase}
            tile="sky"
            title="Your field"
            description="Titles in these fields score highest"
            below={
              <div role="group" aria-label="Your field" className="flex flex-wrap gap-1.5">
                {FIELDS.map((f) => (
                  <ChoiceChip
                    key={f.id}
                    label={f.label}
                    on={v.fields.includes(f.id)}
                    // The last one stays: with no field every title would score the same.
                    disabled={v.fields.length === 1 && v.fields[0] === f.id}
                    onClick={() => onChange('fields', toggled(FIELD_IDS, v.fields, f.id))}
                  />
                ))}
              </div>
            }
          />
          <GroupedRow
            icon={House}
            tile="green"
            title="Where you live"
            description="Decides which remote roles are open to you and where you need a visa"
          >
            <Select
              label="Where you live"
              filterable
              value={v.homeCountry}
              options={COUNTRIES}
              onChange={(c) => onChange('homeCountry', c)}
            />
          </GroupedRow>
          <GroupedRow
            icon={MapPin}
            tile="teal"
            title="Where to search"
            description="Your own country is always included"
            below={
              <div role="group" aria-label="Where to search" className="flex flex-wrap gap-1.5">
                {REGIONS.map((r) => (
                  <ChoiceChip
                    key={r}
                    label={r}
                    on={v.targetRegions.includes(r)}
                    disabled={v.targetRegions.length === 1 && v.targetRegions[0] === r}
                    onClick={() => onChange('targetRegions', toggled(REGIONS, v.targetRegions, r))}
                  />
                ))}
              </div>
            }
          />
        </>
      )}
      {part !== 'target' && (
        <GroupedRow
          icon={Globe}
          tile="blue"
          title="Workplace"
          description="Any shows on-site, hybrid and remote"
        >
          <SegmentedControl
            label="Workplace"
            value={v.remotePreference}
            segments={WORKPLACE_SEGMENTS}
            onChange={(w) => onChange('remotePreference', w)}
          />
        </GroupedRow>
      )}
      {part !== 'target' && v.searchMode !== 'jobs' && (
        <GroupedRow
          icon={CalendarRange}
          tile="red"
          title="When you are free"
          description="An internship outside these dates, or longer than you can stay, ranks lower"
          below={
            // The dates and the length each stay on one line.
            <div className="flex flex-wrap gap-1.5 text-subhead text-fg-2">
              <span className="flex items-center gap-1.5">
                <Select
                  label="Free from"
                  align="start"
                  value={free.from}
                  options={monthOptions(now, free.from)}
                  onChange={(from) => setFree({ from })}
                />
                to
                <Select
                  label="Free until"
                  align="start"
                  value={free.to}
                  options={monthOptions(now, free.to)}
                  onChange={(to) => setFree({ to })}
                />
              </span>
              <span className="flex items-center gap-1.5">
                for
                <Select
                  label="Shortest stay"
                  align="start"
                  value={String(free.minMonths)}
                  options={lengths(free.minMonths)}
                  onChange={(n) => setFree({ minMonths: Number(n) })}
                />
                to
                <Select
                  label="Longest stay"
                  align="start"
                  value={String(free.maxMonths)}
                  options={lengths(free.maxMonths)}
                  onChange={(n) => setFree({ maxMonths: Number(n) })}
                />
              </span>
            </div>
          }
        />
      )}
    </>
  );
}
