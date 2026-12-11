/**
 * File: apps/desktop/src/updater.ts
 * Purpose: Keeps the installed Kite desktop app up to date (Day 6 Stage 3; ADR-0028): checks
 *          the public releases-only repository on start and every 6 hours, downloads a new
 *          version in the background, and asks the user to restart, but never during a live
 *          call (the page says when one is live through window.kiteDesktop.setCallActive()).
 *          If the user chooses Later, the update is installed when Kite quits. 1.7.2 (ADR-0106): never
 *          while a Drive upload is left either: the question waits until the queue is done, and an app
 *          finishing its uploads after the user exited installs the update when it quits by itself.
 *          1.8.0 (ADR-0109): macOS reads its own channel (mac-latest, set in electron-builder.yml), and a
 *          local test feed can be set for the real-Mac update test (testUpdateFeed()); only addresses on
 *          this computer are accepted. Squirrel.Mac installs only a build signed with our certificate.
 *          Mac 1.8.1 / Windows 1.7.5: "Check for Updates…" (checkNow(), manualCheckReply()) checks at once and says
 *          "You're up to date", or downloads and then asks Restart now / Later under the same rules.
 *          Mac 1.8.2 / Windows 1.7.6 (ADR-0131): the restart question is never shown on its own any more
 *          (it used to pop up the moment a call ended, while the meeting may still be shared, and a message
 *          box is not covered by screen-share protection). A downloaded update is installed when the user
 *          quits Paramount AI; "Check for Updates…" still offers Restart now / Later, because the user asked.
 *          ADR-0185 (P-06, P-02): every updater event goes to the shell log (checking, available, not available,
 *          download milestones, downloaded, errors by name and code, and each install-or-wait decision); the
 *          tray (Windows) and the menu bar item (Mac) offer "Restart to update" once an update is downloaded
 *          (restartToUpdate(), refused during a call or Drive uploads); and a check also runs when the computer
 *          wakes and when a window gets focus, at most once every AUTO_CHECK_GAP_MS (checkSoon()).
 *          ADR-0186 (Windows 1.7.25 / Mac 1.8.22): the updater keeps a state for the page's in-app update notice
 *          (nextUpdateStatus(): idle, checking, up to date, downloading with percent, ready with version, error
 *          with a short code), the page can check (checkFromPage()) and restart into the update (restartToUpdate,
 *          same guard), and on a Mac closing the home panel quits so a staged update installs
 *          (closeAppliesUpdate(), installOnClose()): with no Dock icon and no menu bar item, a Mac app whose
 *          window closed otherwise ran on unseen and never installed anything.
 * Used by: src/main.ts (installed builds only)
 * Depends on: electron (app, dialog, ipcMain), electron-updater (autoUpdater; the feed is the
 *             "publish" setting in electron-builder.yml, written into the installed app),
 *             src/channels.ts, src/hotkeys.ts (isKiteSender)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §10 (installation); ADR-0028, ADR-0185
 *
 * Logs only versions, codes and outcomes. No token: the releases repository is public.
 */
import type { DesktopUpdateState } from '@kite/shared';
import {
  app,
  autoUpdater as nativeUpdater,
  dialog,
  type BrowserWindow,
  type IpcMain,
} from 'electron';
// A named import: once esbuild bundles this CommonJS package, it has no default export (a
// default import was undefined in the installed app, Day 6 update test).
import { autoUpdater } from 'electron-updater';
import { CALL_ACTIVE_CHANNEL } from './channels';
import { isKiteSender } from './hotkeys';

/** How often to check for a new version, ms (6 hours). */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * ADR-0185: the least time between two automatic checks started by the computer waking or a window getting
 * focus, ms (30 minutes). Focus changes many times an hour; the feed needs no more.
 */
export const AUTO_CHECK_GAP_MS = 30 * 60 * 1000;

/** ADR-0185: the download progress written to the log (percent), once each per version. */
export const PROGRESS_MILESTONES = [25, 50, 75, 100] as const;

/** ADR-0185: what started a check, for the log. ADR-0186: 'page' is the home panel's Check for updates. */
export type CheckTrigger = 'start' | 'interval' | 'resume' | 'focus' | 'manual' | 'page';

/** ADR-0185: the shell log's write function (src/shellLog.ts ShellLog.log). */
export type UpdateLog = (
  event: string,
  fields?: Record<string, string | number | boolean | null>,
) => void;

