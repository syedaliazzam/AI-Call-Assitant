/**
 * Tests for apps/desktop/src/updater.ts (Day 6 Stage 3): nextUpdateStep() asks to restart only
 * when an update has downloaded, no call is live and the user has not been asked yet; during a
 * call it waits. 1.7.2 (ADR-0106): it also waits while Drive uploads are left. 1.8.0 (ADR-0109):
 * testUpdateFeed() accepts only an http:// feed on this computer, and startUpdater() uses it.
 * Mac 1.8.1 / Windows 1.7.5: "Check for Updates…" (checkNow()) says up to date, downloading, failed or not available
 * here; a downloaded update asks again, but waits while a call is on; manualCheckReply() has the words.
 * Mac 1.8.2 / Windows 1.7.6 (ADR-0131): nothing asks on its own (not after a download, not when a call ends);
 * only Check for Updates… shows the Restart now / Later question. ADR-0185 (P-06, P-02): every updater event
 * goes to the log (checking with its trigger, available, not available, progress milestones once each, downloaded,
 * errors by name and code, each install-or-wait decision); "Restart to update" installs only outside a call and
 * Drive uploads (main.ts's view of the call wins); checks on wake and focus are rate-limited to one per 30 minutes.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getVersion: () => '1.8.0' }, dialog: dialogs }));
const updater = vi.hoisted(() => ({
  setFeedURL: vi.fn(),
  on: vi.fn(),
  quitAndInstall: vi.fn(),
  checkForUpdates: vi.fn((): Promise<unknown> => Promise.resolve(null)),
}));
const dialogs = vi.hoisted(() => ({
  showMessageBox: vi.fn(() => Promise.resolve({ response: 1 })),
}));
vi.mock('electron-updater', () => ({ autoUpdater: updater }));

const {
  AUTO_CHECK_GAP_MS,
  CHECK_EVERY_MS,
  errorFields,
  manualCheckReply,
  newMilestones,
  nextUpdateStep,
  startUpdater,
  testUpdateFeed,
} = await import('../../src/updater');

describe('testUpdateFeed (ADR-0109)', () => {
  it('accepts an http feed on this computer, from the variable or the file', () => {
    expect(testUpdateFeed('http://127.0.0.1:8765', null)).toBe('http://127.0.0.1:8765/');
    expect(testUpdateFeed(undefined, ' http://localhost:8765/feed \n')).toBe(
      'http://localhost:8765/feed',
    );
  });

  it('refuses anything else: no feed, another host, https, credentials, nonsense', () => {
    expect(testUpdateFeed(undefined, null)).toBeNull();
    expect(testUpdateFeed('', '  ')).toBeNull();
    expect(testUpdateFeed('http://example.com/feed', null)).toBeNull();
    expect(testUpdateFeed('http://127.0.0.1.example.com/', null)).toBeNull();
    expect(testUpdateFeed('https://127.0.0.1:8765', null)).toBeNull();
    expect(testUpdateFeed('http://user:secret@127.0.0.1:8765', null)).toBeNull();
    expect(testUpdateFeed('file:///tmp/feed', null)).toBeNull();
    expect(testUpdateFeed('not a url', null)).toBeNull();
  });

  it('the variable wins over the file', () => {
    expect(testUpdateFeed('http://example.com', 'http://127.0.0.1:1')).toBeNull();
  });
});

describe('startUpdater test feed (ADR-0109)', () => {
  /**
   * The options startUpdater needs, with a fake ipcMain.
   *
   * @param testFeed The test feed to pass, or null.
   * @returns The options.
   */
  const options = (testFeed: string | null) => ({
    ipcMain: { on: vi.fn() } as never,
    allowedOrigin: 'https://kite.example',
    getWindow: () => null,
    testFeed,
  });

  it('points the updater at the test feed only when one is given', () => {
    vi.useFakeTimers();
    startUpdater(options(null));
    expect(updater.setFeedURL).not.toHaveBeenCalled();
    startUpdater(options('http://127.0.0.1:8765/'));
    expect(updater.setFeedURL).toHaveBeenCalledWith({
      provider: 'generic',
      url: 'http://127.0.0.1:8765/',
      useMultipleRangeRequest: false,
    });
    vi.useRealTimers();
  });
});

