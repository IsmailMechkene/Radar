import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  clipboard,
  powerMonitor,
  session as electronSession,
  shell,
  Tray,
  type BrowserWindowConstructorOptions,
} from 'electron';
import { autoUpdater } from 'electron-updater';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncReminders } from '../core/reminders/store';
import { release, tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import type Database from 'better-sqlite3-multiple-ciphers';
import { migrate } from '../core/db/migrate';
import { openDatabase, resolveDbPath } from '../core/db/open';
import { dueMatchAlerts, type MatchAlert } from '../core/alerts/matches';
import { createHttpClient } from '../core/http/client';
import { parseSeedPrograms, syncSeedPrograms } from '../core/programs/seeds';
import type { Notice } from '../core/reminders/store';
import type { PassScope } from '../core/chunks';
import type { RescoreResult } from '../core/rules/rescore';
import { zonedParts } from '../core/time';
import type { Rules } from '../core/rules/schema';
import { effectiveRules } from '../core/rules/store';
import { SCOPE_SETTING_KEYS, SCORING_SETTING_KEYS } from '../core/rules/profile';
import { parseRules } from '../core/rules/schema';
import {
  getAllSettings,
  getSetting,
  seedDefaultSettings,
  systemTimeZone,
} from '../core/settings/store';
import { loadSeedFiles, PRIVATE_SEEDS_FILE } from '../core/sources/seeds';
import { syncSeedSources } from '../core/sources/sync';
import { IPC_EVENTS, type WindowInfo } from '../shared/ipc';
import {
  WINDOW_BACKGROUND,
  type ResolvedTheme,
  type ThemePreference,
  type WindowAction,
  type WindowState,
} from '../shared/theme';
import { registerIpcHandlers, registerShellHandlers } from './ipc';
import { createVault, type Vault } from './vault';
import { CLEANUP_BACKUP_NAME } from '../core/cleanup';
import { fillDerived } from '../core/derived';
import { createPasses, type Passes } from './passes';
import { relinkPipeline } from '../core/db/pipeline';
import { prepareEncryptedDatabase } from '../core/vault/encrypt';
import { applyAutostart, createLifecycle, type Replaces, type WindowKind } from './lifecycle';
import { createUpdates, type Updates } from './updater';
import { createScanService, type ScanService } from './scan';
import { createScheduler, type Scheduler } from './scheduler';
import { checkPage, watchPages } from '../core/watch/pages';
import { getSource } from '../core/db/sources';
import { testFetch } from '../core/sources/manage';
import { ensureDefaultTemplates } from '../core/outreach';
import { backupDatabase, hasBackupFor } from '../core/backup';
import { chooseWindowMaterial } from './window-material';
import { checkClaude, findClaude, runClaude } from './copilot/claude';
import { createCopilotService, type CopilotService } from './copilot/service';

// `npm run shot`: capture screenshots against a throwaway profile, never the user's data.
const SHOT_MODE = process.argv.includes('--radar-shot');
if (SHOT_MODE) app.setPath('userData', join(tmpdir(), `radar-shot-${process.pid}`));
// Development only: RADAR_USER_DATA points a second instance at its own profile (own DB and
// single-instance lock), e.g. for UI tests while your normal dev app keeps running.
else if (!app.isPackaged && process.env['RADAR_USER_DATA']) {
  app.setPath('userData', process.env['RADAR_USER_DATA']);
}

// Windows groups taskbar buttons (and attributes notifications) by AppUserModelID. Without one,
// an unpackaged Radar runs as electron.exe and the taskbar shows Electron's icon instead of the
// window icon. The installer registers the same id (electron-builder `appId`). Development has its
// own: Electron adds an "Electron" Start menu shortcut with the id it runs under, and Windows would
// take the installed app's taskbar icon from that one.
if (process.platform === 'win32') {
  app.setAppUserModelId(app.isPackaged ? 'app.radar.desktop' : 'app.radar.desktop.dev');
}

const material = chooseWindowMaterial(process.platform, release());
const windowInfo = (): WindowInfo => ({
  platform: process.platform,
  isPackaged: app.isPackaged,
  material,
});

let tray: Tray | null = null;
// Notifications are kept referenced until closed, or their click handler can be collected.
const liveNotifications = new Set<Notification>();
let updates: Updates | null = null;

const lifecycle = createLifecycle({
  app,
  createWindow,
  // The login window until unlocked, the recovery key is saved and the search questions are
  // answered (once); then the app window.
  windowKind: () => {
    const s = vault?.status();
    return s?.state === 'unlocked' && !s.recoveryKey && !s.askSearch ? 'app' : 'lock';
  },
  lock: {
    available: () => vault?.status().state === 'unlocked',
    run: () =>
      void vault?.lock().catch((err: unknown) => console.error('[radar] lock failed:', err)),
  },
});

function windowBackground(): string {
  return WINDOW_BACKGROUND[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'];
}

/**
 * Frameless on every platform. Windows and Linux get no native buttons: the page draws minimize,
 * maximize and close (components/WindowControls.tsx), so they dim under dialogs, blur and change
 * theme with the page. Resizing, snapping and double-click to maximize stay native.
 */
function chromeOptions(kind: WindowKind): BrowserWindowConstructorOptions {
  if (kind === 'lock') {
    // Its own top rows are the drag region; the buttons sit above the radar panel.
    return process.platform === 'darwin'
      ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 20, y: 15 } }
      : { titleBarStyle: 'hidden', backgroundColor: windowBackground() };
  }
  if (process.platform === 'darwin') {
    // macOS: native traffic lights over a vibrant sidebar. Kept for later; untested on Windows.
    return {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 20, y: 20 },
      vibrancy: 'sidebar',
      visualEffectState: 'active',
      backgroundColor: '#00000000',
    };
  }
  return {
    titleBarStyle: 'hidden',
    ...(material === 'mica'
      ? { backgroundMaterial: 'mica', backgroundColor: '#00000000' }
      : { backgroundColor: windowBackground() }),
  };
}

