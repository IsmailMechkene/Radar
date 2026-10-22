import { ChevronDown, ChevronRight, FileText, Search } from 'lucide-react';
import type { CopilotItem, CopilotStatus } from '../../../../shared/ipc';
import { Badge } from '../../../components/Badge';
import { OrgAvatar } from '../../../components/Brand';
import { Icon } from '../../../components/Icon';
import { cn } from '../../../components/lib/cn';
import { GROUPS, gradeTone, itemState, shortLocation, type GroupId } from '../../lib/copilot';
import { monogram, monogramHue } from '../../lib/opportunities';

const STATE_LABEL = {
  reviewing: 'Reviewing…',
  queued: 'Queued',
  failed: 'Failed',
  waiting: 'Waiting',
} as const;

function Row({
  item,
  status,
  active,
  onSelect,
}: {
  item: CopilotItem;
  status: CopilotStatus | null;
  active: boolean;
  onSelect: () => void;
}) {
  const st = itemState(item, status);
  const place = shortLocation(item.location);
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      title={item.title}
      onClick={onSelect}
      className={cn(
        'focus-ring flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left',
        active ? 'bg-accent-soft' : 'hover:bg-fill',
      )}
    >
      <OrgAvatar initials={monogram(item.org)} hue={monogramHue(item.org)} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-body font-semibold">{item.title}</div>
        <div className="flex items-center gap-1 text-footnote text-fg-2">
          {item.cvAt && (
            <Icon icon={FileText} size={11} className="shrink-0 text-fg-3" aria-label="Has a CV" />
          )}
          <span className="truncate">{place ? `${item.org} · ${place}` : item.org}</span>
        </div>
      </div>
      {st === 'reviewed' && item.stored ? (
        <Badge tone={gradeTone(item.stored.grade)} strong size="sm">
          {item.stored.grade} {item.stored.review.score.toFixed(1)}
        </Badge>
      ) : (
        <span
          className={cn(
            'shrink-0 text-caption-2 whitespace-nowrap',
            st === 'failed' ? 'text-red' : st === 'reviewing' ? 'text-accent' : 'text-fg-3',
          )}
        >
          {STATE_LABEL[st as keyof typeof STATE_LABEL]}
        </span>
      )}
    </button>
  );
}

/** Left column: a filter field and the postings grouped by verdict, each group foldable. */
export function CopilotList({
  groups,
  status,
  selectedId,
  onSelect,
  text,
  onText,
  open,
  onToggle,
}: {
  groups: Record<GroupId, CopilotItem[]>;
  status: CopilotStatus | null;
  selectedId: number | null;
  onSelect: (id: number) => void;
  text: string;
  onText: (v: string) => void;
  open: Record<GroupId, boolean>;
  onToggle: (g: GroupId) => void;
}) {
  const total = GROUPS.reduce((n, g) => n + groups[g.id].length, 0);
  return (
    <div className="flex min-h-0 flex-col bg-surface-2 hairline-r border-line">
      <div className="p-3">
        <label className="flex h-7 items-center gap-1.75 rounded-sm bg-fill px-2.25 text-subhead text-fg-3 focus-within:shadow-focus">
          <Icon icon={Search} size={13} />
          <input
            value={text}
            onChange={(e) => onText(e.target.value)}
            placeholder="Filter postings"
            aria-label="Filter postings"
            className="min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-3"
          />
        </label>
      </div>
      <div
        role="listbox"
        aria-label="Postings"
        className="flex min-h-0 flex-1 flex-col overflow-auto px-2 pb-2"
      >
        {GROUPS.map((g) => {
          const list = groups[g.id];
          if (list.length === 0) return null;
          return (
            <div key={g.id} className="flex flex-col gap-0.5 pb-1.5">
              <button
                type="button"
                aria-expanded={open[g.id]}
                onClick={() => onToggle(g.id)}
                className="focus-ring sticky top-0 z-1 flex items-center gap-1.5 rounded-2xs bg-surface-2 px-1.5 py-1.5 text-left text-caption-2 font-semibold tracking-wide text-fg-2 uppercase"
              >
                <Icon icon={open[g.id] ? ChevronDown : ChevronRight} size={12} />
                {g.label}
                <span className="ml-auto font-normal text-fg-3 tabular-nums">{list.length}</span>
              </button>
              {open[g.id] &&
                list.map((i) => (
                  <Row
                    key={i.id}
                    item={i}
                    status={status}
                    active={i.id === selectedId}
                    onSelect={() => onSelect(i.id)}
                  />
                ))}
            </div>
          );
        })}
        {total === 0 && <div className="px-2.5 py-4 text-subhead text-fg-3">No match.</div>}
      </div>
    </div>
  );
}