/**
 * ADR-0185: the name and code of an updater error for the log (electron-updater sets codes such as
 * ERR_UPDATER_LATEST_VERSION_NOT_FOUND; network errors carry Node's codes). Never the message, which can hold
 * addresses and paths.
 *
 * @param error What the updater reported.
 * @returns Its name and code (null when it has none).
 * Called from: startUpdater() (the 'error' event, failed checks); tests
 */
export function errorFields(error: unknown): { name: string; code: string | null } {
  if (!(error instanceof Error)) return { name: 'unknown', code: null };
  const code = (error as Error & { code?: unknown }).code;
  return {
    name: error.name.slice(0, 64),
    code: typeof code === 'string' ? code.slice(0, 64) : null,
  };
}

/**
 * ADR-0185: the progress milestones a download has newly passed.
 *
 * @param percent The download's progress, 0 to 100.
 * @param logged  The milestones already written for this version (updated in place).
 * @returns The milestones to write now, lowest first.
 * Called from: startUpdater() ('download-progress'); tests
 */
export function newMilestones(percent: number, logged: Set<number>): number[] {
  const passed = PROGRESS_MILESTONES.filter((step) => percent >= step && !logged.has(step));
  for (const step of passed) logged.add(step);
  return passed;
}

/**
 * 1.8.0 (ADR-0109 §5): the file in the app's data folder that points the updater at a test feed on this
 * computer, for the real-Mac update test (docs/testing/mac-release-test.md). A file, not only a variable:
 * on macOS an app started from Terminal has its permissions counted against Terminal, which would spoil a
 * test of whether the app's own permissions survive an update. Outside the signed app, so writing it never
 * changes the app's signature.
 */
export const TEST_FEED_FILE = 'test-update-feed.txt';

/** The hosts a test feed may use: this computer only, so it can never point an installed app elsewhere. */
const TEST_FEED_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * The local test feed to use instead of the release channel, when one is set and is on this computer.
 *
 * @param fromEnv  KITE_TEST_UPDATE_FEED, if set.
 * @param fromFile The text of TEST_FEED_FILE, or null when there is none.
 * @returns The feed's address, or null (no test feed, or one that is not http:// on this computer).
 * Called from: start() in main.ts; tests
 */
export function testUpdateFeed(
  fromEnv: string | undefined,
  fromFile: string | null,
): string | null {
  const value = (fromEnv ?? fromFile ?? '').trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' || !TEST_FEED_HOSTS.has(url.hostname)) return null;
  if (url.username || url.password) return null;
  return url.toString();
}

/** What the updater knows when deciding whether to ask the user to restart. */
export interface UpdateState {
  /** A new version has been downloaded and is ready to install. */
  downloaded: boolean;
  /** A live call is going on in the page. */
  callActive: boolean;
  /** The user has already been asked about this version (and chose Later). */
  asked: boolean;
  /** 1.7.2 (ADR-0106): Drive uploads are left on this computer (or the app runs on to finish them). */
  uploading?: boolean;
}

/**
 * Whether to ask the user to restart now.
 *
 * @param state See UpdateState.
 * @returns 'ask' to show the restart question; 'wait' while a call is live or Drive uploads are left
 *          (ask when they end); 'none' when there is nothing to ask.
 * Called from: startUpdater() ("Check for Updates…" only, ADR-0131; and the update test's hook); tests
 */
export function nextUpdateStep(state: UpdateState): 'ask' | 'wait' | 'none' {
  if (!state.downloaded || state.asked) return 'none';
  return state.callActive || state.uploading ? 'wait' : 'ask';
}

/**
 * ADR-0186: the updater's own state for the page's update notice (DesktopUpdateState without `running` and
 * `busy`, which main.ts adds).
 */
export type UpdateStatus = Pick<DesktopUpdateState, 'phase' | 'version' | 'percent' | 'error'>;

/** ADR-0186: the state before anything was checked in this run. */
export const IDLE_STATUS: UpdateStatus = {
  phase: 'idle',
  version: null,
  percent: null,
  error: null,
};

/** ADR-0186: what moves the update state on (one updater event, or a check that this copy cannot do). */
export interface UpdateEvent {
  /** What happened: a check started, a newer version was found, download progress, downloaded, nothing newer,
   * a failure, or this copy does not update itself. */
  type:
    | 'checking'
    | 'available'
    | 'progress'
    | 'downloaded'
    | 'not-available'
    | 'error'
    | 'unavailable';
  /** The newer version ('available', 'downloaded'). */
  version?: string;
  /** The download's progress, 0 to 100 ('progress'). */
  percent?: number;
  /** A short error code ('error'). */
  code?: string;
}