/** Radar's own page: the dev server in development, the bundled file otherwise. */
function isAppUrl(url: string | undefined): boolean {
  if (!url) return false;
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl && url.startsWith(devUrl)) return true;
  const own = pathToFileURL(join(__dirname, '../renderer/')).toString();
  // Windows paths ignore case: the drive letter can differ between how Radar was started and
  // the URL Chromium reports ("g:" and "G:"), which would refuse Radar's own page.
  return process.platform === 'win32'
    ? url.toLowerCase().startsWith(own.toLowerCase())
    : url.startsWith(own);
}

function createWindow(kind: WindowKind, replaces?: Replaces): BrowserWindow {
  const size: BrowserWindowConstructorOptions =
    kind === 'lock'
      ? { width: 1080, height: 680, minWidth: 900, minHeight: 600, center: true }
      : { width: 1440, height: 900, minWidth: 1100, minHeight: 700 };
  const win = new BrowserWindow({
    ...size,
    show: false,
    title: 'Radar',
    ...(process.platform === 'darwin' ? {} : { icon: appIconPath() }),
    autoHideMenuBar: true,
    ...chromeOptions(kind),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // The page's window buttons follow the window: restore vs maximize, dimmed when inactive.
  const sendState = () => {
    if (!win.isDestroyed()) win.webContents.send(IPC_EVENTS.windowState, windowStateOf(win));
  };
  win.on('maximize', sendState);
  win.on('unmaximize', sendState);
  win.on('restore', sendState);
  win.on('focus', sendState);
  win.on('blur', sendState);
  win.on('enter-full-screen', sendState);
  win.on('leave-full-screen', sendState);
  // The app opens maximized (full work area), not at a fixed size; the login window centred.
  win.once('ready-to-show', () => {
    const open = () => {
      if (kind === 'app') win.maximize();
      win.show();
      win.focus();
    };
    if (replaces?.minimized()) {
      win.once('restore', open);
      win.minimize();
    } else open();
    replaces?.onShown();
  });
  // Links never open inside the app: new windows are denied and off-app navigation is blocked.
  // External links go through window.radar.app.openExternal (http/https only).
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  // No <webview> may be attached (the app never uses one).
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.on('close', (event) => lifecycle.handleWindowClose(win, event));
  win.on('closed', () => lifecycle.handleWindowClosed(win));

  // Same page for both; ?window=lock renders only the login screens.
  const search = kind === 'lock' ? 'window=lock' : '';
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) {
    void win.loadURL(search ? `${devUrl}?${search}` : devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), { search });
  }
  return win;
}

function windowStateOf(win: BrowserWindow | null): WindowState {
  return {
    maximized: (win?.isMaximized() || win?.isFullScreen()) ?? false,
    focused: win?.isFocused() ?? true,
  };
}

/** A window button drawn by the page, for the window that drew it. */
function windowControl(sender: Electron.WebContents, action: WindowAction): void {
  const win = BrowserWindow.fromWebContents(sender);
  if (!win) return;
  if (action === 'minimize') win.minimize();
  else if (action === 'close')
    win.close(); // the same 'close' as the native button: to the tray
  else if (win.isFullScreen()) win.setFullScreen(false);
  else if (win.isMaximized()) win.unmaximize();
  else win.maximize();
}

