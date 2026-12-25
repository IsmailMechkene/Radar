import {
  BellRing,
  CircleDashed,
  Cpu,
  FileText,
  Globe,
  GraduationCap,
  KeyRound,
  Moon,
  Power,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  SunMoon,
  Terminal,
} from 'lucide-react';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { hasSourceKey, type Settings } from '../../../core/settings/schema';
import type { CopilotCheck } from '../../../shared/ipc';
import { Badge } from '../../components/Badge';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { GroupedRow, GroupedSection } from '../../components/GroupedList';
import { TextArea, TextInput } from '../../components/Input';
import { SegmentedControl } from '../../components/SegmentedControl';
import { Select } from '../../components/Select';
import { Switch } from '../../components/Switch';
import { useToast } from '../../components/Toast';
import { checkLine, cvLine } from '../lib/copilot';
import {
  cleanIpcError,
  isHhmm,
  scanIntervalLabel,
  scanIntervalOptions,
  timezoneLabel,
  timezoneList,
} from '../lib/settings-helpers';
import { useSettings } from '../state/settings';
import { answersFrom } from '../lib/search';
import { DataSection } from './DataSection';
import { PageTitle } from './PageTitle';
import { SearchFields } from './SearchFields';

const MATCH_ALERT_OPTIONS: { value: Settings['matchAlerts']; label: string }[] = [
  { value: 'apply', label: 'Strong matches' },
  { value: 'apply_maybe', label: 'Strong and possible' },
  { value: 'daily', label: 'Daily summary at 09:00' },
  { value: 'off', label: 'Off' },
];

/** Text field that saves on Enter or blur, not on every keystroke. */
function CommitInput({
  value,
  onCommit,
  validate,
  label,
  className,
  placeholder,
  clearOnCommit,
  secret,
}: {
  value: string;
  onCommit: (v: string) => Promise<boolean> | void;
  validate?: (v: string) => boolean;
  label: string;
  className?: string;
  placeholder?: string;
  clearOnCommit?: boolean;
  /** Shown as dots (an API key). */
  secret?: boolean;
}) {
  // null = not editing: show the stored value, so outside changes (Undo) appear immediately.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const invalid = validate ? shown !== '' && !validate(shown) : false;

  async function commit() {
    if (draft === null || draft === value || (clearOnCommit && !draft.trim()) || invalid) {
      if (!invalid) setDraft(null);
      return;
    }
    const ok = await onCommit(draft);
    if (ok !== false) setDraft(null);
  }

  return (
    <TextInput
      size="sm"
      aria-label={label}
      type={secret ? 'password' : undefined}
      autoComplete={secret ? 'off' : undefined}
      value={shown}
      placeholder={placeholder}
      invalid={invalid}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') void commit();
        if (e.key === 'Escape') setDraft(null);
      }}
      className={className}
    />
  );
}

const COPILOT_MODELS = [
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'opus', label: 'Opus' },
] as const;

/** Settings > Radar Copilot: the switch, where Claude Code is, the model, and the master CV. */
function CopilotSection({
  settings,
  set,
}: {
  settings: Settings;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => Promise<boolean>;
}) {
  const toast = useToast();
  const [check, setCheck] = useState<CopilotCheck | null>(null);
  const [checking, setChecking] = useState(false);
  // null = not editing: show the stored CV.
  const [cvDraft, setCvDraft] = useState<string | null>(null);
  const copilot = settings.copilot;

  async function runCheck() {
    setChecking(true);
    try {
      const result = await window.radar.copilot.check();
      setCheck(result);
      toast(
        result.ok
          ? { message: 'Claude Code is ready' }
          : { tone: 'error', message: `Claude Code: ${checkLine(result)}` },
      );
    } catch (err) {
      console.error('[copilot] check failed', err);
      toast({ tone: 'error', message: `Check failed: ${cleanIpcError(err)}` });
    } finally {
      setChecking(false);
    }
  }

  async function commitCv() {
    if (cvDraft === null || cvDraft === settings.masterCv) {
      setCvDraft(null);
      return;
    }
    if (await set('masterCv', cvDraft)) setCvDraft(null);
  }

  return (
    <GroupedSection title="Radar Copilot">
      <GroupedRow
        icon={Sparkles}
        tile="indigo"
        title="Radar Copilot"
        description="Reviews, tailored CVs and cover letters by your own Claude Code. Off: Radar uses no AI."
      >
        <Switch
          label="Radar Copilot"
          checked={copilot.enabled}
          onChange={(enabled) =>
            void set('copilot', { ...copilot, enabled }).then((ok) => {
              if (ok && enabled && !check?.ok) void runCheck();
            })
          }
        />
      </GroupedRow>
      <GroupedRow
        icon={Terminal}
        tile="gray"
        title="Claude Code"
        description={
          checking
            ? 'Checking… (one tiny request)'
            : check
              ? checkLine(check)
              : 'Found on PATH unless you set a path'
        }
      >
        {check && !checking && (
          <Badge tone={check.ok ? 'green' : 'red'}>{check.ok ? 'Ready' : 'Problem'}</Badge>
        )}
        <CommitInput
          label="Path to claude"
          value={copilot.claudePath ?? ''}
          placeholder="Automatic"
          className="w-40"
          onCommit={(v) => set('copilot', { ...copilot, claudePath: v.trim() || null })}
        />
        <Button size="sm" disabled={checking} onClick={() => void runCheck()}>
          Check
        </Button>
      </GroupedRow>
      <GroupedRow
        icon={Cpu}
        tile="blue"
        title="Model"
        description="Sonnet is faster and uses less of your plan; Opus writes better"
      >
        <SegmentedControl
          label="Model"
          value={copilot.model}
          segments={COPILOT_MODELS}
          onChange={(model) => void set('copilot', { ...copilot, model })}
        />
      </GroupedRow>
      <GroupedRow
        icon={FileText}
        tile="teal"
        title="Master CV"
        description={cvLine(cvDraft ?? settings.masterCv)}
        below={
          <TextArea
            aria-label="Master CV"
            value={cvDraft ?? settings.masterCv}
            placeholder="Paste your CV here (plain text or Markdown)"
            className="min-h-40 w-full"
            onChange={(e) => setCvDraft(e.target.value)}
            onBlur={() => void commitCv()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setCvDraft(null);
            }}
          />
        }
      />
    </GroupedSection>
  );
}

