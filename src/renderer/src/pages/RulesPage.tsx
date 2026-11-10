import {
  ChevronDown,
  ChevronUp,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { PreviewItem, Rules, RulesState } from '../../../shared/ipc';
import { VerdictBadge, type Verdict } from '../../components/Badge';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { TextInput } from '../../components/Input';
import { Chip } from '../../components/Pill';
import { ScoreRing } from '../../components/ScoreRing';
import { Skeleton } from '../../components/Skeleton';
import { SegmentedControl } from '../../components/SegmentedControl';
import { useToast } from '../../components/Toast';
import { cn } from '../../components/lib/cn';
import { notifyDataChanged } from '../lib/data-events';
import { VERDICT_LABELS } from '../lib/opportunities';
import {
  ACCESS_HELP,
  ACCESS_SEGMENTS,
  addCountry,
  canRemove,
  countryList,
  FIT_PARTS,
  LEVEL_SEGMENTS,
  listById,
  removeCountry,
  rescoreSummary,
  roleGroupList,
  sameRules,
  scorePreview,
  setCountryAccess,
  setCountryNote,
  setGroupLevel,
  setStrictness,
  setWhen,
  signed,
  STRICTNESS_SEGMENTS,
  verdictReason,
  whenProblem,
  type ListDef,
} from '../lib/rules';
import { FIT_MAX, PERK_POINTS } from '../../../core/rules/engine';
import { STRICTNESS } from '../../../core/rules/thresholds';
import { profileFromSettings } from '../../../core/rules/profile';
import { cleanIpcError } from '../lib/settings-helpers';
import { useSettings } from '../state/settings';
import { PageTitle } from './PageTitle';

function Card({
  id,
  title,
  description,
  children,
  className,
}: {
  id?: string;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      className={cn(
        'scroll-mt-4 rounded-2xl bg-surface px-4.5 py-4 hairline border-line shadow-card',
        className,
      )}
    >
      <h2 className="m-0 text-headline font-semibold">{title}</h2>
      {description && <div className="mb-2.5 text-footnote text-fg-3">{description}</div>}
      {children}
    </section>
  );
}

/** Keyword chips with an inline add field (Enter adds; duplicates are refused). */
function Keywords({
  list,
  rules,
  onChange,
}: {
  list: ListDef;
  rules: Rules;
  onChange: (r: Rules) => void;
}) {
  const toast = useToast();
  const [adding, setAdding] = useState('');
  const items = list.get(rules);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {items.map((item) => (
        <Chip
          key={item}
          label={item}
          tone={list.tone}
          removeDisabled={!canRemove(items, list.min)}
          onRemove={() =>
            onChange(
              list.set(
                rules,
                items.filter((i) => i !== item),
              ),
            )
          }
        />
      ))}
      <TextInput
        size="sm"
        className="w-36"
        value={adding}
        aria-label={`Add ${list.noun}`}
        placeholder={`Add ${list.noun}…`}
        onChange={(e) => setAdding(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const v = adding.trim();
          if (!v) return;
          if (items.some((i) => i.toLowerCase() === v.toLowerCase())) {
            toast({ tone: 'error', message: `“${v}” is already in the list` });
            return;
          }
          onChange(list.set(rules, [...items, v]));
          setAdding('');
        }}
      />
    </div>
  );
}

/** "machine learning, ml, ai, ia, … +19": a list in one quiet line. */
function summary(items: readonly string[], shown = 4): string {
  const head = items.slice(0, shown).join(', ');
  return items.length > shown ? `${head}, … +${items.length - shown}` : head;
}

/** The small "23 keywords" toggle at the end of a row that has a list. */
function ListToggle({
  count,
  noun,
  open,
  onToggle,
}: {
  count: number;
  noun: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Button
      size="sm"
      variant="plain"
      iconRight={open ? ChevronUp : ChevronDown}
      aria-expanded={open}
      onClick={onToggle}
    >
      {count} {count === 1 ? noun : noun === 'company' ? 'companies' : `${noun}s`}
    </Button>
  );
}

/** The editor that opens under a row (chips with remove buttons and an add field). */
function ListPanel({ children }: { children: ReactNode }) {
  return <div className="mb-2 rounded-xl bg-fill px-3 py-2.5">{children}</div>;
}

function ChangedDot() {
  return (
    <span
      aria-label="changed"
      className="ml-1.5 inline-block size-1.5 rounded-full bg-accent align-middle"
    />
  );
}