/**
 * ADR-0186: the update state after one event. A downloaded update stays `ready` until it is installed (a later
 * check or a failed check never hides it); a check while downloading keeps the download's progress.
 *
 * @param prev  The state before.
 * @param event What happened.
 * @returns The state after (the same object when nothing changed).
 * Called from: startUpdater(); tests
 */
export function nextUpdateStatus(prev: UpdateStatus, event: UpdateEvent): UpdateStatus {
  if (prev.phase === 'ready' && event.type !== 'downloaded') return prev;
  switch (event.type) {
    case 'checking':
      return prev.phase === 'downloading' ? prev : { ...IDLE_STATUS, phase: 'checking' };
    case 'available':
      if (prev.phase === 'downloading' && prev.version === event.version) return prev;
      return { phase: 'downloading', version: event.version ?? null, percent: 0, error: null };
    case 'progress': {
      if (prev.phase !== 'downloading') return prev;
      // Whole percents only: the page is told at most a hundred times per download.
      const percent = Math.max(0, Math.min(100, Math.floor(event.percent ?? 0)));
      return percent === prev.percent ? prev : { ...prev, percent };
    }
    case 'downloaded':
      return { phase: 'ready', version: event.version ?? null, percent: null, error: null };
    case 'not-available':
      return prev.phase === 'downloading' ? prev : { ...IDLE_STATUS, phase: 'up-to-date' };
    case 'error':
      return {
        phase: 'error',
        version: prev.version,
        percent: null,
        error: (event.code ?? 'unknown').slice(0, 64),
      };
    case 'unavailable':
      // Only a check that is still the latest news says so (a later event already said more).
      return prev.phase === 'idle' || prev.phase === 'checking'
        ? { ...IDLE_STATUS, phase: 'unavailable' }
        : prev;
  }
}

/**
 * ADR-0186: the state the page sees.
 *
 * @param status  The updater's state.
 * @param running The version running now.
 * @param busy    What holds a restart back (a live call, Drive uploads) or null.
 * @returns The page's copy (plain values only).
 * Called from: main.ts (the update channels and broadcasts); tests
 */
export function pageUpdateState(
  status: UpdateStatus,
  running: string,
  busy: DesktopUpdateState['busy'],
): DesktopUpdateState {
  return { ...status, running, busy };
}

/**
 * ADR-0186: whether closing the home panel should quit the app so a downloaded update installs. Only on a Mac:
 * there the app has no Dock icon and no menu bar item, and closing the last window does not quit it (Windows
 * quits when its last window closes, which installs the update already). Never during a call or Drive uploads,
 * never while another window is on screen, and only once macOS's updater has the update ready to install.
 *
 * @param input.platform     process.platform.
 * @param input.staged       The update is downloaded and ready to install (Updater.isStaged()).
 * @param input.busy         A call is live or Drive uploads are left.
 * @param input.quitting     The app is already quitting.
 * @param input.othersOpen   Another Paramount AI window is still open and shown (the call window, the player).
 * @returns True to quit and install now (without reopening).
 * Called from: the home panel's 'closed' event in main.ts; tests
 */
export function closeAppliesUpdate(input: {
  /** process.platform. */
  platform: NodeJS.Platform;
  /** The update is ready to install. */
  staged: boolean;
  /** A call or Drive uploads hold it back. */
  busy: boolean;
  /** The app is quitting already. */
  quitting: boolean;
  /** Another window is still shown. */
  othersOpen: boolean;
}): boolean {
  return (
    input.platform === 'darwin' &&
    input.staged &&
    !input.busy &&
    !input.quitting &&
    !input.othersOpen
  );
}