/**
 * The native window background (seen for a frame while resizing) in the theme the page painted.
 * The page calls this (IPC app:chrome-theme) once that theme is on screen.
 */
function syncNativeChrome(theme: ResolvedTheme): void {
  if (process.platform === 'darwin' || material === 'mica') return;
  for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(WINDOW_BACKGROUND[theme]);
}

/** Native menus and dialogs follow the setting; the window background follows the page (above). */
function applyTheme(theme: ThemePreference): void {
  nativeTheme.themeSource = theme;
}

/**
 * Radar's icon (resources/, made by `npm run icons`): the .ico on Windows (every size, crisp in
 * the taskbar), the PNG elsewhere.
 */
function appIconPath(): string {
  return join(__dirname, '../../resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
}

function createTray(): void {
  const icon = nativeImage.createFromPath(join(__dirname, '../../resources/tray.png'));
  if (icon.isEmpty()) {
    console.error('[radar] tray icon not found or unreadable; tray will have no image');
  }
  tray = new Tray(icon);
  tray.setToolTip('Radar');
  tray.setContextMenu(trayMenu());
  tray.on('click', () => lifecycle.showWindow());
}

/** Tray menu; a downloaded update adds "Restart to update" at the top. */
function trayMenu(): Menu {
  const version = updates?.ready();
  return Menu.buildFromTemplate([
    ...(version
      ? [
          { label: `Restart to update to ${version}`, click: () => updates?.install() },
          { type: 'separator' as const },
        ]
      : []),
    ...lifecycle.trayMenuTemplate(),
  ]);
}

/** An update is downloaded: tray item, and a notification that restarts into it when clicked. */
function showUpdateReady(version: string): void {
  refreshTray();
  if (!Notification.isSupported()) {
    console.warn(`[radar] notifications unsupported; update ${version} waits in the tray menu`);
    return;
  }
  const n = new Notification({
    title: `Radar ${version} is ready`,
    body: 'It installs when you quit Radar. Click to restart now.',
  });
  liveNotifications.add(n);
  n.on('click', () => {
    liveNotifications.delete(n);
    updates?.install();
  });
  n.on('close', () => liveNotifications.delete(n));
  n.show();
}

/** Sends an event to every window (scan progress, scan finished). */
function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

/**
 * Keeps clipboard shortcuts (and DevTools in development) but drops the default View > Reload
 * accelerator, so Ctrl/Cmd+R can mean "Scan now" as in the design.
 */
function installMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      { role: 'editMenu' },
      ...(app.isPackaged
        ? []
        : [{ label: 'Develop', submenu: [{ role: 'toggleDevTools' as const }] }]),
    ]),
  );
}

/** The default rules (seeds/rules.json). A broken file is reported and scoring is skipped. */
function loadDefaultRules(): Rules | null {
  try {
    const raw = JSON.parse(readFileSync(join(app.getAppPath(), 'seeds', 'rules.json'), 'utf8'));
    return parseRules(raw);
  } catch (err) {
    console.error('[radar] could not load seeds/rules.json; scores are not updated:', err);
    return null;
  }
}

let defaultRules: Rules | null = null;
/** Rules in use (validated); the passes worker compiles them for each re-score. */
let activeRules: Rules | null = null;
/** Deadline reading and re-scoring for the unlocked database (worker thread). */
let passes: Passes | null = null;
/** Local day (in the user's time zone) of the last full re-score; scores move with the date. */
let scoredDay: string | null = null;

/** Rules in use: the Rules page's version when there is a valid one, else the defaults. */
function applyRules(database: Database.Database): void {
  if (!defaultRules) return;
  const r = effectiveRules(database, defaultRules);
  if (r.error) console.error(`[radar] ${r.error}`);
  activeRules = r.rules;
  console.log(`[radar] scoring with ${r.custom ? 'your edited rules' : 'the default rules'}`);
}

// Deadline reading and re-scoring run on the passes worker, so a large database never freezes
// the window. They go through one queue: a scan finishing while a setting changes cannot run
// two passes over the same rows at once. After a scan only changed postings are processed
// ('changed'); rules, scoring settings, the time zone and a new day redo every open one ('all').
let jobs: Promise<unknown> = Promise.resolve();
function queued<T>(job: () => Promise<T>): Promise<T> {
  const next = jobs.then(job, job);
  jobs = next.catch(() => undefined);
  return next;
}

const localDay = (database: Database.Database, at: Date): string => {
  const p = zonedParts(at, getSetting(database, 'timezone'));
  return `${p.year}-${p.month}-${p.day}`;
};