/**
 * Settings > Job search APIs: the user's own free keys. A source that needs one is not scanned
 * until it is filled in. Kept on this computer only.
 */
function SourceKeysSection({
  settings,
  set,
}: {
  settings: Settings;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => Promise<boolean>;
}) {
  const keys = settings.sourceKeys;
  const state = (service: keyof Settings['sourceKeys']) =>
    hasSourceKey(keys, service) ? (
      <Badge tone="green">Set</Badge>
    ) : (
      <Badge tone="gray">Not set</Badge>
    );
  return (
    <GroupedSection title="Job search APIs">
      <GroupedRow
        icon={Search}
        tile="blue"
        title="Adzuna"
        description="Keyword searches in France and Europe. Free key at developer.adzuna.com"
      >
        {state('adzuna')}
        <CommitInput
          label="Adzuna application ID"
          value={keys.adzuna.appId}
          placeholder="App ID"
          className="w-28"
          onCommit={(v) =>
            set('sourceKeys', { ...keys, adzuna: { ...keys.adzuna, appId: v.trim() } })
          }
        />
        <CommitInput
          secret
          label="Adzuna application key"
          value={keys.adzuna.appKey}
          placeholder="App key"
          className="w-36"
          onCommit={(v) =>
            set('sourceKeys', { ...keys, adzuna: { ...keys.adzuna, appKey: v.trim() } })
          }
        />
      </GroupedRow>
      <GroupedRow
        icon={KeyRound}
        tile="indigo"
        title="France Travail"
        description="Stage offers in France. Free application at francetravail.io"
      >
        {state('franceTravail')}
        <CommitInput
          label="France Travail client ID"
          value={keys.franceTravail.clientId}
          placeholder="Client ID"
          className="w-28"
          onCommit={(v) =>
            set('sourceKeys', {
              ...keys,
              franceTravail: { ...keys.franceTravail, clientId: v.trim() },
            })
          }
        />
        <CommitInput
          secret
          label="France Travail client secret"
          value={keys.franceTravail.clientSecret}
          placeholder="Client secret"
          className="w-36"
          onCommit={(v) =>
            set('sourceKeys', {
              ...keys,
              franceTravail: { ...keys.franceTravail, clientSecret: v.trim() },
            })
          }
        />
      </GroupedRow>
    </GroupedSection>
  );
}

const THEMES = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;

