import {
  ExternalLink,
  Kanban,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Square,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import type { CopilotItem } from '../../../../shared/ipc';
import { Banner } from '../../../components/Banner';
import { OrgAvatar } from '../../../components/Brand';
import { Button } from '../../../components/Button';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { Icon } from '../../../components/Icon';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { Skeleton } from '../../../components/Skeleton';
import { useToast } from '../../../components/Toast';
import {
  GROUPS,
  REVIEW_BATCH,
  groupOf,
  jobState,
  matchesText,
  reviewTime,
  statusLine,
  type GroupId,
} from '../../lib/copilot';
import { notifyDataChanged } from '../../lib/data-events';
import { monogram, monogramHue, REMOTE_LABELS } from '../../lib/opportunities';
import { routeHref } from '../../lib/router';
import { cleanIpcError } from '../../lib/settings-helpers';
import { useSettings } from '../../state/settings';
import { PageTitle } from '../PageTitle';
import { CopilotList } from './CopilotList';
import { CvView } from './CvView';
import { ReviewView } from './ReviewView';
import { useCopilot } from './useCopilot';

const TABS = [
  { value: 'review', label: 'Review' },
  { value: 'cv', label: 'Tailored CV' },
] as const;

const EMPTY_GROUPS = (): Record<GroupId, CopilotItem[]> => ({
  apply: [],
  borderline: [],
  skip: [],
  waiting: [],
});

export function CopilotPage() {
  const { settings } = useSettings();
  const tz = settings?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const toast = useToast();
  const { items, status, setStatus, error, reload } = useCopilot();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [tab, setTab] = useState<'review' | 'cv'>('review');
  // Groups the user folded or unfolded; the rest follow the defaults below.
  const [toggled, setToggled] = useState<Partial<Record<GroupId, boolean>>>({});
  const [confirmAll, setConfirmAll] = useState(false);

  const enabled = settings?.copilot.enabled ?? false;
  const hasCv = (settings?.masterCv.trim() ?? '') !== '';
  const ready = enabled && hasCv;

  const groups = EMPTY_GROUPS();
  for (const i of items ?? []) if (matchesText(i, text)) groups[groupOf(i)].push(i);
  const reviewedCount = (items ?? []).filter((i) => i.stored).length;
  const waitingCount = (items ?? []).length - reviewedCount;
  // Waiting stays folded once there are reviews to read (it can hold hundreds of postings).
  const open: Record<GroupId, boolean> = {
    apply: toggled.apply ?? true,
    borderline: toggled.borderline ?? true,
    skip: toggled.skip ?? true,
    waiting: toggled.waiting ?? (reviewedCount === 0 || text.trim() !== ''),
  };
  const firstShown = GROUPS.find((g) => open[g.id] && groups[g.id].length > 0);
  const item =
    (items ?? []).find((i) => i.id === selectedId) ??
    (firstShown ? groups[firstShown.id][0] : undefined) ??
    null;
  const reviewJob = item ? jobState('review', item.id, status) : null;
  const worthApplying = item?.stored?.grade === 'A' || item?.stored?.grade === 'B';
  const batch = Math.min(REVIEW_BATCH, waitingCount);

  async function act(what: string, call: () => Promise<unknown>) {
    try {
      await call();
    } catch (err) {
      console.error(`[copilot] ${what} failed`, err);
      toast({ tone: 'error', message: `${what} failed: ${cleanIpcError(err)}` });
    }
  }

  const reviewWaiting = (limit?: number) =>
    act('Review', async () => {
      const s = await window.radar.copilot.reviewWaiting(limit);
      setStatus(s);
      const n =
        s.queued.filter((j) => j.kind === 'review').length + (s.current?.kind === 'review' ? 1 : 0);
      toast({ message: `Reviewing ${n} postings, ${reviewTime(n)}` });
    });
  const reviewOne = (i: CopilotItem) =>
    act('Review', async () => setStatus(await window.radar.copilot.review([i.id])));
  const stop = () =>
    act('Stop', async () => {
      setStatus(await window.radar.copilot.stop());
      toast({ message: 'Stopped. Finished reviews and CVs are kept.' });
    });
  const addToPipeline = (i: CopilotItem) =>
    act('Add to Pipeline', async () => {
      const r = await window.radar.pipeline.add([i.id]);
      notifyDataChanged();
      toast({
        message:
          r.added.length > 0
            ? `${i.org} added to the Pipeline`
            : `${i.org} is already in the Pipeline`,
      });
    });

  return (
    // Fills the content column: the card takes the height left under the header and banners.
    <div className="flex h-full flex-col">
      <div className="mb-5 flex items-end justify-between gap-4">
        <PageTitle
          title="Radar Copilot"
          subtitle={
            items
              ? `AI reviews by your own Claude Code of what your rules passed. ${statusLine(items, status)}.`
              : 'AI reviews by your own Claude Code of what your rules passed.'
          }
        />
        <div className="flex shrink-0 items-center gap-2">
          {status?.running ? (
            <Button icon={Square} onClick={() => void stop()}>
              Stop
            </Button>
          ) : (
            <>
              {waitingCount > REVIEW_BATCH && (
                <Button disabled={!ready} onClick={() => setConfirmAll(true)}>
                  Review all {waitingCount}…
                </Button>
              )}
              <Button
                variant="primary"
                icon={Sparkles}
                disabled={!ready || batch === 0}
                onClick={() => void reviewWaiting(REVIEW_BATCH)}
              >
                {batch > 0 ? `Review next ${batch}` : 'Nothing waiting'}
              </Button>
            </>
          )}
        </div>
      </div>

      {settings && !ready && (
        <div className="mb-4">
          <Banner
            tone="warning"
            title={enabled ? 'Add your master CV first.' : 'Radar Copilot is off.'}
            description={
              enabled
                ? 'Every review compares a posting with your CV.'
                : 'Turn it on in Settings. It uses your own Claude Code; Radar works fully without it.'
            }
            action={
              <Button size="sm" onClick={() => (window.location.hash = routeHref('settings'))}>
                Open Settings
              </Button>
            }
          />
        </div>
      )}
      {status?.lastError && (
        <div className="mb-4">
          <Banner title="The last Copilot job failed." description={status.lastError} />
        </div>
      )}

      {error ? (
        <Banner
          title="Radar Copilot could not be loaded."
          description={error}
          action={
            <Button size="sm" icon={RotateCw} onClick={() => void reload()}>
              Retry
            </Button>
          }
        />
      ) : items === null ? (
        <Skeleton className="min-h-130 w-full flex-1 rounded-3xl" />
      ) : items.length === 0 ? (
        <div className="grid place-items-center rounded-3xl bg-surface px-6 py-14 text-center hairline border-line shadow-card">
          <Icon icon={Sparkles} size={18} className="text-fg-3" />
          <div className="mt-2 text-headline font-semibold">Nothing to review yet</div>
          <p className="mt-1 max-w-110 text-subhead text-fg-2">
            Postings scored Strong or Possible show up here. Run a scan, or widen your search in
            Settings.
          </p>
        </div>
      ) : (
        <div className="grid min-h-130 flex-1 grid-cols-[340px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-3xl bg-surface hairline border-line shadow-card">
          <CopilotList
            groups={groups}
            status={status}
            selectedId={item?.id ?? null}
            onSelect={setSelectedId}
            text={text}
            onText={setText}
            open={open}
            onToggle={(g) => setToggled((t) => ({ ...t, [g]: !open[g] }))}
          />

          {item ? (
            <div className="flex min-h-0 min-w-0 flex-col">
              <div className="flex items-center gap-2.5 px-5 py-3.5 hairline-b border-line">
                <OrgAvatar initials={monogram(item.org)} hue={monogramHue(item.org)} size="xs" />
                <div className="min-w-0">
                  <h2 className="m-0 truncate text-callout font-semibold tracking-title-3">
                    {item.title}
                  </h2>
                  <div className="truncate text-footnote text-fg-2">
                    {[item.org, item.location, REMOTE_LABELS[item.remoteType]]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    icon={ExternalLink}
                    onClick={() => void act('Open', () => window.radar.app.openExternal(item.url))}
                  >
                    Open
                  </Button>
                  <Button
                    size="sm"
                    variant={worthApplying ? 'primary' : 'secondary'}
                    icon={Kanban}
                    onClick={() => void addToPipeline(item)}
                  >
                    Add to Pipeline
                  </Button>
                  <Button
                    size="sm"
                    variant={item.stored ? 'plain' : 'primary'}
                    icon={Sparkles}
                    disabled={
                      !ready || reviewJob?.state === 'running' || reviewJob?.state === 'queued'
                    }
                    onClick={() => void reviewOne(item)}
                  >
                    {item.stored ? 'Review again' : 'Review'}
                  </Button>
                </div>
              </div>

              <div className="px-5 pt-3">
                <SegmentedControl label="View" value={tab} segments={TABS} onChange={setTab} />
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto">
                {tab === 'cv' ? (
                  <CvView
                    key={item.id}
                    item={item}
                    status={status}
                    ready={ready}
                    timeZone={tz}
                    act={act}
                    onStatus={setStatus}
                  />
                ) : (
                  <>
                    {reviewJob?.state === 'failed' && (
                      <div className="mx-5 mt-4">
                        <Banner title="This review failed." description={reviewJob.problem} />
                      </div>
                    )}
                    {item.problem && (
                      <div className="mx-5 mt-4">
                        <Banner tone="warning" title={item.problem} />
                      </div>
                    )}
                    {item.stored ? (
                      <ReviewView
                        key={item.id}
                        stored={item.stored}
                        ruleScore={item.ruleScore}
                        timeZone={tz}
                      />
                    ) : (
                      <div className="grid place-items-center px-6 py-16 text-center">
                        <Icon
                          icon={reviewJob?.state === 'running' ? Sparkles : TriangleAlert}
                          size={18}
                          className="text-fg-3"
                        />
                        <div className="mt-2 text-headline font-semibold">
                          {reviewJob?.state === 'running'
                            ? 'Claude Code is reviewing this posting…'
                            : reviewJob?.state === 'queued'
                              ? 'Queued for review'
                              : 'Not reviewed yet'}
                        </div>
                        <p className="mt-1 max-w-110 text-subhead text-fg-2">
                          Your rules scored it{' '}
                          {item.ruleScore === null ? '–' : Math.round(item.ruleScore)} / 100. A
                          review takes about 15 seconds and uses a little of your Claude plan.
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center gap-2.5 px-5 py-3.5 hairline-t border-line">
                <Icon icon={ShieldCheck} size={16} className="shrink-0 text-green" />
                <span className="min-w-0 text-subhead text-fg-2">
                  <b className="font-semibold text-fg">The rule score stays as it is.</b> Reviews
                  are a second opinion from your Claude Code; Radar never applies for you.
                </span>
              </div>
            </div>
          ) : (
            <div className="grid place-items-center text-subhead text-fg-3">Pick a posting.</div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmAll}
        title={`Review all ${waitingCount} postings?`}
        message={`That takes ${reviewTime(waitingCount)} and uses a lot of your Claude plan. You can stop at any time; finished reviews are kept.`}
        confirmLabel="Review all"
        onConfirm={() => {
          setConfirmAll(false);
          void reviewWaiting();
        }}
        onCancel={() => setConfirmAll(false)}
      />
    </div>
  );
}
