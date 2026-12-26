import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHECK_EVERY_HOURS,
  createUpdates,
  FIRST_CHECK_AFTER_MS,
  type UpdaterLike,
} from '../src/main/updater';

class FakeUpdater extends EventEmitter implements UpdaterLike {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  checks = 0;
  fail = false;
  installed: unknown[] = [];
  checkForUpdates(): Promise<unknown> {
    this.checks++;
    return this.fail ? Promise.reject(new Error('offline')) : Promise.resolve(null);
  }
  quitAndInstall(...args: unknown[]): void {
    this.installed.push(args);
  }
}

describe('automatic updates', () => {
  let updater: FakeUpdater;
  let ready: string[];
  let errors: unknown[][];
  const log = { log: () => undefined, error: (...a: unknown[]) => void errors.push(a) };

  beforeEach(() => {
    vi.useFakeTimers();
    updater = new FakeUpdater();
    ready = [];
    errors = [];
  });
  afterEach(() => vi.useRealTimers());

  it('downloads by itself, installs on quit, and checks after start then every few hours', async () => {
    const u = createUpdates({ updater, onReady: (v) => ready.push(v), log });
    expect(updater).toMatchObject({ autoDownload: true, autoInstallOnAppQuit: true });
    u.start();
    expect(updater.checks).toBe(0);
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_AFTER_MS);
    expect(updater.checks).toBe(1);
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_HOURS * 3_600_000);
    expect(updater.checks).toBe(2);
    u.stop();
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_HOURS * 3_600_000);
    expect(updater.checks).toBe(2);
  });

  it('reports a downloaded version once, stops checking, and installs only when one waits', async () => {
    const u = createUpdates({ updater, onReady: (v) => ready.push(v), log });
    u.install();
    expect(updater.installed).toEqual([]);
    updater.emit('update-downloaded', { version: '0.1.2' });
    updater.emit('update-downloaded', { version: '0.1.2' });
    expect(ready).toEqual(['0.1.2']);
    expect(u.ready()).toBe('0.1.2');
    u.start();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_AFTER_MS);
    expect(updater.checks).toBe(0);
    u.install();
    expect(updater.installed).toEqual([[true, true]]); // silent, then Radar starts again
    u.stop();
  });

  it('logs a failed check and tries again at the next one', async () => {
    updater.fail = true;
    const u = createUpdates({ updater, onReady: (v) => ready.push(v), log });
    u.start();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_AFTER_MS);
    updater.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    expect(errors.map((e) => e[1])).toEqual(['offline', 'net::ERR_INTERNET_DISCONNECTED']);
    u.stop();
  });
});