describe('nextUpdateStep', () => {
  it('asks only after a download, outside a call, once', () => {
    expect(nextUpdateStep({ downloaded: false, callActive: false, asked: false })).toBe('none');
    expect(nextUpdateStep({ downloaded: true, callActive: false, asked: false })).toBe('ask');
    expect(nextUpdateStep({ downloaded: true, callActive: false, asked: true })).toBe('none');
  });

  it('waits while a call is live', () => {
    expect(nextUpdateStep({ downloaded: true, callActive: true, asked: false })).toBe('wait');
  });

  it('1.7.2 (ADR-0106): waits while Drive uploads are left, and asks once they are done', () => {
    expect(
      nextUpdateStep({ downloaded: true, callActive: false, asked: false, uploading: true }),
    ).toBe('wait');
    expect(
      nextUpdateStep({ downloaded: true, callActive: false, asked: false, uploading: false }),
    ).toBe('ask');
  });

  it('checks every 6 hours', () => {
    expect(CHECK_EVERY_MS).toBe(21_600_000);
  });
});

describe('Check for Updates… (Mac 1.8.1 / Windows 1.7.5)', () => {
  /**
   * Starts an updater with fakes and returns it with its event handlers.
   *
   * @returns The updater, the handlers by event name, and the call-active IPC handler.
   */
  const start = () => {
    vi.useFakeTimers();
    updater.on.mockClear();
    const ipcOn = vi.fn();
    const started = startUpdater({
      ipcMain: { on: ipcOn } as never,
      allowedOrigin: 'https://kite.example',
      getWindow: () => null,
    });
    const handlers = new Map<string, (info: { version: string }) => void>(
      updater.on.mock.calls.map(([name, fn]) => [name as string, fn as never]),
    );
    const callActive = ipcOn.mock.calls[0]![1] as (event: unknown, on: boolean) => void;
    vi.useRealTimers();
    return { started, handlers, callActive };
  };

  it('says up to date, downloading (with the version), failed, or not available here', async () => {
    const { started } = start();
    updater.checkForUpdates.mockResolvedValueOnce({
      isUpdateAvailable: false,
      updateInfo: { version: '1.8.0' },
    });
    expect(await started.checkNow()).toBe('up-to-date');
    updater.checkForUpdates.mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: { version: '1.8.1' },
    });
    expect(await started.checkNow()).toBe('downloading');
    expect(started.foundVersion()).toBe('1.8.1');
    updater.checkForUpdates.mockRejectedValueOnce(new Error('offline'));
    expect(await started.checkNow()).toBe('failed');
    updater.checkForUpdates.mockResolvedValueOnce(null);
    expect(await started.checkNow()).toBe('unavailable');
  });

  it('ADR-0131: asks Restart now / Later only from Check for Updates…, never on its own or during a call', async () => {
    const { started, handlers, callActive } = start();
    const senderFrame = { url: 'https://kite.example/live/s1', parent: null };
    callActive({ senderFrame }, true);
    dialogs.showMessageBox.mockClear();
    handlers.get('update-downloaded')!({ version: '1.8.1' });
    expect(dialogs.showMessageBox).not.toHaveBeenCalled();
    expect(await started.checkNow()).toBe('ready-later');
    expect(dialogs.showMessageBox).not.toHaveBeenCalled();
    // The call ends: nothing pops up (the meeting may still be shared).
    callActive({ senderFrame }, false);
    expect(dialogs.showMessageBox).not.toHaveBeenCalled();
    // A second download outside a call asks nothing either.
    handlers.get('update-downloaded')!({ version: '1.8.2' });
    expect(dialogs.showMessageBox).not.toHaveBeenCalled();
    // Only the user's own Check for Updates… asks (Later is answered in this fake), and asks again next time.
    expect(await started.checkNow()).toBe('ready');
    expect(dialogs.showMessageBox).toHaveBeenCalledTimes(1);
    expect(await started.checkNow()).toBe('ready');
    expect(dialogs.showMessageBox).toHaveBeenCalledTimes(2);
    expect(updater.checkForUpdates).not.toHaveBeenCalledWith(expect.anything());
  });

  it('has the words for each outcome, and none for the restart question', () => {
    expect(manualCheckReply('up-to-date', { current: '1.8.1' })).toEqual({
      message: "You're up to date",
      detail: 'Paramount AI 1.8.1 is the newest version.',
    });
    expect(manualCheckReply('downloading', { current: '1.7.4', next: '1.7.5' })?.message).toBe(
      'Downloading Paramount AI 1.7.5',
    );
    expect(manualCheckReply('downloading', { current: '1.7.4' })?.detail).toMatch(
      /installed the next time you quit/,
    );
    expect(manualCheckReply('ready-later', { current: '1.8.0', next: '1.8.1' })?.detail).toMatch(
      /installed the next time you quit/,
    );
    expect(manualCheckReply('failed', { current: '1.8.1' })?.message).toBe(
      'Could not check for updates',
    );
    expect(manualCheckReply('unavailable', { current: '1.8.1' })?.message).toBe(
      'Updates are not checked here',
    );
    expect(manualCheckReply('ready', { current: '1.8.1' })).toBeNull();
  });
});

