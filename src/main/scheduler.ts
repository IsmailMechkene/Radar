// Background schedule for the app (SPEC section 8): a tick every hour, on startup and on wake
// from sleep. A tick scans when the last successful scan is too old, checks watched pages that
// are due, plans reminders and fires what is due. During quiet hours nothing is fired; a timer
// ticks again when they end. No Electron imports: notifications and timers are injected.
import type Database from 'better-sqlite3-multiple-ciphers';
import { latestSuccessfulRun, type RunTrigger } from '../core/db/runs';
import { quietEndsAt } from '../core/reminders/quiet';
import { fireDue, syncReminders, type Notice } from '../core/reminders/store';
import { getSetting } from '../core/settings/store';

export const TICK_MS = 60 * 60 * 1000;
/** Startup and wake scan when the last good scan is older than this (or the interval setting). */
export const STALE_SCAN_HOURS = 12;

export type TickReason = 'startup' | 'resume' | 'hourly' | 'quiet-end';

export interface SchedulerDeps {
  db: Database.Database;
  now?: () => Date;
  scan: { run(trigger: RunTrigger): Promise<unknown>; status(): { running: boolean } };
  /** False until the first-launch questions are answered: nothing is scanned before that. */
  ready?: () => boolean;
  /** Checks watched pages that are due (page-change detection). */
  watchPages: () => Promise<void>;
  /** Makes today's backup when it is missing (SPEC section 8: daily, keep 14). */
  dailyBackup?: () => Promise<void>;
  /** Re-scores every posting when the local day changed (scores depend on the date). */
  dailyRescore?: () => Promise<void>;
  notify: (notice: Notice) => void;
  /** Sends new-match alerts that are due (held by quiet hours or the daily summary until then). */
  deliverMatches?: () => { deferred: number };
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}

export interface TickResult {
  scanned: boolean;
  notices: number;
  deferred: number;
}

export function createScheduler(deps: SchedulerDeps) {
  const now = deps.now ?? (() => new Date());
  const setT = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = deps.clearTimeout ?? ((h) => clearTimeout(h as NodeJS.Timeout));
  const setI = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clearI = deps.clearInterval ?? ((h) => clearInterval(h as NodeJS.Timeout));
  let interval: unknown = null;
  let quietTimer: unknown = null;
  let running: Promise<TickResult> | null = null;
  // Set by stop(): a tick in flight skips its remaining steps (Radar was locked).
  let stopped = false;

  function scanIsStale(at: Date): boolean {
    const hours = Math.min(getSetting(deps.db, 'scanIntervalHours'), STALE_SCAN_HOURS);
    const last = latestSuccessfulRun(deps.db)?.finished_at;
    return !last || at.getTime() - new Date(last).getTime() > hours * 3_600_000;
  }

  async function run(reason: TickReason): Promise<TickResult> {
    const result: TickResult = { scanned: false, notices: 0, deferred: 0 };
    if ((deps.ready?.() ?? true) && scanIsStale(now()) && !deps.scan.status().running) {
      try {
        await deps.scan.run(reason === 'startup' ? 'startup' : 'schedule');
        result.scanned = true;
      } catch (err) {
        console.error(`[scheduler] scan (${reason}) failed:`, err);
      }
    }
    if (stopped) return result;
    try {
      await deps.watchPages();
    } catch (err) {
      console.error('[scheduler] page watch failed:', err);
    }
    if (stopped) return result;
    try {
      await deps.dailyBackup?.();
    } catch (err) {
      console.error('[scheduler] backup failed:', err);
    }
    if (stopped) return result;
    try {
      await deps.dailyRescore?.();
    } catch (err) {
      console.error('[scheduler] daily re-score failed:', err);
    }
    if (stopped) return result;

    const at = now();
    const timeZone = getSetting(deps.db, 'timezone');
    const quietHours = getSetting(deps.db, 'quietHours');
    let fired: ReturnType<typeof fireDue>;
    try {
      syncReminders(deps.db, at, timeZone);
      fired = fireDue(deps.db, at, { timeZone, quietHours });
    } catch (err) {
      console.error('[scheduler] reminders failed:', err);
      return result;
    }
    for (const n of fired.notices) {
      try {
        deps.notify(n);
      } catch (err) {
        console.error('[scheduler] notification failed:', err);
      }
    }
    let matchesHeld = 0;
    try {
      matchesHeld = deps.deliverMatches?.().deferred ?? 0;
    } catch (err) {
      console.error('[scheduler] match alerts failed:', err);
    }
    result.notices = fired.notices.length;
    result.deferred = fired.deferred + matchesHeld;
    if (result.deferred > 0 && quietTimer === null) {
      const end = quietEndsAt(at, quietHours, timeZone);
      if (end) {
        quietTimer = setT(
          () => {
            quietTimer = null;
            void tick('quiet-end');
          },
          end.getTime() - at.getTime() + 1000,
        );
      }
    }
    console.log(
      `[scheduler] tick (${reason}): ${result.scanned ? 'scanned, ' : ''}${result.notices} notified, ${result.deferred} deferred`,
    );
    return result;
  }

  /** One tick at a time; a tick requested while one runs waits for it and returns its result. */
  function tick(reason: TickReason): Promise<TickResult> {
    if (stopped) return Promise.resolve({ scanned: false, notices: 0, deferred: 0 });
    if (running) return running;
    running = run(reason).finally(() => {
      running = null;
    });
    return running;
  }

  return {
    tick,
    start(): void {
      stopped = false;
      if (interval === null) interval = setI(() => void tick('hourly'), TICK_MS);
      void tick('startup');
    },
    /** Clears the timers; a tick in flight stops at its next step. Resolves when it has. */
    async stop(): Promise<void> {
      stopped = true;
      if (interval !== null) clearI(interval);
      if (quietTimer !== null) clearT(quietTimer);
      interval = null;
      quietTimer = null;
      await running;
    },
  };
}

export type Scheduler = ReturnType<typeof createScheduler>;
