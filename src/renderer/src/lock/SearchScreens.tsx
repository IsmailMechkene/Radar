import { Blocks, Briefcase, ChevronRight, GraduationCap, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SearchAnswers, Settings } from '../../../core/settings/schema';
import { Icon } from '../../components/Icon';
import { answersFrom, defaultAvailability, MODE_CHOICES } from '../lib/search';
import { cleanIpcError } from '../lib/settings-helpers';
import { SearchFields } from '../pages/SearchFields';
import { ErrorLine, Heading, LockFrame, SubmitButton } from './LockScreens';

const MODE_ICONS: Record<Settings['searchMode'], LucideIcon> = {
  internships: GraduationCap,
  jobs: Briefcase,
  both: Blocks,
};

type Step = 'mode' | 'target' | 'terms';

/**
 * The search questions, once: after the first password, before the app opens. Nothing is scanned
 * until they are answered; saving them makes main open the app window. Later changes are made in
 * Settings > Search.
 */
export function SearchQuestions() {
  const [step, setStep] = useState<Step>('mode');
  const [answers, setAnswers] = useState<SearchAnswers | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.radar.settings.getAll().then(
      (s) =>
        setAnswers({
          ...answersFrom(s),
          availability: s.availability ?? defaultAvailability(new Date()),
        }),
      (err: unknown) => {
        console.error('[questions] settings unavailable', err);
        setError(cleanIpcError(err));
      },
    );
  }, []);

  if (step === 'mode' || !answers) {
    return (
      <LockFrame key="mode" wide>
        <Heading title="What are you looking for?">
          Radar only fetches and scores what you choose here. You can change it any time in
          Settings.
        </Heading>
        <div className="flex flex-col gap-2.5">
          {MODE_CHOICES.map((m) => (
            <button
              key={m.value}
              type="button"
              disabled={!answers}
              onClick={() => {
                if (!answers) return;
                setAnswers({ ...answers, searchMode: m.value });
                setStep('target');
              }}
              className="focus-ring flex items-center gap-3.5 rounded-2xl bg-surface p-3.5 text-left hairline border-line shadow-card transition-colors duration-(--duration-fast) hover:bg-surface-2"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
                <Icon icon={MODE_ICONS[m.value]} size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-headline font-semibold">{m.label}</span>
                <span className="mt-0.5 block text-subhead text-fg-2">{m.description}</span>
              </span>
              <Icon icon={ChevronRight} size={16} className="shrink-0 text-fg-3" />
            </button>
          ))}
          <ErrorLine message={error} />
        </div>
      </LockFrame>
    );
  }

  const finish = () => {
    setBusy(true);
    setError(null);
    // Stays busy when it works: main is replacing this window with the app.
    window.radar.settings.saveSearch(answers).catch((err: unknown) => {
      console.error('[questions] saving failed', err);
      setError(`Not saved: ${cleanIpcError(err)}`);
      setBusy(false);
    });
  };
  const last = step === 'terms';

  return (
    <LockFrame
      key={step}
      wide
      back={{ label: 'Back', onClick: () => !busy && setStep(last ? 'target' : 'mode') }}
    >
      {last ? (
        <Heading title="How and when?">
          What does not fit is left out or ranked lower, so your list stays short.
        </Heading>
      ) : (
        <Heading title="What and where?">
          This decides which postings Radar reads and how it scores them.
        </Heading>
      )}
      <div className="flex flex-col gap-3">
        <div className="rounded-2xl bg-surface hairline border-line shadow-card">
          <SearchFields
            part={step}
            value={answers}
            onChange={(key, value) => setAnswers((a) => a && { ...a, [key]: value })}
          />
        </div>
        <ErrorLine message={error} />
        <SubmitButton
          busy={busy}
          // No guess about where someone lives: it decides what is open to them.
          disabled={!answers.homeCountry}
          onClick={last ? finish : () => setStep('terms')}
        >
          {last ? 'Start searching' : 'Continue'}
        </SubmitButton>
      </div>
    </LockFrame>
  );
}
