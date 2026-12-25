import type { AuthStatus } from '../../../shared/ipc';

/** Which screen the lock state calls for; 'app' renders the app itself. */
export type LockView =
  'loading' | Exclude<AuthStatus['state'], 'unlocked'> | 'recovery-key' | 'questions' | 'app';

export function lockView(status: AuthStatus | null): LockView {
  if (!status) return 'loading';
  if (status.state === 'unlocked') {
    if (status.recoveryKey) return 'recovery-key';
    return status.askSearch ? 'questions' : 'app';
  }
  return status.state;
}

/** "Did you know?" on the login window: only things Radar really does. */
export const LOGIN_TIPS: readonly string[] = [
  'Radar reads deadlines in English and French, like “31 mars 2027”, and keeps the sentence it found them in.',
  'Dates copied from last year’s cycle show a dashed “Expected” badge until the live page confirms them.',
  'Every point in a score traces back to one rule you can change in Settings, under Advanced.',
  'Press J and K to move through results, S to star one and X to dismiss it.',
  'Marking a Pipeline entry as Sent plans follow-ups 7 and 14 days later.',
  'Everything stays on this computer: no account, no server, no tracking.',
  'Your data and its daily backups are encrypted on this computer with your password.',
];

/** Tips rotate on their own this often (paused while the pointer is on the card). */
export const TIP_INTERVAL_MS = 9000;

export function nextTip(index: number, count = LOGIN_TIPS.length): number {
  return count > 0 ? (index + 1) % count : 0;
}