/**
 * One rule: label and description, an optional control (importance, Strong/Partial), and the list
 * it uses, folded behind its size. A small accent dot marks a row that differs from the saved rules.
 */
function Row({
  title,
  description,
  changed,
  control,
  list,
  draft,
  onChange,
  open,
  onToggle,
  extra,
}: {
  title: string;
  description: string;
  changed: boolean;
  control?: ReactNode;
  /** Shown in the open panel above the keywords (a country's note and Remove). */
  extra?: ReactNode;
  list?: ListDef;
  draft: Rules;
  onChange: (r: Rules) => void;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="hairline-t border-line first:border-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_8.5rem] items-center gap-3.5 py-2">
        <div className="min-w-0">
          <div className="truncate text-body font-medium">
            {title}
            {changed && <ChangedDot />}
          </div>
          <div className="truncate text-footnote text-fg-3" title={description}>
            {description}
          </div>
        </div>
        <div>{control}</div>
        <div className="flex justify-end">
          {list && (
            <ListToggle
              count={list.get(draft).length}
              noun={list.noun}
              open={open}
              onToggle={onToggle}
            />
          )}
        </div>
      </div>
      {list && open && (
        <ListPanel>
          {extra}
          <Keywords list={list} rules={draft} onChange={onChange} />
        </ListPanel>
      )}
    </div>
  );
}

/** A rule set elsewhere (Settings) or built in: shown so every reason in a result is listed here. */
function FixedRow({
  title,
  description,
  control,
}: {
  title: string;
  description: string;
  control?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_8.5rem] items-center gap-3.5 hairline-t border-line py-2 first:border-0">
      <div className="min-w-0">
        <div className="text-body font-medium">{title}</div>
        <div className="text-footnote text-fg-3">{description}</div>
      </div>
      <div>{control}</div>
      <div />
    </div>
  );
}

