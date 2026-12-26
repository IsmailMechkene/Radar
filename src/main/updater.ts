// Automatic updates from GitHub Releases (electron-updater; feed: latest.yml, written by
// electron-builder from `publish` in electron-builder.yml and uploaded by the release workflow).
// Installed builds only: an update downloads in the background and installs when Radar quits, or
// at once from the notification or the tray item "Restart to update".

/** The part of electron-updater's AppUpdater used here (a fake in tests). */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: 'update-downloaded', listener: (info: { version: string }) => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
}

export interface UpdaterDeps {
  updater: UpdaterLike;
  /** A downloaded version waits for a restart: tell the user and offer it in the tray. */
  onReady: (version: string) => void;
  log: Pick<Console, 'log' | 'error'>;
}

/** Hours between checks while Radar runs (it lives in the tray for days). */
export const CHECK_EVERY_HOURS = 6;
/** First check a little after start, so it never competes with unlocking and the first scan. */
export const FIRST_CHECK_AFTER_MS = 30_000;

export interface Updates {
  start(): void;
  stop(): void;
  /** Version downloaded and waiting, or null. */
  ready(): string | null;
  /** Quits and installs the waiting version, then starts Radar again. */
  install(): void;
}

export function createUpdates({ updater, onReady, log }: UpdaterDeps): Updates {
  let waiting: string | null = null;
  let first: ReturnType<typeof setTimeout> | null = null;
  let every: ReturnType<typeof setInterval> | null = null;

  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('update-downloaded', (info) => {
    log.log(`[radar] update ${info.version} downloaded; installs on quit`);
    if (waiting === info.version) return;
    waiting = info.version;
    onReady(info.version);
  });
  // Offline or GitHub unreachable: logged, tried again at the next check.
  updater.on('error', (err) => log.error('[radar] update check failed:', err.message));

  const check = () => {
    if (waiting) return;
    updater.checkForUpdates().catch((err: unknown) => {
      log.error('[radar] update check failed:', err instanceof Error ? err.message : err);
    });
  };

  return {
    start() {
      if (first || every) return;
      first = setTimeout(check, FIRST_CHECK_AFTER_MS);
      every = setInterval(check, CHECK_EVERY_HOURS * 3_600_000);
    },
    stop() {
      if (first) clearTimeout(first);
      if (every) clearInterval(every);
      first = every = null;
    },
    ready: () => waiting,
    install() {
      if (!waiting) return;
      // Silent (the one-click installer shows nothing) and start Radar again afterwards.
      updater.quitAndInstall(true, true);
    },
  };
}
