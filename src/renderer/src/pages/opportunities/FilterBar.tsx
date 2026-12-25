import { memo, useRef, useState, type KeyboardEvent } from 'react';
import type { OpportunityPage } from '../../../../shared/ipc';
import { OptionMenu } from '../../../components/OptionMenu';
import { ChoiceChip, FilterPill } from '../../../components/Pill';
import { Popover } from '../../../components/Popover';
import { cn } from '../../../components/lib/cn';
import { anyFilter, NO_FILTERS, VIEWS, type Filters, type ViewId } from '../../lib/opportunities';

/** Saved views as a tab bar with counts (design: segmented bar, 26 px tabs). */
export function ViewTabs({
  view,
  counts,
  onChange,
}: {
  view: ViewId;
  counts: Record<ViewId, number>;
  onChange: (v: ViewId) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKeyDown(e: KeyboardEvent, i: number) {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = (i + d + VIEWS.length) % VIEWS.length;
    onChange(VIEWS[next]!.id);
    refs.current[next]?.focus();
  }
  return (
    <div
      role="tablist"
      aria-label="Saved views"
      className="mb-3 flex w-max max-w-full items-center gap-0.5 overflow-hidden rounded-lg bg-fill p-0.5 hairline border-line"
    >
      {VIEWS.map((v, i) => {
        const on = v.id === view;
        return (
          <button
            key={v.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(v.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              'focus-ring flex h-6.5 items-center gap-1.5 rounded-sm px-3 text-subhead font-medium whitespace-nowrap',
              'transition-[background-color,color] duration-(--duration-base) ease-out',
              on ? 'bg-control text-fg shadow-segment' : 'text-fg-2 hover:text-fg',
            )}
          >
            {v.label}
            <span className="text-caption-2 text-fg-3 tabular-nums">{counts[v.id]}</span>
          </button>
        );
      })}
    </div>
  );
}

interface FilterBarProps {
  filters: Filters;
  countries: OpportunityPage['countries'];
  resultCount: number;
  onChange: (f: Filters) => void;
}

/** The three filters (country, remote, closing soon) and the result count. */
export const FilterBar = memo(function FilterBar({
  filters: f,
  countries,
  resultCount,
  onChange,
}: FilterBarProps) {
  const [open, setOpen] = useState(false);
  const set = (patch: Partial<Filters>) => onChange({ ...f, ...patch });
  return (
    <div className="relative mb-3.5 flex flex-wrap items-center gap-1.5">
      <div className="relative">
        <FilterPill
          label={f.country ?? 'Country'}
          active={f.country !== null}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          onClear={() => set({ country: null })}
        />
        <Popover open={open} onClose={() => setOpen(false)}>
          <OptionMenu
            label="Country"
            options={countries.map((c) => ({ value: c.name, label: c.name, count: c.count }))}
            selected={f.country ? [f.country] : []}
            onPick={(c) => {
              set({ country: f.country === c ? null : c });
              setOpen(false);
            }}
          />
        </Popover>
      </div>
      <ChoiceChip
        label="Remote"
        on={f.remoteOnly}
        onClick={() => set({ remoteOnly: !f.remoteOnly })}
      />
      <ChoiceChip
        label="Closing soon"
        on={f.closingSoon}
        onClick={() => set({ closingSoon: !f.closingSoon })}
      />
      {f.newOnly && (
        <ChoiceChip label="New since last visit" on onClick={() => set({ newOnly: false })} />
      )}
      {f.matches && (
        <ChoiceChip
          label={`${f.matches.length} new match${f.matches.length === 1 ? '' : 'es'}`}
          on
          onClick={() => set({ matches: null })}
        />
      )}
      {anyFilter(f) && (
        <button
          type="button"
          onClick={() => onChange(NO_FILTERS)}
          className="focus-ring ml-1 rounded-xs text-footnote text-fg-3 hover:text-fg-2"
        >
          Clear all
        </button>
      )}
      <div className="ml-auto text-footnote text-fg-3 tabular-nums" aria-live="polite">
        {resultCount === 1 ? '1 result' : `${resultCount} results`}
      </div>
    </div>
  );
});
