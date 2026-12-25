import { Blocks, Briefcase, GraduationCap, type LucideIcon } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { SearchAnswers, Settings } from '../../../core/settings/schema';
import { BrandMark } from '../../components/Brand';
import { Button } from '../../components/Button';
import { GroupedSection } from '../../components/GroupedList';
import { Icon } from '../../components/Icon';
import { OverlayProvider } from '../../components/Overlay';
import { ToastViewport, useToast } from '../../components/Toast';
import { Toolbar } from '../../components/Toolbar';
import { cn } from '../../components/lib/cn';
import { answersFrom, defaultAvailability, MODE_CHOICES } from '../lib/search';
import { cleanIpcError } from '../lib/settings-helpers';
import { SearchFields } from '../pages/SearchFields';
import { useSettings } from '../state/settings';
import { useAppliedTheme } from '../state/theme';

const MODE_ICONS: Record<Settings['searchMode'], LucideIcon> = {
  internships: GraduationCap,
  jobs: Briefcase,
  both: Blocks,
};

/** First launch: what are you looking for? Nothing is scanned until it is answered. */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const { settings, loadError } = useSettings();
  if (settings && settings.onboardedAt === null && !loadError) {
    return <Onboarding settings={settings} />;
  }
  return children;
}

function Onboarding({ settings }: { settings: Settings }) {
  useAppliedTheme(settings.theme);
  const { replace } = useSettings();
  const toast = useToast();
  const now = useMemo(() => new Date(), []);
  const [step, setStep] = useState<'mode' | 'details'>('mode');
  const [saving, setSaving] = useState(false);
  const [answers, setAnswers] = useState<SearchAnswers>(() => ({
    ...answersFrom(settings),
    availability: settings.availability ?? defaultAvailability(now),
  }));

  async function finish() {
    setSaving(true);
    try {
      replace(await window.radar.settings.saveSearch(answers));
    } catch (err) {
      console.error('[onboarding] saving failed', err);
      toast({ tone: 'error', message: `Not saved: ${cleanIpcError(err)}` });
      setSaving(false);
    }
  }

  return (
    <OverlayProvider hosts={{ column: null, window: null }}>
      <div className="relative flex h-full w-full flex-col bg-bg">
        <Toolbar>
          <BrandMark />
          <div className="flex-1 text-callout font-semibold tracking-brand">Radar</div>
        </Toolbar>
        <main className="min-h-0 flex-1 overflow-y-auto px-8 pt-10 pb-12">
          <div className="mx-auto max-w-(--content-max-settings)">
            {step === 'mode' ? (
              <>
                <h1 className="m-0 text-title-1 font-semibold tracking-title-1">
                  What are you looking for?
                </h1>
                <p className="mt-1.5 mb-5.5 text-body text-fg-2">
                  Radar only fetches and scores what you choose here. You can change it any time in
                  Settings.
                </p>
                <div className="grid grid-cols-3 gap-3">
                  {MODE_CHOICES.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => {
                        setAnswers({ ...answers, searchMode: m.value });
                        setStep('details');
                      }}
                      className={cn(
                        'focus-ring flex flex-col items-start gap-2.5 rounded-2xl bg-surface p-4.5 text-left hairline border-line shadow-card',
                        'transition-[transform,box-shadow] duration-(--duration-lift) ease-out hover:-translate-y-0.5 hover:shadow-pop',
                      )}
                    >
                      <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent-text">
                        <Icon icon={MODE_ICONS[m.value]} size={18} />
                      </span>
                      <span className="text-title-3 font-semibold tracking-title-3">{m.label}</span>
                      <span className="text-subhead text-fg-2">{m.description}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <h1 className="m-0 text-title-1 font-semibold tracking-title-1">
                  A few details, then Radar starts
                </h1>
                <p className="mt-1.5 mb-5.5 text-body text-fg-2">
                  What does not fit is left out or ranked lower, so your list stays short.
                </p>
                <GroupedSection title="Your search">
                  <SearchFields
                    withMode={false}
                    value={answers}
                    onChange={(key, value) => setAnswers((a) => ({ ...a, [key]: value }))}
                  />
                </GroupedSection>
                <div className="flex justify-between">
                  <Button size="lg" disabled={saving} onClick={() => setStep('mode')}>
                    Back
                  </Button>
                  <Button
                    size="lg"
                    variant="primary"
                    disabled={saving}
                    onClick={() => void finish()}
                  >
                    Start searching
                  </Button>
                </div>
              </>
            )}
          </div>
        </main>
        <ToastViewport />
      </div>
    </OverlayProvider>
  );
}