/** What startUpdater() needs from main.ts. */
export interface UpdaterOptions {
  /** Electron's ipcMain. */
  ipcMain: IpcMain;
  /** The Kite origin (only the Kite page may say a call is live). */
  allowedOrigin: string;
  /** The main window, for the restart question (null when closed). */
  getWindow: () => BrowserWindow | null;
  /**
   * 1.7.2 (ADR-0106): true while Drive uploads are left or the app runs on in the background to finish
   * them; a restart then waits.
   */
  uploadsBusy?: () => boolean;
  /** 1.8.0 (ADR-0109): a local test feed (testUpdateFeed()), or null for the release channel. */
  testFeed?: string | null;
  /** ADR-0185: the shell log (every updater event and decision); absent in some tests. */
  log?: UpdateLog;
  /**
   * ADR-0185: called when a downloaded update becomes ready (true), so the tray can offer "Restart to update".
   */
  onReadyChange?: (ready: boolean) => void;
  /** The clock, ms (tests pass a fake; default Date.now). */
  now?: () => number;
  /**
   * ADR-0185: whether a call is live, from main.ts (which also ends a call whose page crashed, and such a page
   * never reports the end). Absent: the page's own reports (CALL_ACTIVE_CHANNEL) are used.
   */
  isCallActive?: () => boolean;
  /** ADR-0186: called with each new update state (the page's notice and the tray follow it). */
  onStatus?: (status: UpdateStatus) => void;
  /** ADR-0186: process.platform (tests pass their own; default process.platform). */
  platform?: NodeJS.Platform;
}

/** What startUpdater() gives main.ts. */
export interface Updater {
  /**
   * Mac 1.8.1 / Windows 1.7.5: "Check for Updates…" (the Mac app menu, the tray): checks now and says what it
   * found. A downloaded update gets the Restart now / Later question, never during a call or while Drive
   * uploads are left (it then says it installs at the next quit; ADR-0131).
   *
   * @returns What the check found (the message shown is manualCheckReply() of it).
   */
  checkNow(): Promise<ManualCheckOutcome>;
  /**
   * The newer version the last check found (downloading or downloaded), for the manual check's message.
   *
   * @returns Its version, or null when none was found.
   */
  foundVersion(): string | null;
  /**
   * ADR-0185: true once an update has been downloaded (installed at the next quit, or now by "Restart to update").
   *
   * @returns Whether one is ready.
   */
  isReady(): boolean;
  /**
   * ADR-0185: "Restart to update" (the tray, the menu bar item): installs the downloaded update now, unless a call
   * is live or Drive uploads are left (the existing guard). Logs the decision.
   *
   * @param via What asked ('tray'), for the log.
   * @returns 'installing', 'waiting' (a call or uploads), or 'none' (nothing downloaded).
   */
  restartToUpdate(via: string): 'installing' | 'waiting' | 'none';
  /**
   * ADR-0185: a check now, when the last one started at least AUTO_CHECK_GAP_MS ago and none is running.
   *
   * @param trigger 'resume' (the computer woke) or 'focus' (a window got focus).
   * @returns True when a check was started.
   */
  checkSoon(trigger: 'resume' | 'focus'): boolean;
  /**
   * ADR-0186: the update state now, for the page's notice.
   *
   * @returns See UpdateStatus.
   */
  status(): UpdateStatus;
  /**
   * ADR-0186: "Check for updates" in the page: checks now (no message box; the page shows the state). With an
   * update already downloaded it checks nothing and the state stays `ready`.
   *
   * @returns Resolves once the check has answered (or failed).
   */
  checkFromPage(): Promise<void>;
  /**
   * ADR-0186: true once the update can be installed by quitting: downloaded on Windows; on a Mac, also handed to
   * macOS's updater (Squirrel.Mac), which installs it when the app quits.
   *
   * @returns Whether it is staged.
   */
  isStaged(): boolean;
  /**
   * ADR-0186: quits so the downloaded update installs, without reopening the app (the home panel was closed on a
   * Mac; closeAppliesUpdate() decided). Refused, and logged, during a call or Drive uploads.
   *
   * @param via What asked, for the log.
   * @returns True when the app is quitting to install.
   */
  installOnClose(via: string): boolean;
}

/**
 * What "Check for Updates…" found (Mac 1.8.1 / Windows 1.7.5).
 * - `up-to-date`: this is the newest version.
 * - `downloading`: a newer version is downloading; it is installed at the next quit (ADR-0131: no question).
 * - `ready`: a newer version is downloaded; the Restart now / Later question is shown instead of a message.
 * - `ready-later`: downloaded, but a call or Drive uploads are on: installed at the next quit, or asked at
 *   the next "Check for Updates…" (ADR-0131: nothing asks on its own when they end).
 * - `failed`: the check could not reach the release feed (offline, GitHub down).
 * - `unavailable`: this app does not update itself (a development run, or a Microsoft Store install).
 */