/** "+10" / "up to 45" beside a fit row, in green like the points on a posting. */
function Points({ children }: { children: ReactNode }) {
  return (
    <span className="text-body font-semibold whitespace-nowrap text-green tabular-nums">
      {children}
    </span>
  );
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  JSON.stringify(a) === JSON.stringify(b);

const OUT_LISTS = [
  'titleWords',
  'allowedInStudentTitles',
  'otherRoles',
  'workAuthOut',
  'spokenLanguages',
];
const CHECK_LISTS = ['workAuthCheck', 'experience', 'agreement'];

const SECTIONS = [
  { id: 'rules-strictness', label: 'Strictness' },
  { id: 'rules-when', label: 'When' },
  { id: 'rules-out', label: 'Out' },
  { id: 'rules-access', label: 'Where you can work' },
  { id: 'rules-fit', label: 'Fit' },
  { id: 'rules-checks', label: 'Checks' },
] as const;

const fitPart = (id: keyof typeof FIT_MAX) => FIT_PARTS.find((p) => p.id === id)!;

export function RulesPage() {
  const { settings } = useSettings();
  const toast = useToast();
  const [state, setState] = useState<RulesState | null>(null);
  const [draft, setDraft] = useState<Rules | null>(null);
  const [preview, setPreview] = useState<PreviewItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // The one list open for editing (a list id or "role-<i>"); the rest stay folded.
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));
  const [addingCountry, setAddingCountry] = useState('');

  const load = useCallback(
    () =>
      Promise.all([window.radar.rules.get(), window.radar.rules.preview()]).then(
        ([s, p]) => {
          setState(s);
          setDraft(s.rules);
          setPreview(p);
          setError(null);
        },
        (err: unknown) => {
          console.error('[rules] load failed', err);
          setError(cleanIpcError(err));
        },
      ),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = state && draft ? !sameRules(state.rules, draft) : false;
  const profile = useMemo(() => (settings ? profileFromSettings(settings) : null), [settings]);
  const rows = useMemo(() => {
    if (!draft || !profile) return [];
    try {
      // A half-edited window (a month field cleared) shows no preview until it is valid again.
      return whenProblem(draft.when) ? [] : scorePreview(preview, draft, profile, new Date());
    } catch (err) {
      console.error('[rules] preview failed', err);
      return [];
    }
  }, [draft, preview, profile]);

  async function run(what: string, call: () => Promise<unknown>) {
    setBusy(true);
    try {
      const r = (await call()) as { scored: number; byVerdict: Record<string, number> } | null;
      await load();
      notifyDataChanged();
      toast({ message: `${what}. ${rescoreSummary(r)}` });
    } catch (err) {
      console.error(`[rules] ${what} failed`, err);
      toast({ tone: 'error', message: `${what} failed: ${cleanIpcError(err)}` });
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <div>
        <PageTitle title="Rules" />
        <div className="mt-5">
          <Banner
            title="The rules could not be loaded."
            description={error}
            action={
              <Button size="sm" icon={RotateCw} onClick={() => void load()}>
                Retry
              </Button>
            }
          />
        </div>
      </div>
    );
  }
  if (!state || !draft) {
    return (
      <div>
        <PageTitle title="Rules" />
        <div className="mt-5 grid grid-cols-[minmax(0,1fr)_380px] gap-5">
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
        </div>
      </div>
    );
  }

  const saved = state.rules;
  const problem = whenProblem(draft.when);
  const thresholds = STRICTNESS[draft.strictness];
  const rowProps = (id: string) => ({
    draft,
    onChange: setDraft,
    open: open === id,
    onToggle: () => toggle(id),
  });
  const listRow = (id: string, control?: ReactNode) => {
    const l = listById(id)!;
    return (
      <Row
        key={id}
        title={l.title}
        description={l.description}
        changed={!sameList(l.get(saved), l.get(draft))}
        control={control}
        list={l}
        {...rowProps(id)}
      />
    );
  };
  return (
    <div>
      <div className="mb-5 flex items-end justify-between gap-4">
        <PageTitle
          title="Rules"
          subtitle="Can you apply, then how well it fits. Every reason on a result traces back to one line here."
        />
        <div className="flex gap-2">
          {state.custom && !dirty && (
            <Button icon={RotateCcw} disabled={busy} onClick={() => setConfirmReset(true)}>
              Reset to defaults
            </Button>
          )}
          {dirty && (
            <Button icon={Undo2} disabled={busy} onClick={() => setDraft(state.rules)}>
              Discard changes
            </Button>
          )}
          <Button
            variant="primary"
            icon={RefreshCw}
            disabled={busy || (dirty && problem !== null)}
            onClick={() =>
              dirty
                ? void run('Rules saved', () => window.radar.rules.save(draft))
                : void run('Re-scored with the current rules', () => window.radar.rules.rescore())
            }
          >
            {dirty ? 'Save and re-score' : 'Re-score everything'}
          </Button>
        </div>
      </div>

      {state.error && (
        <div className="mb-4">
          <Banner title="Saved rules not used." description={state.error} />
        </div>
      )}

      <nav aria-label="Rule sections" className="mb-3.5 flex flex-wrap gap-1.5">
        {SECTIONS.map((sec) => (
          <Button
            key={sec.id}
            size="sm"
            onClick={() =>
              document
                .getElementById(sec.id)
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
          >
            {sec.label}
          </Button>
        ))}
      </nav>

      <div className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-5">
        <div className="flex flex-col gap-4">
          <Card
            id="rules-strictness"
            title="Strictness"
            description="Fit is out of 100. A posting that passes every gate is Apply or Maybe from these cut-offs, else Skip; results are never deleted."
          >
            <div className="mt-1 mb-2.5 flex h-7 overflow-hidden rounded-sm text-caption font-semibold">
              <div
                className="flex items-center bg-gray-soft px-2 text-gray"
                style={{ width: `${thresholds.maybe}%` }}
              >
                Skip
              </div>
              <div
                className="flex items-center bg-amber-soft px-2 text-amber"
                style={{ width: `${thresholds.apply - thresholds.maybe}%` }}
              >
                Maybe ≥ {thresholds.maybe}
              </div>
              <div className="flex flex-1 items-center bg-green-soft px-2 text-green">
                Apply ≥ {thresholds.apply}
              </div>
            </div>
            <Row
              title="How picky"
              description="Strict keeps Apply for the best matches; Relaxed shows more"
              changed={saved.strictness !== draft.strictness}
              control={
                <SegmentedControl
                  label="Strictness"
                  value={draft.strictness}
                  segments={STRICTNESS_SEGMENTS}
                  onChange={(v) => setDraft(setStrictness(draft, v))}
                />
              }
              {...rowProps('strictness')}
            />
          </Card>

          <Card
            id="rules-when"
            title="When"
            description="When you are free and how long you can stay. An internship that states a period or length outside these waits at Maybe for you to check (a regular job is out); one that states none passes."
          >
            <FixedRow
              title="Free from"
              description="The first month you can start"
              control={
                <TextInput
                  size="sm"
                  type="month"
                  aria-label="Free from"
                  value={draft.when.from}
                  onChange={(e) => setDraft(setWhen(draft, { from: e.target.value }))}
                />
              }
            />
            <FixedRow
              title="Free until"
              description="The last month you can work"
              control={
                <TextInput
                  size="sm"
                  type="month"
                  aria-label="Free until"
                  value={draft.when.to}
                  onChange={(e) => setDraft(setWhen(draft, { to: e.target.value }))}
                />
              }
            />
            <FixedRow
              title="Length in months"
              description="Shortest you want (a period must give you this much inside your window) and longest you can stay. A PFE is not checked."
              control={
                <div className="flex items-center gap-1.5 text-subhead text-fg-2">
                  <TextInput
                    size="sm"
                    type="number"
                    min={0.5}
                    max={24}
                    step={0.5}
                    className="w-14"
                    aria-label="Shortest length in months"
                    value={draft.when.minMonths}
                    onChange={(e) =>
                      setDraft(setWhen(draft, { minMonths: Number(e.target.value) }))
                    }
                  />
                  to
                  <TextInput
                    size="sm"
                    type="number"
                    min={0.5}
                    max={24}
                    step={0.5}
                    className="w-14"
                    aria-label="Longest length in months"
                    value={draft.when.maxMonths}
                    onChange={(e) =>
                      setDraft(setWhen(draft, { maxMonths: Number(e.target.value) }))
                    }
                  />
                </div>
              }
            />
            {problem && <div className="pt-1 text-footnote text-red">{problem}</div>}
          </Card>

          <Card
            id="rules-out"
            title="Out"
            description="Any one of these puts a posting out (Skip), with that reason."
          >
            {OUT_LISTS.map((id) => listRow(id))}
            <FixedRow
              title="Not an internship"
              description="When Settings > Search mode is internships only"
            />
            <FixedRow
              title="Wrong workplace"
              description="On-site or hybrid when you want remote only, remote when you want on-site only (Settings)"
            />
            <FixedRow title="Deadline passed" description="The posting's deadline is over" />
            <FixedRow title="Wrong time or too long" description="Outside your window in When" />
            <FixedRow
              title="Remote from somewhere else"
              description="“Remote (US)” when you do not live there (Where you can work)"
            />
          </Card>

          <Card
            id="rules-access"
            title="Where you can work"
            description="On site: the country's row below, unless the posting offers visa help. Remote: open unless it is limited to somewhere you do not live. Starting points for you to correct, not legal advice."
          >
            {listRow('home')}
            {draft.access.countries.map((k, i) => (
              <Row
                key={`${i}-${k.name}`}
                title={k.name}
                description={`${ACCESS_HELP[k.access]} · ${k.note}`}
                changed={JSON.stringify(saved.access.countries[i]) !== JSON.stringify(k)}
                control={
                  <SegmentedControl
                    label={`${k.name} access`}
                    value={k.access}
                    segments={ACCESS_SEGMENTS}
                    onChange={(v) => setDraft(setCountryAccess(draft, i, v))}
                  />
                }
                extra={
                  <div className="mb-2 flex items-center gap-2">
                    <TextInput
                      size="sm"
                      className="min-w-0 flex-1"
                      aria-label={`${k.name} note`}
                      value={k.note}
                      onChange={(e) => setDraft(setCountryNote(draft, i, e.target.value))}
                    />
                    <Button
                      size="sm"
                      variant="plain"
                      icon={Trash2}
                      onClick={() => {
                        setOpen(null);
                        setDraft(removeCountry(draft, i));
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                }
                list={countryList(i)}
                {...rowProps(`country-${i}`)}
              />
            ))}
            <div className="hairline-t border-line pt-2.5">
              <TextInput
                size="sm"
                className="w-44"
                value={addingCountry}
                aria-label="Add country"
                placeholder="Add country…"
                onChange={(e) => setAddingCountry(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  const v = addingCountry.trim();
                  if (!v) return;
                  if (
                    draft.access.countries.some((k) => k.name.toLowerCase() === v.toLowerCase())
                  ) {
                    toast({ tone: 'error', message: `“${v}” is already in the list` });
                    return;
                  }
                  setDraft(addCountry(draft, v));
                  setAddingCountry('');
                }}
              />
            </div>
          </Card>

          <Card
            id="rules-fit"
            title="Fit"
            description="Ranks what passed the gates. Each part has a fixed share of 100, so a score reads the same everywhere."
          >
            <FixedRow
              title="Role"
              description={fitPart('role').description}
              control={<Points>up to {FIT_MAX.role}</Points>}
            />
            <div className="mb-1.5 ml-4 hairline-l border-line pl-3">
              {draft.role.groups.map((g, i) => (
                <Row
                  key={g.label}
                  title={g.label}
                  description={summary(g.terms)}
                  changed={
                    saved.role.groups[i]?.level !== g.level ||
                    !sameList(saved.role.groups[i]?.terms ?? [], g.terms)
                  }
                  control={
                    <SegmentedControl
                      label={`${g.label} level`}
                      value={g.level}
                      segments={LEVEL_SEGMENTS}
                      onChange={(v) => setDraft(setGroupLevel(draft, i, v))}
                    />
                  }
                  list={roleGroupList(i)}
                  {...rowProps(`role-${i}`)}
                />
              ))}
            </div>
            {listRow('skills', <Points>up to {FIT_MAX.skills}</Points>)}
            {listRow('tech')}
            {listRow('watchlist', <Points>+{FIT_MAX.company}</Points>)}
            {listRow('visa', <Points>+{PERK_POINTS.visa}</Points>)}
            {listRow('paid', <Points>+{PERK_POINTS.paid}</Points>)}
            <FixedRow
              title="Preference"
              description={fitPart('preference').description}
              control={<Points>up to {FIT_MAX.preference}</Points>}
            />
          </Card>

          <Card
            id="rules-checks"
            title="Checks"
            description="Not a reason to skip, but Apply waits at Maybe until you have checked."
          >
            {CHECK_LISTS.map((id) => listRow(id))}
            <FixedRow
              title="Hard country"
              description="On site where Where you can work says Hard, and the posting offers no visa help"
            />
            <FixedRow
              title="GPA asked"
              description="“GPA 3.5/4”, “top 10% of class”: compared with your grade in Settings by you"
            />
            <FixedRow title="Posting in another language" description="Not in English or French" />
            <FixedRow
              title="No role named"
              description="A high fit whose title names none of your roles"
            />
          </Card>
        </div>

        <aside
          aria-label="Live preview"
          className="sticky top-0 rounded-2xl bg-surface px-4.5 py-4 hairline border-line shadow-card"
        >
          <div className="flex items-center justify-between">
            <h2 className="m-0 text-headline font-semibold">Live preview</h2>
            <span className="flex items-center gap-1.5 text-caption font-semibold text-green">
              <span className="size-1.5 rounded-full bg-green-fill" />
              Live
            </span>
          </div>
          <div className="mb-2 text-footnote text-fg-3">
            Postings from your list, re-scored as you change the rules
          </div>
          {rows.length === 0 ? (
            <div className="py-6 text-center text-subhead text-fg-3">
              Scan first: the preview uses your own postings.
            </div>
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {rows.map(({ item, result, delta, verdictChanged }) => (
                <li
                  key={item.id}
                  className="flex items-center gap-3 py-2.5 hairline-t border-line first:border-0"
                >
                  <ScoreRing score={result.score} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-body font-semibold" title={item.title}>
                      {item.title}
                    </div>
                    <div className="truncate text-footnote text-fg-2">{item.org}</div>
                    <div
                      className="truncate text-caption text-fg-3"
                      title={verdictReason(result, thresholds.maybe)}
                    >
                      {verdictReason(result, thresholds.maybe)}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <VerdictBadge verdict={result.verdict} size="sm" />
                    {verdictChanged && item.verdict && (
                      <span className="text-caption font-semibold text-accent">
                        was {VERDICT_LABELS[item.verdict as Verdict] ?? item.verdict}
                      </span>
                    )}
                    {!verdictChanged && delta !== null && delta !== 0 && (
                      <span
                        className={cn(
                          'text-caption font-semibold tabular-nums',
                          delta > 0 ? 'text-green' : 'text-red',
                        )}
                      >
                        {signed(Math.round(delta))} vs saved
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="Reset rules to defaults?"
        message="Your edits are removed and everything is re-scored with seeds/rules.json."
        confirmLabel="Reset"
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          setConfirmReset(false);
          void run('Rules reset to defaults', () => window.radar.rules.reset());
        }}
      />
    </div>
  );
}