export function SettingsPage({
  isPackaged,
  onOpenRules,
}: {
  isPackaged: boolean;
  onOpenRules: () => void;
}) {
  const { settings, loadError, update } = useSettings();
  const toast = useToast();
  const now = useMemo(() => new Date(), []);

  const timezoneOptions = useMemo(
    () =>
      settings
        ? timezoneList(settings.timezone).map((tz) => ({
            value: tz,
            label: timezoneLabel(tz, now),
          }))
        : [],
    [settings?.timezone, now], // eslint-disable-line react-hooks/exhaustive-deps
  );

  if (loadError) {
    return (
      <div className="mx-auto max-w-(--content-max-settings)">
        <PageTitle title="Settings" />
        <div className="mt-5.5">
          <Banner title="Settings could not be loaded." description={loadError} />
        </div>
      </div>
    );
  }
  if (!settings) return null;

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => update(key, value);
  const intervals = scanIntervalOptions(settings.scanIntervalHours).map((h) => ({
    value: String(h),
    label: scanIntervalLabel(h),
  }));

  const setQuietTime = (which: 'start' | 'end') => (v: string) => {
    if (!isHhmm(v)) {
      toast({ tone: 'error', message: 'Use 24-hour time, for example 22:00' });
      return Promise.resolve(false);
    }
    return set('quietHours', { ...settings.quietHours, [which]: v });
  };

  return (
    <div className="mx-auto max-w-(--content-max-settings)">
      <div className="mb-5.5">
        <PageTitle title="Settings" />
      </div>

      <GroupedSection title="Search">
        <SearchFields
          value={answersFrom(settings)}
          onChange={(key, value) => void update(key, value as Settings[typeof key])}
        />
      </GroupedSection>

      <GroupedSection title="Profile">
        <GroupedRow
          icon={GraduationCap}
          tile="gray"
          title="Grade"
          description="Stored exactly as written, never converted to another scale"
        >
          <Badge tone="expected" strong icon={CircleDashed}>
            Unverified
          </Badge>
          <CommitInput
            label="Grade"
            value={settings.grade.raw}
            className="w-20 text-center"
            validate={(v) => v.trim().length > 0}
            onCommit={(v) => set('grade', { raw: v.trim(), unverified: true })}
          />
        </GroupedRow>
      </GroupedSection>

      <SourceKeysSection settings={settings} set={set} />

      <CopilotSection settings={settings} set={set} />

      <GroupedSection title="Notifications">
        <GroupedRow
          icon={BellRing}
          tile="red"
          title="New-match alerts"
          description="After a scan, one notification for new postings you should look at"
        >
          <Select
            label="New-match alerts"
            value={settings.matchAlerts}
            options={MATCH_ALERT_OPTIONS}
            onChange={(v) => void set('matchAlerts', v)}
          />
        </GroupedRow>
        <GroupedRow
          icon={Moon}
          tile="indigo"
          title="Quiet hours"
          description="Hold notifications during these hours"
        >
          <div className="flex items-center gap-1.5 text-subhead text-fg-2">
            <CommitInput
              label="Quiet hours start"
              value={settings.quietHours.start}
              validate={isHhmm}
              className="w-14 text-center"
              onCommit={setQuietTime('start')}
            />
            to
            <CommitInput
              label="Quiet hours end"
              value={settings.quietHours.end}
              validate={isHhmm}
              className="w-14 text-center"
              onCommit={setQuietTime('end')}
            />
          </div>
          <Switch
            label="Quiet hours"
            checked={settings.quietHours.enabled}
            onChange={(enabled) => void set('quietHours', { ...settings.quietHours, enabled })}
          />
        </GroupedRow>
      </GroupedSection>

      <GroupedSection title="General">
        <GroupedRow
          icon={Power}
          tile="gray"
          title="Launch at login"
          description={
            isPackaged
              ? 'Open Radar when you sign in to the computer. It scans once you enter your password.'
              : 'Open Radar when you sign in to the computer. Only the installed app does this.'
          }
        >
          <Switch
            label="Launch at login"
            checked={settings.autostart}
            onChange={(v) => void set('autostart', v)}
          />
        </GroupedRow>
        <GroupedRow icon={Globe} tile="blue" title="Timezone" description="Used for reminders">
          <Select
            label="Timezone"
            filterable
            value={settings.timezone}
            options={timezoneOptions}
            onChange={(v) => void set('timezone', v)}
          />
        </GroupedRow>
        <GroupedRow
          icon={RefreshCw}
          tile="teal"
          title="Scan interval"
          description="How often sources are checked"
        >
          <Select
            label="Scan interval"
            value={String(settings.scanIntervalHours)}
            options={intervals}
            onChange={(v) => void set('scanIntervalHours', Number(v))}
          />
        </GroupedRow>
        <GroupedRow icon={SunMoon} tile="indigo" title="Appearance">
          <SegmentedControl
            label="Appearance"
            value={settings.theme}
            segments={THEMES}
            onChange={(v) => void set('theme', v)}
          />
        </GroupedRow>
      </GroupedSection>

      <DataSection timeZone={settings.timezone} />

      <GroupedSection title="Advanced">
        <GroupedRow
          icon={SlidersHorizontal}
          tile="gray"
          title="Scoring rules"
          description="The word lists behind every score. Most people never need them."
        >
          <Button size="sm" onClick={onOpenRules}>
            Open
          </Button>
        </GroupedRow>
      </GroupedSection>
    </div>
  );
}