export type ManualCheckOutcome =
  'up-to-date' | 'downloading' | 'ready' | 'ready-later' | 'failed' | 'unavailable';

/** A message box's text for a manual check. */
export interface ManualCheckReply {
  /** The bold first line. */
  message: string;
  /** The line under it. */
  detail: string;
}

/**
 * The message "Check for Updates…" shows for an outcome (Mac 1.8.1 / Windows 1.7.5).
 *
 * @param outcome  What the check found.
 * @param versions The running version, and the newer one when there is one.
 * @returns The message, or null for `ready` (the Restart now / Later question is shown instead).
 * Called from: showManualCheck() in main.ts; tests
 */
export function manualCheckReply(
  outcome: ManualCheckOutcome,
  versions: { current: string; next?: string | null },
): ManualCheckReply | null {
  const next = versions.next ? ` ${versions.next}` : '';
  switch (outcome) {
    case 'ready':
      return null;
    case 'up-to-date':
      return {
        message: "You're up to date",
        detail: `Paramount AI ${versions.current} is the newest version.`,
      };
    case 'downloading':
      return {
        message: `Downloading Paramount AI${next}`,
        detail:
          'It downloads in the background and is installed the next time you quit Paramount AI. To restart into it sooner, choose Check for Updates… again after your call.',
      };
    case 'ready-later':
      return {
        message: `Paramount AI${next} is ready`,
        detail:
          'It is installed the next time you quit Paramount AI. To restart into it sooner, choose Check for Updates… again once your call and any Drive uploads have finished.',
      };
    case 'failed':
      return {
        message: 'Could not check for updates',
        detail: 'Check your internet connection and try again.',
      };
    case 'unavailable':
      return {
        message: 'Updates are not checked here',
        detail:
          'This copy of Paramount AI does not update itself (a test run, or the Microsoft Store keeps it up to date).',
      };
  }
}

/**
 * Starts checking for updates (installed builds only; see main.ts).
 *
 * Test hook: KITE_TEST_UPDATE_ACCEPT=1 restarts into a downloaded update without asking (the
 * update test on Day 6 runs without anyone to click).
 *
 * @param options See UpdaterOptions.
 * @returns The hook main.ts calls when the Drive uploads are done.
 * Called from: main.ts (after the main window opens)
 */