/** Re-scores stored (non-sample) open opportunities with the current rules and settings. */
function rescore(
  database: Database.Database,
  why: string,
  scope: PassScope = 'all',
): Promise<RescoreResult | null> {
  return queued(() => rescoreJob(database, why, scope));
}

async function rescoreJob(
  database: Database.Database,
  why: string,
  scope: PassScope = 'all',
): Promise<RescoreResult | null> {
  const p = passes;
  if (!activeRules || !p) return null;
  try {
    const now = new Date();
    const out = await p.run({ kind: 'rescore', scope, rules: activeRules, now: now.toISOString() });
    if (out.kind !== 'rescore') throw new Error(`Unexpected pass result: ${out.kind}`);
    const r = out.result;
    if (scope === 'all') scoredDay = localDay(database, now);
    const v = r.byVerdict;
    console.log(
      `[radar] re-scored ${r.scored}${scope === 'changed' ? ' changed' : ''} (${why}): ${v.apply} strong, ${v.maybe} possible, ${v.skip} hidden`,
    );
    return r;
  } catch (err) {
    console.error(`[radar] re-scoring failed (${why}):`, err);
    throw err;
  }
}

/** Scores depend on the date (posting age, days to the deadline): once a day, redo them all. */
async function dailyRescore(database: Database.Database): Promise<void> {
  await jobs; // at startup the first pass is still running, and it counts for today
  if (!activeRules || scoredDay === localDay(database, new Date())) return;
  return rescoreQuietly(database, 'new day');
}

/** Re-scoring triggered by data changes: logged, never fatal. */
function rescoreQuietly(
  database: Database.Database,
  why: string,
  scope: PassScope = 'all',
): Promise<void> {
  return rescore(database, why, scope).then(
    () => undefined,
    () => undefined, // already logged
  );
}

/**
 * Loads seeds/sources.json and the private sources file into the database. A broken file is
 * reported and nothing is synced, never fatal.
 */
function syncSeeds(database: Database.Database): void {
  try {
    const seeds = loadSeedFiles(
      join(app.getAppPath(), 'seeds', 'sources.json'),
      join(app.getPath('userData'), PRIVATE_SEEDS_FILE),
    );
    const r = syncSeedSources(database, seeds, new Date());
    console.log(
      `[radar] sources synced from seeds: ${r.inserted} new, ${r.updated} updated, ${r.retired} turned off`,
    );
  } catch (err) {
    console.error('[radar] could not sync the seed sources:', err);
  }
}

/** Loads seeds/programs.json (the Programs watchlist). A broken file is reported, never fatal. */
function syncPrograms(database: Database.Database): void {
  try {
    const raw = JSON.parse(readFileSync(join(app.getAppPath(), 'seeds', 'programs.json'), 'utf8'));
    const r = syncSeedPrograms(
      database,
      parseSeedPrograms(raw),
      getSetting(database, 'timezone'),
      new Date(),
    );
    console.log(
      `[radar] programs synced from seeds: ${r.inserted} new, ${r.updated} updated, ${r.watched} pages watched`,
    );
  } catch (err) {
    console.error('[radar] could not sync seeds/programs.json:', err);
  }
}

/** Reads posting deadlines from their text (confirmed, rolling or unknown). */
function refreshDeadlines(why: string, scope: PassScope = 'all'): Promise<void> {
  return queued(async () => {
    const p = passes;
    if (!p) return;
    try {
      const out = await p.run({ kind: 'deadlines', scope });
      if (out.kind !== 'deadlines') throw new Error(`Unexpected pass result: ${out.kind}`);
      const r = out.result;
      console.log(
        `[radar] deadlines read (${why}): ${r.confirmed} confirmed, ${r.rolling} rolling, ${r.doubtful} to check, of ${r.checked}${scope === 'changed' ? ' changed' : ''}`,
      );
    } catch (err) {
      console.error(`[radar] reading deadlines failed (${why}):`, err);
    }
  });
}

/** Native notification; clicking it brings the window forward. */
function showNotice(notice: Notice): void {
  if (!Notification.isSupported()) {
    console.warn(`[radar] notifications unsupported; not shown: ${notice.title}`);
    return;
  }
  const n = new Notification({ title: notice.title, body: notice.body });
  liveNotifications.add(n);
  n.on('click', () => {
    lifecycle.showWindow();
    liveNotifications.delete(n);
  });
  n.on('close', () => liveNotifications.delete(n));
  n.show();
}