describe('ADR-0185: the update log, Restart to update and the rate-limited checks', () => {
  /**
   * Starts an updater with a log, a clock and main.ts's call state.
   *
   * @param busy What holds a restart back.
   * @returns The updater, its handlers, the log lines, the clock and the ready callback.
   */
  const start = (busy: { call: boolean; uploads: boolean }) => {
    vi.useFakeTimers();
    updater.on.mockClear();
    updater.checkForUpdates.mockClear();
    updater.quitAndInstall.mockClear();
    const lines: [string, unknown][] = [];
    let clock = 10_000_000;
    const onReadyChange = vi.fn();
    const started = startUpdater({
      ipcMain: { on: vi.fn() } as never,
      allowedOrigin: 'https://kite.example',
      getWindow: () => null,
      uploadsBusy: () => busy.uploads,
      isCallActive: () => busy.call,
      log: (event, fields) => void lines.push([event, fields]),
      onReadyChange,
      now: () => clock,
    });
    const handlers = new Map<string, (info: never) => void>(
      updater.on.mock.calls.map(([name, fn]) => [name as string, fn as never]),
    );
    vi.useRealTimers();
    return {
      started,
      handlers,
      lines,
      onReadyChange,
      advance: (ms: number) => {
        clock += ms;
      },
    };
  };

  it('logs checking, available, progress milestones once, downloaded and the decision', () => {
    const { handlers, lines, onReadyChange } = start({ call: false, uploads: false });
    expect(lines[0]).toEqual(['update-checking', { trigger: 'start' }]);
    handlers.get('update-available')!({ version: '1.8.20' } as never);
    for (const percent of [3, 26, 27, 60, 99.9, 100]) {
      handlers.get('download-progress')!({ percent } as never);
    }
    handlers.get('update-downloaded')!({ version: '1.8.20' } as never);
    handlers.get('update-not-available')!({ version: '1.8.20' } as never);
    handlers.get('error')!(
      Object.assign(new Error('https://x/y secret'), {
        code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
      }) as never,
    );
    expect(lines.slice(1)).toEqual([
      ['update-available', { version: '1.8.20', running: '1.8.0' }],
      ['update-download-progress', { percent: 25 }],
      ['update-download-progress', { percent: 50 }],
      ['update-download-progress', { percent: 75 }],
      ['update-download-progress', { percent: 100 }],
      ['update-downloaded', { version: '1.8.20', running: '1.8.0' }],
      [
        'update-decision',
        { decision: 'install-on-quit', via: 'downloaded', callActive: false, uploading: false },
      ],
      ['update-not-available', { version: '1.8.20', running: '1.8.0' }],
      ['update-error', { name: 'Error', code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }],
    ]);
    expect(JSON.stringify(lines)).not.toContain('secret');
    expect(onReadyChange).toHaveBeenCalledWith(true);
  });

  it('Restart to update: none before a download; waits during a call or uploads; installs otherwise', () => {
    const busy = { call: true, uploads: false };
    const { started, handlers, lines } = start(busy);
    expect(started.restartToUpdate('tray')).toBe('none');
    handlers.get('update-downloaded')!({ version: '1.8.20' } as never);
    expect(started.isReady()).toBe(true);
    expect(started.restartToUpdate('tray')).toBe('waiting');
    expect(lines.at(-1)).toEqual([
      'update-decision',
      { decision: 'wait', via: 'tray', callActive: true, uploading: false },
    ]);
    busy.call = false;
    busy.uploads = true;
    expect(started.restartToUpdate('tray')).toBe('waiting');
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    busy.uploads = false;
    expect(started.restartToUpdate('tray')).toBe('installing');
    expect(lines.at(-1)).toEqual(['update-decision', { decision: 'install', via: 'tray' }]);
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('checks on wake or focus at most once every 30 minutes', async () => {
    const { started, lines, advance } = start({ call: false, uploads: false });
    // The first check (on start) finishes before the next may begin.
    await new Promise((done) => setTimeout(done, 0));
    expect(started.checkSoon('focus')).toBe(false);
    advance(AUTO_CHECK_GAP_MS - 1);
    expect(started.checkSoon('resume')).toBe(false);
    advance(1);
    expect(started.checkSoon('resume')).toBe(true);
    expect(lines.at(-1)).toEqual(['update-checking', { trigger: 'resume' }]);
    expect(started.checkSoon('focus')).toBe(false);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('newMilestones and errorFields', () => {
    const seen = new Set<number>();
    expect(newMilestones(80, seen)).toEqual([25, 50, 75]);
    expect(newMilestones(80, seen)).toEqual([]);
    expect(errorFields('nope')).toEqual({ name: 'unknown', code: null });
  });
});