export function startUpdater(options: UpdaterOptions): Updater {
  const state: UpdateState = { downloaded: false, callActive: false, asked: false };
  const now = options.now ?? Date.now;
  const platform = options.platform ?? process.platform;
  // ADR-0186: the state the page's update notice shows, and whether macOS's updater has the update staged.
  let status: UpdateStatus = IDLE_STATUS;
  let staged = false;
  /**
   * ADR-0186: moves the state on and tells main.ts when it changed.
   *
   * @param event What happened.
   */
  const move = (event: UpdateEvent) => {
    const next = nextUpdateStatus(status, event);
    if (next === status) return;
    status = next;
    options.onStatus?.(status);
  };
  /**
   * ADR-0185: writes one updater event to the shell log (versions, codes and flags only).
   *
   * @param event  The event's name.
   * @param fields Its fields.
   * @returns Nothing.
   */
  const log: UpdateLog = (event, fields) => options.log?.(event, fields);
  /**
   * ADR-0185: what holds a restart back, for the log.
   *
   * @returns The call and upload flags.
   */
  const busy = () => ({ callActive: state.callActive, uploading: state.uploading ?? false });
  /** Reads what holds a restart back now: Drive uploads, and the call when main.ts says (ADR-0185). */
  const refresh = () => {
    state.uploading = options.uploadsBusy?.() ?? false;
    if (options.isCallActive) state.callActive = options.isCallActive();
  };
  autoUpdater.autoDownload = true;
  // "Later": the downloaded version is installed when Kite quits.
  autoUpdater.autoInstallOnAppQuit = true;
  // electron-updater logs to the console by default; Kite logs versions only (below).
  autoUpdater.logger = null;
  if (options.testFeed) {
    // The real-Mac update test only (ADR-0109 §5): the same checks as the release channel (SHA-512 from the
    // feed's update file; on macOS Squirrel.Mac's signature check), from a server on this computer.
    autoUpdater.setFeedURL({
      provider: 'generic',
      url: options.testFeed,
      useMultipleRangeRequest: false,
    });
    console.log('[kite] update feed: local test feed');
  }

  /**
   * Asks Restart now / Later when the state allows it. ADR-0131: only "Check for Updates…" calls it (the
   * user asked); nothing asks on its own after a download, a call or the Drive uploads.
   */
  const ask = () => {
    refresh();
    const step = nextUpdateStep(state);
    if (step === 'wait')
      log('update-decision', { decision: 'wait', via: 'manual-check', ...busy() });
    if (step !== 'ask') return;
    state.asked = true;
    const window = options.getWindow();
    const question = {
      type: 'info' as const,
      title: 'Paramount AI update',
      message: 'A new version of Paramount AI is ready.',
      detail:
        'Restart Paramount AI now to use it, or choose Later and it is installed when you quit Paramount AI.',
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    };
    void (window ? dialog.showMessageBox(window, question) : dialog.showMessageBox(question)).then(
      ({ response }) => {
        if (response !== 0) {
          log('update-decision', { decision: 'install-on-quit', via: 'manual-check-later' });
          return;
        }
        // 1.7.2 (ADR-0106): an upload that started while the question was open goes first; the
        // question comes back when the queue is done.
        if (options.uploadsBusy?.()) {
          state.asked = false;
          log('update-decision', { decision: 'wait', via: 'manual-check', ...busy() });
          return;
        }
        log('update-decision', { decision: 'install', via: 'manual-check' });
        autoUpdater.quitAndInstall(true, true);
      },
    );
  };

  options.ipcMain.on(CALL_ACTIVE_CHANNEL, (event, active: unknown) => {
    if (!isKiteSender(event, options.allowedOrigin)) return;
    // ADR-0131: remembered for "Check for Updates…" only. A call ending asks nothing: the meeting may still
    // be shared, and a message box would be seen by everyone.
    state.callActive = active === true;
  });
  // ADR-0185: the download's milestones already logged, for the version being downloaded.
  let milestones = new Set<number>();
  autoUpdater.on('update-not-available', (info) => {
    log('update-not-available', { version: info.version, running: app.getVersion() });
    move({ type: 'not-available' });
  });
  autoUpdater.on('download-progress', (progress) => {
    move({ type: 'progress', percent: progress.percent });
    for (const percent of newMilestones(progress.percent, milestones)) {
      log('update-download-progress', { percent });
    }
  });
  autoUpdater.on('update-downloaded', (info) => {
    console.log(`[kite] update ${info.version} downloaded (running ${app.getVersion()})`);
    const wasReady = state.downloaded;
    state.downloaded = true;
    state.asked = false;
    // Windows installs from the downloaded file at quit; a Mac waits for macOS's updater to stage it (below).
    if (platform !== 'darwin') staged = true;
    move({ type: 'downloaded', version: info.version });
    // The update test (Day 6) has no one to click: it restarts at once, outside a call and uploads.
    refresh();
    log('update-downloaded', { version: info.version, running: app.getVersion() });
    if (process.env.KITE_TEST_UPDATE_ACCEPT === '1' && nextUpdateStep(state) === 'ask') {
      log('update-decision', { decision: 'install', via: 'test-hook' });
      autoUpdater.quitAndInstall(true, true);
      return;
    }
    // ADR-0131: otherwise nothing pops up; it is installed when the user quits (autoInstallOnAppQuit), or now
    // from the tray's "Restart to update" (ADR-0185).
    log('update-decision', { decision: 'install-on-quit', via: 'downloaded', ...busy() });
    if (!wasReady) options.onReadyChange?.(true);
  });
  autoUpdater.on('error', (error) => {
    // Offline or the feed unreachable: try again at the next check.
    console.warn(`[kite] update check failed: ${error.name}`);
    const fields = errorFields(error);
    log('update-error', fields);
    move({ type: 'error', code: fields.code ?? fields.name });
  });
  // ADR-0186: on a Mac, electron-updater hands the downloaded zip to Squirrel.Mac, which fetches it again from a
  // server on this computer and stages it; only then does quitting install it. Its own 'update-downloaded' says so.
  if (platform === 'darwin') {
    nativeUpdater.on('update-downloaded', () => {
      if (staged) return;
      staged = true;
      log('update-staged', { running: app.getVersion() });
    });
  }

  // Mac 1.8.1 / Windows 1.7.5: the version a check found and is downloading (for "Check for Updates…").
  let found: string | null = null;
  autoUpdater.on('update-available', (info) => {
    if (found !== info.version) milestones = new Set();
    found = info.version;
    log('update-available', { version: info.version, running: app.getVersion() });
    move({ type: 'available', version: info.version });
  });

  // ADR-0185: when the last check started, and whether one is running (checkSoon()'s rate limit).
  let lastCheckAt = 0;
  let checking = false;
  /**
   * Starts a check and logs it. A failure is logged by the 'error' event; it is tried again later.
   *
   * @param trigger What started it.
   * @returns Resolves when the check has answered or failed (ADR-0186: the page's check waits for it).
   */
  const check = (trigger: CheckTrigger) => {
    lastCheckAt = now();
    checking = true;
    log('update-checking', { trigger });
    move({ type: 'checking' });
    const running = autoUpdater
      .checkForUpdates()
      .then((result) => {
        // No result: this copy does not update itself (electron-updater's own rule for a development run).
        if (!result) move({ type: 'unavailable' });
      })
      .catch(() => undefined)
      .finally(() => {
        checking = false;
      });
    return running;
  };
  check('start');
  setInterval(() => check('interval'), CHECK_EVERY_MS);

  /**
   * "Check for Updates…": checks now (see Updater.checkNow).
   *
   * @returns What it found.
   */
  const checkNow = async (): Promise<ManualCheckOutcome> => {
    if (state.downloaded) {
      // Asked before and the user chose Later: a manual check asks again (outside a call and uploads).
      state.asked = false;
      refresh();
      if (nextUpdateStep(state) === 'wait') return 'ready-later';
      ask();
      return 'ready';
    }
    lastCheckAt = now();
    log('update-checking', { trigger: 'manual' });
    try {
      const result = await autoUpdater.checkForUpdates();
      if (!result) return 'unavailable';
      if (!result.isUpdateAvailable) return 'up-to-date';
      found = result.updateInfo.version;
      // autoDownload is on, so the download has started; 'update-downloaded' asks as usual.
      return 'downloading';
    } catch {
      // The 'error' event has written the name and code.
      return 'failed';
    }
  };

  /**
   * ADR-0185: "Restart to update" (see Updater.restartToUpdate).
   *
   * @param via What asked, for the log.
   * @returns What happened.
   */
  const restartToUpdate = (via: string): 'installing' | 'waiting' | 'none' => {
    if (!state.downloaded) return 'none';
    refresh();
    // The existing guard: never during a call or while Drive uploads are left.
    if (state.callActive || state.uploading) {
      log('update-decision', { decision: 'wait', via, ...busy() });
      return 'waiting';
    }
    log('update-decision', { decision: 'install', via });
    // ADR-0186: reopen afterwards (installOnClose() is the only path that turns this off, and it quits).
    autoUpdater.autoRunAppAfterInstall = true;
    autoUpdater.quitAndInstall(true, true);
    return 'installing';
  };

  /**
   * ADR-0185: a rate-limited check (see Updater.checkSoon).
   *
   * @param trigger What asked.
   * @returns True when a check started.
   */
  const checkSoon = (trigger: 'resume' | 'focus'): boolean => {
    if (checking || now() - lastCheckAt < AUTO_CHECK_GAP_MS) return false;
    check(trigger);
    return true;
  };

  /**
   * ADR-0186: the page's "Check for updates" (see Updater.checkFromPage).
   *
   * @returns Resolves when the check has answered.
   */
  const checkFromPage = async (): Promise<void> => {
    if (state.downloaded) return;
    await check('page');
  };

  /**
   * ADR-0186: quit to install, without reopening (see Updater.installOnClose).
   *
   * @param via What asked, for the log.
   * @returns True when quitting to install.
   */
  const installOnClose = (via: string): boolean => {
    if (!state.downloaded || !staged) return false;
    refresh();
    if (state.callActive || state.uploading) {
      log('update-decision', { decision: 'wait', via, ...busy() });
      return false;
    }
    log('update-decision', { decision: 'install-on-close', via });
    // Quit without starting the app again: the user closed its window. (On a Mac, electron-updater then quits
    // and Squirrel.Mac installs; on Windows the installer runs silently.)
    autoUpdater.autoRunAppAfterInstall = false;
    autoUpdater.quitAndInstall(true, false);
    return true;
  };

  return {
    checkNow,
    foundVersion: () => found,
    isReady: () => state.downloaded,
    restartToUpdate,
    checkSoon,
    status: () => status,
    checkFromPage,
    isStaged: () => staged,
    installOnClose,
  };
}