/** Tells the page to open these matches, once it is loaded (a window can be created first). */
function openMatches(alert: MatchAlert): void {
  const win = lifecycle.showWindow();
  const send = () => broadcast(IPC_EVENTS.matchAlert, { ...alert, open: true });
  if (win.webContents.isLoading())
    win.webContents.once('did-finish-load', () => setTimeout(send, 300));
  else send();
}

/**
 * New-match alerts that are due (after scans and on every scheduler tick). A focused window gets a
 * toast; otherwise a native notification, which opens the matches when clicked.
 */
function deliverMatchAlerts(database: Database.Database): { deferred: number } {
  // Before the search questions there is nothing to match, and no page to show it.
  if (!searchReady(database)) return { deferred: 0 };
  try {
    const r = dueMatchAlerts(database, new Date());
    if (r.alert) {
      const alert = r.alert;
      console.log(`[radar] match alert: ${alert.title}`);
      const focused = BrowserWindow.getAllWindows().some((w) => w.isVisible() && w.isFocused());
      if (focused) broadcast(IPC_EVENTS.matchAlert, { ...alert, open: false });
      else if (!Notification.isSupported()) {
        console.warn(`[radar] notifications unsupported; not shown: ${alert.title}`);
      } else {
        const n = new Notification({ title: alert.title, body: alert.body });
        liveNotifications.add(n);
        n.on('click', () => {
          openMatches(alert);
          liveNotifications.delete(n);
        });
        n.on('close', () => liveNotifications.delete(n));
        n.show();
      }
    }
    return { deferred: r.deferred };
  } catch (err) {
    console.error('[radar] match alerts failed:', err);
    return { deferred: 0 };
  }
}

/** Backups go here until a folder is chosen in Settings. */
function defaultBackupFolder(): string {
  return join(app.getPath('userData'), 'Backups');
}

/** Claude Code runs here: outside any project, so no CLAUDE.md or project settings apply. */
function copilotFolder(): string {
  const dir = join(app.getPath('userData'), 'Copilot');
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Prints self-contained HTML (a tailored CV) to an A4 PDF in a hidden window with JavaScript off,
 * no preload and no navigation; the page's own CSP blocks every remote resource.
 */
async function printHtmlToPdf(html: string): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    });
  } finally {
    win.destroy();
  }
}

/** The daily backup, made by the scheduler when today's is missing. */
async function dailyBackup(database: Database.Database): Promise<void> {
  const folder = getSetting(database, 'backupFolder') ?? defaultBackupFolder();
  const timeZone = getSetting(database, 'timezone');
  const now = new Date();
  if (hasBackupFor(folder, now, timeZone)) return;
  const r = await backupDatabase(database, folder, now, timeZone);
  console.log(
    `[radar] backup written: ${r.file}${r.pruned.length ? ` (removed ${r.pruned.length} old)` : ''}`,
  );
}

function fail(title: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[radar] ${title}:`, err);
  dialog.showErrorBox(title, message);
  app.exit(1);
}

/** Everything that needs the open database; null while locked. */
interface Session {
  database: Database.Database;
  scan: ScanService;
  scheduler: Scheduler;
  copilot: CopilotService;
  unregisterIpc: () => void;
}
let session: Session | null = null;
let vault: Vault | null = null;

/** Re-plans reminders after pipeline rows, deadlines or programs changed. */
function remindersChanged(database: Database.Database): void {
  try {
    syncReminders(database, new Date(), getSetting(database, 'timezone'));
  } catch (err) {
    console.error('[radar] planning follow-ups failed:', err);
  }
}

/** False until the first-launch questions are answered: no scan or cleanup runs before that. */
const searchReady = (database: Database.Database): boolean =>
  getAllSettings(database).onboardedAt !== null;

/** Removes stored postings outside the search. The first time, a full backup is written first. */
function cleanUp(database: Database.Database, why: string): Promise<void> {
  return queued(async () => {
    const p = passes;
    if (!p || !searchReady(database)) return;
    try {
      const folder = getSetting(database, 'backupFolder') ?? defaultBackupFolder();
      const out = await p.run({ kind: 'cleanup', backupFile: join(folder, CLEANUP_BACKUP_NAME) });
      if (out.kind !== 'cleanup') throw new Error(`Unexpected pass result: ${out.kind}`);
      const r = out.result;
      if (r.backup) console.log(`[radar] backup before cleanup: ${r.backup}`);
      if (r.removed)
        console.log(`[radar] removed ${r.removed} postings outside your search (${why})`);
    } catch (err) {
      console.error(`[radar] cleanup failed (${why}):`, err);
    }
  });
}

/**
 * Internships, jobs or both changed (or were chosen for the first time): what is stored follows,
 * boards that had nothing are due again, and a scan fetches what is now wanted.
 */
async function searchChanged(database: Database.Database, why: string): Promise<void> {
  database.prepare('UPDATE sources SET last_kept = NULL').run();
  await cleanUp(database, why);
  await rescoreQuietly(database, why);
  broadcast(IPC_EVENTS.dataChanged, null);
  const s = session;
  if (!s || s.database !== database || !searchReady(database)) return;
  if (s.scan.status().running) {
    scanAgain = true; // the running scan started with the old answers
    return;
  }
  await s.scan.run('manual').catch((err: unknown) => {
    console.error(`[radar] scan (${why}) failed:`, err);
  });
}
let scanAgain = false;

/** A setting changed: what depends on it follows. */
function settingChanged(database: Database.Database, key: string): void {
  if (key === 'timezone') {
    // Local calendar days moved: expected program dates and parsed deadlines follow.
    syncPrograms(database);
    void refreshDeadlines('setting timezone');
    void rescoreQuietly(database, 'setting timezone');
  } else if ((SCOPE_SETTING_KEYS as readonly string[]).includes(key)) {
    void searchChanged(database, `setting ${key}`);
  } else if ((SCORING_SETTING_KEYS as readonly string[]).includes(key)) {
    void rescoreQuietly(database, `setting ${key}`).then(() =>
      broadcast(IPC_EVENTS.dataChanged, null),
    );
  }
}

/**
 * Unlocked part of the app: encrypts a plain database left from before (or finishes an
 * interrupted encryption), opens it with the data key, then starts what reads it: seeds, rules,
 * scoring, scans, the scheduler and the data IPC handlers.
 */
async function startUnlocked(dataKey: Buffer): Promise<void> {
  const dataDir = app.getPath('userData');
  const dbPath = resolveDbPath(dataDir);
  const prepared = await prepareEncryptedDatabase(dataDir, dataKey);
  if (prepared.encrypted) console.log(`[radar] ${dbPath} is now encrypted; plain file deleted`);
  if (prepared.cleanedUp) console.log('[radar] removed a plain copy left by an interrupted run');
  const database = openDatabase(dbPath, dataKey);
  let unregisterIpc: (() => void) | null = null;
  try {
    const result = migrate(database);
    const seeded = seedDefaultSettings(database, systemTimeZone());
    console.log(
      `[radar] database ${dbPath} (encrypted) at schema v${result.to}` +
        (result.applied.length ? ` (applied ${result.applied.join(', ')})` : '') +
        (seeded.length ? `; seeded settings: ${seeded.join(', ')}` : ''),
    );
    nativeTheme.themeSource = getSetting(database, 'theme');
    syncSeeds(database);
    syncPrograms(database);
    ensureDefaultTemplates(database, new Date());
    defaultRules = loadDefaultRules();
    applyRules(database);
    passes = createPasses({
      db: database,
      dbPath,
      key: dataKey,
      workerFile: join(__dirname, 'passes-worker.js'),
    });
    const filled = fillDerived(database);
    if (filled) console.log(`[radar] countries and groups filled for ${filled} postings`);
    // Queued, not awaited: the window opens while stored rows are refreshed.
    void cleanUp(database, 'startup');
    void refreshDeadlines('startup');
    void rescoreQuietly(database, 'startup');
    const http = createHttpClient();
    const copilot = createCopilotService({
      db: database,
      runner: {
        run: async ({ prompt, schema, model, claudePath, signal }) =>
          runClaude({
            exe: findClaude(claudePath),
            prompt,
            schema,
            model,
            signal,
            cwd: copilotFolder(),
          }),
      },
      onChanged: (s) => broadcast(IPC_EVENTS.copilotChanged, s),
    });
    const scan = createScanService({
      db: database,
      http,
      onProgress: (p) => broadcast(IPC_EVENTS.scanProgress, p),
      afterScan: async () => {
        // Pipeline rows whose posting had been removed link to it again when it is back.
        relinkPipeline(database);
        await refreshDeadlines('after scan', 'changed');
        await rescoreQuietly(database, 'after scan', 'changed');
      },
      duringScan: async () => {
        await refreshDeadlines('during scan', 'changed');
        await rescoreQuietly(database, 'during scan', 'changed');
        broadcast(IPC_EVENTS.dataChanged, null);
      },
      onFinished: (summary) => {
        broadcast(IPC_EVENTS.scanFinished, summary);
        deliverMatchAlerts(database);
        copilot.afterScan();
        if (scanAgain) {
          scanAgain = false;
          setImmediate(() => void searchChanged(database, 'search changed during a scan'));
        }
      },
    });
    if (!SHOT_MODE) applyAutostart(app, getSetting(database, 'autostart'));
    const scheduler = createScheduler({
      db: database,
      scan: { run: (trigger) => scan.run(trigger), status: () => scan.status() },
      ready: () => searchReady(database),
      watchPages: async () => {
        await watchPages(database, { http, now: new Date() });
      },
      dailyBackup: () => dailyBackup(database),
      notify: showNotice,
      deliverMatches: () => deliverMatchAlerts(database),
      dailyRescore: () => dailyRescore(database),
    });
    unregisterIpc = registerIpcHandlers({
      ipcMain,
      db: database,
      applyAutostart: (enabled) => applyAutostart(app, enabled),
      applyTheme,
      windowInfo,
      openExternal: (url) => shell.openExternal(url),
      copyText: (text) => clipboard.writeText(text),
      openMailto: (url) => {
        if (!url.startsWith('mailto:')) throw new Error('Not a mail link');
        return shell.openExternal(url);
      },
      // Dev only: the fixture lives in the repo, next to package.json.
      readSampleFixture: () =>
        JSON.parse(
          readFileSync(join(app.getAppPath(), 'fixtures', 'sample-opportunities.json'), 'utf8'),
        ) as unknown,
      scan,
      isTrustedSender: isAppUrl,
      pickCsvFile: async () => {
        const win = BrowserWindow.getFocusedWindow();
        const options = {
          title: 'Import pipeline from CSV',
          filters: [{ name: 'CSV', extensions: ['csv'] }],
          properties: ['openFile' as const],
        };
        const r = win
          ? await dialog.showOpenDialog(win, options)
          : await dialog.showOpenDialog(options);
        return r.canceled ? null : (r.filePaths[0] ?? null);
      },
      readTextFile: (path) => readFileSync(path, 'utf8'),
      testSource: (source) =>
        testFetch(source, http, undefined, getSetting(database, 'sourceKeys')),
      checkCopilot: (settings) => checkClaude(settings, { cwd: copilotFolder() }),
      copilot,
      savePdf: async (html, suggestedName) => {
        const win = BrowserWindow.getFocusedWindow();
        const options = {
          title: 'Save tailored CV',
          defaultPath: join(app.getPath('downloads'), suggestedName),
          filters: [{ name: 'PDF', extensions: ['pdf'] }],
        };
        const r = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options);
        if (r.canceled || !r.filePath) return null;
        writeFileSync(r.filePath, await printHtmlToPdf(html));
        return r.filePath;
      },
      defaultRules: () => defaultRules,
      rulesChanged: () =>
        queued(() => {
          applyRules(database);
          return rescoreJob(database, 'rules changed');
        }),
      rescoreNow: () => rescore(database, 'Re-score everything'),
      checkProgramPage: async (programId) => {
        const row = database
          .prepare('SELECT source_id FROM programs WHERE id = ?')
          .get(programId) as { source_id: number | null } | undefined;
        const source = row?.source_id ? getSource(database, row.source_id) : undefined;
        if (!source?.url || !source.enabled) throw new Error('This program has no page to watch');
        if (source.paused) throw new Error('Its page is paused on the Sources page');
        const at = new Date();
        const r = await checkPage(database, source, { http, now: at, force: true });
        // The user is looking at the result: no desktop notification for this alert.
        if (r.outcome === 'changed') {
          database
            .prepare('UPDATE alerts SET notified_at = ? WHERE id = ?')
            .run(at.toISOString(), r.alertId);
        }
        return r;
      },
      saveTextFile: async (suggestedName, contents, filter) => {
        const win = BrowserWindow.getFocusedWindow();
        const options = {
          title: `Save ${filter.name}`,
          defaultPath: join(app.getPath('downloads'), suggestedName),
          filters: [filter],
        };
        const r = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options);
        if (r.canceled || !r.filePath) return null;
        writeFileSync(r.filePath, contents, 'utf8');
        return r.filePath;
      },
      defaultBackupFolder: () => defaultBackupFolder(),
      chooseFolder: async (title, defaultPath) => {
        const win = BrowserWindow.getFocusedWindow();
        const options = {
          title,
          defaultPath,
          properties: ['openDirectory' as const, 'createDirectory' as const],
        };
        const r = win
          ? await dialog.showOpenDialog(win, options)
          : await dialog.showOpenDialog(options);
        return r.canceled ? null : (r.filePaths[0] ?? null);
      },
      openFolder: async (path) => {
        const error = await shell.openPath(path);
        if (error) throw new Error(error);
      },
      onRemindersChanged: () => remindersChanged(database),
      onSettingChanged: (key) => settingChanged(database, key),
      onSearchChanged: () => {
        vault?.refresh(); // opens the app window
        void searchChanged(database, 'search questions answered');
      },
    });
    session = { database, scan, scheduler, copilot, unregisterIpc };
  } catch (err) {
    unregisterIpc?.();
    await jobs; // startup re-scoring may already be queued on this database
    await closePasses();
    database.close();
    throw err;
  }
  // Hourly tick and now (startup catch-up); wake from sleep ticks too (see startShell).
  if (!SHOT_MODE) session.scheduler.start();
}

/** Ends the passes worker (its connection closes first). */
async function closePasses(): Promise<void> {
  const p = passes;
  passes = null;
  await p?.close();
}

/** Lock: data IPC goes first, then background work drains, then the database closes. */
async function stopUnlocked(): Promise<void> {
  const s = session;
  if (!s) return;
  session = null;
  s.unregisterIpc();
  await s.scheduler.stop();
  await s.scan.stop();
  await s.copilot.stop();
  await jobs;
  await closePasses();
  s.database.close();
  activeRules = null;
  scoredDay = null;
  console.log('[radar] locked: database closed');
}

/**
 * Radar used to keep a sign-in session for its online account here. There are no accounts any
 * more, so the leftover tokens are deleted.
 */
function removeAccountSession(dataDir: string): void {
  try {
    rmSync(join(dataDir, 'session.bin'), { force: true });
  } catch (err) {
    console.warn('[radar] could not delete the old sign-in session:', err);
  }
}

function refreshTray(): void {
  tray?.setContextMenu(trayMenu());
}

/** The app without its data: window, tray, menu and the lock screen's IPC. */
function startShell(): void {
  // The app asks for no browser permissions (camera, geolocation, ...): refuse them all.
  electronSession.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );
  electronSession.defaultSession.setPermissionCheckHandler(() => false);

  const v = createVault({
    dataDir: app.getPath('userData'),
    open: startUnlocked,
    close: stopUnlocked,
    // Screenshots use a throwaway profile and show the app itself.
    askSearch: () => !SHOT_MODE && session !== null && !searchReady(session.database),
    onChange: (status) => {
      refreshTray();
      broadcast(IPC_EVENTS.authChanged, status);
      lifecycle.syncWindowKind();
    },
  });
  vault = v;
  removeAccountSession(app.getPath('userData'));
  registerShellHandlers({
    ipcMain,
    windowInfo,
    setChromeTheme: syncNativeChrome,
    windowControl,
    windowState: (sender) => windowStateOf(BrowserWindow.fromWebContents(sender)),
    auth: v,
    isTrustedSender: isAppUrl,
  });

  installMenu();
  // Unpackaged runs show Electron's icon in the Dock; packaged builds use icon.icns.
  if (process.platform === 'darwin' && !app.isPackaged) {
    app.dock?.setIcon(join(__dirname, '../../resources/icon.png'));
  }
  console.log(`[radar] window material: ${material}`);

  if (SHOT_MODE) {
    // Throwaway profile: a random password nobody needs, so the screens show real pages.
    void v
      .setup(randomBytes(24).toString('base64'))
      .then(() => v.confirmRecoveryKey())
      .then(() => {
        const win = lifecycle.showWindow();
        return import('./shot').then(({ runShots }) => runShots(win as BrowserWindow));
      })
      .then(
        () => lifecycle.quit(),
        (err) => fail('Screenshot run failed', err),
      );
    return;
  }

  const status = v.status();
  if (status.state === 'error') console.error(`[radar] cannot open the data: ${status.message}`);
  createTray();
  lifecycle.showWindow();
  app.on('activate', () => lifecycle.showWindow());
  // Installed Windows builds update themselves from GitHub Releases; development never does.
  if (app.isPackaged && process.platform === 'win32') {
    updates = createUpdates({ updater: autoUpdater, onReady: showUpdateReady, log: console });
    updates.start();
  }
  powerMonitor.on('resume', () => {
    void session?.scheduler.tick('resume');
  });
}

if (!app.requestSingleInstanceLock()) {
  // Another instance owns the DB and tray; it is told to show its window via 'second-instance'.
  app.quit();
} else {
  app.on('second-instance', () => lifecycle.showWindow());
  app.whenReady().then(startShell, (err) => fail('Radar failed to start', err));

  // Stay alive in the tray when no window is open.
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => lifecycle.handleBeforeQuit());
  app.on('will-quit', () => {
    void session?.scheduler.stop();
    tray?.destroy();
    session?.database.close();
  });
}
