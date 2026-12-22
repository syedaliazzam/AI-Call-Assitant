/**
 * File: apps/desktop/src/main.ts
 * Purpose: Electron main process: starts one instance of the app, opens the home panel on KITE_URL
 *          (v1.1.0, ADR-0041), applies every security rule from src/security.ts, and wires the global
 *          shortcuts (src/hotkeys.ts, Day 4), screenshots (src/screenshot.ts), the compact live window
 *          (src/windows.ts) and screen-share protection on every window (src/protection.ts, ADR-0042).
 * Used by: Electron (package.json "main": dist/main.js, built by esbuild)
 * Depends on: electron, src/config.ts, src/security.ts, src/media.ts, src/hotkeys.ts,
 *             src/screenshot.ts, src/windows.ts, src/snapZones.ts, src/home.ts, src/protection.ts,
 *             src/store.ts, src/icon.ts, src/accurate/host.ts (accurate transcription, ADR-0034),
 *             src/recordings/host.ts (meeting recording and the player, 1.5.0, ADR-0068),
 *             src/drive/host.ts (Google Drive uploads and the saved notification, 1.6.0, ADR-0072),
 *             src/priority.ts (background priority and the call state on a closed window, 1.6.3, ADR-0077),
 *             src/drive/background.ts and src/tray.ts (uploads finish after the user exits, with the
 *             tray icon, 1.7.2, ADR-0106), src/macPermissions.ts (the macOS permissions, 1.8.0, ADR-0111),
 *             src/shellLog.ts (the shell's own log file, Mac 1.8.4 / Windows 1.7.7, ADR-0149),
 *             src/appUserModel.ts (the Windows app ID and the Start-menu repair, Windows 1.7.8, ADR-0150),
 *             src/crashGuard.ts (main-process errors and page crash recovery, ADR-0185), src/pageZoom.ts (every
 *             window stays at 100 %, ADR-0198), src/macMenu.ts and src/windowsMenu.ts (the application menus)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §7.3 (main.ts), §8.3; ADR-0185, ADR-0186
 *
 * The windows (v1.1.0): the home panel between calls; the main window for the dashboard, the wizard,
 * Settings and the call itself (it holds the audio and the speech engine, so it runs the call while
 * minimised); the overlay during a call; a side window for pages opened during a call, because
 * navigating the main window then would end the call; and the snap zones during a drag.
 *
 * 1.7.2 (ADR-0106): exiting with Drive uploads left closes every window but keeps the app running, with
 * its tray icon, until they are done; the home panel's page stays open, hidden, to run them.
 *
 * ADR-0149 (Mac 1.8.4, Windows 1.7.7): a small log file (codes and times only) records the start, the call's keys,
 * the call window navigating, pages crashing or hanging, sleep, wake, lock, unlock and quitting; the tray's "Show
 * log file" opens it. On a Mac the running apps known to take global keys are reported at call start.
 *
 * ADR-0185 (P-05, P-06, P-02): main-process errors are logged with no dialog; a crashed or failed page is loaded
 * again with backoff and a limit (a live call's crashed page is logged as a dropped call and its window closed);
 * every updater event is logged; the tray (Windows) and the menu bar item (Mac) offer "Check for Updates…" and,
 * once an update is downloaded, "Restart to update" (disabled during a call or Drive upload); the updater checks
 * again when the computer wakes and when a window gets focus (rate-limited).
 *
 * ADR-0186 (Windows 1.7.25, Mac 1.8.22): the update state reaches the page (the home panel's update notice:
 * Check for updates, Downloading N %, Update ready with Restart to update, disabled during a call or Drive upload);
 * on a Mac, closing the home panel with nothing else open and nothing live quits so a staged update installs.
 *
 * ADR-0150 (Windows 1.7.8): a development run uses its own AppUserModelID, and the installed app relabels a
 * Start-menu shortcut a development run left with its ID, so Windows shows "Paramount AI", not "Electron".
 *
 * ADR-0160 (Windows 1.7.9, Mac 1.8.5): while the home panel shows a session's Connect card, the call window is
 * opened ahead on that session's live page, not shown yet (src/callWindow.ts), so Connect does not wait for the page
 * and its speech model. It captures nothing and holds no keys; at Connect it becomes the main window, minimised in
 * the taskbar as before. It is closed when the card is left, with the panel, and after PREPARED_KEEP_MS.
 *
 * The desktop app is tray-only: its windows remain available and screen-share protected, but do not create
 * taskbar/Dock buttons. It does not try to evade monitoring or proctoring software (CLAUDE.md).
 */
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DESKTOP_PROTOCOL,
  RECORDING_SCHEME,
  askKiteHeldOutsideCalls,
  globalHotkeys,
  hotkeyAccelerator,
  isSessionId,
  keyAppsAmong,
  PAGES_WINDOW_PATH,
  parseDesktopLink,
  type DesktopLink,
  type DesktopUpdateState,
  type WindowControlAction,
} from '@kite/shared';
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  powerMonitor,
  protocol,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
  utilityProcess,
} from 'electron';
import { installAccurate, type WorkerProcess } from './accurate/host';
import { MODEL_FOLDER } from './accurate/model';
import {
  CALL_ACTIVE_CHANNEL,
  COMPASS_QUICK_CHANNEL,
  HOTKEY_CHANNEL,
  LINK_CODE_CHANNEL,
  OPEN_CALL_WINDOW_CHANNEL,
  OPEN_PAGES_CHANNEL,
  PREPARE_CALL_WINDOW_CHANNEL,
  RELEASE_CALL_WINDOW_CHANNEL,
  SIZE_PANEL_CHANNEL,
  SHELL_LOG_CHANNEL,
  UPDATE_CHECK_CHANNEL,
  UPDATE_RESTART_CHANNEL,
  UPDATE_STATE_CHANNEL,
  UPDATE_STATE_EVENT,
  WINDOW_CONTROL_CHANNEL,
} from './channels';
import { APP_NAME, loadConfig, pinnedDataFolder, type DesktopConfig } from './config';
import { appUserModelId, relabelDevShortcuts, type ShortcutRepairDeps } from './appUserModel';
import { linkFromArgv, routeDesktopLink, shouldRegisterProtocol } from './links';
import { createCallWindowPreparer, preparedPage, samePage } from './callWindow';
import { createHomeWindow, isPanelSize, type HomeWindow } from './home';
import {
  closeAppliesUpdate,
  IDLE_STATUS,
  manualCheckReply,
  pageUpdateState,
  startUpdater,
  TEST_FEED_FILE,
  testUpdateFeed,
  type Updater,
} from './updater';
import { installHotkeys, isKiteSender, type HotkeyController } from './hotkeys';
import { createShellLog, type ShellLog } from './shellLog';
import { createPageRecovery, installProcessGuards, pageKind } from './crashGuard';
import { installMacPermissions, logMacPermissions, type MacPermissionDeps } from './macPermissions';
import { appIconPath } from './icon';
import { endCallOnClose, runBelowNormal } from './priority';
import { createProtection, installProtection, type Protection } from './protection';
import { macMenuTemplate } from './macMenu';
import { windowsMenuTemplate } from './windowsMenu';
import { lockZoomEverywhere } from './pageZoom';
import { watchMouseRelease } from './mouseRelease';
import { hideByOpacity, installScreenshot } from './screenshot';
import { createSnapZones } from './snapZones';
import {
  BUNDLED_MODEL_FOLDER,
  installBundledModel,
  MODEL_SCHEME,
  VERIFIED_FILE,
} from './speechModel';
import { installRecordings, type FinaliseProcess, type RecordingsHost } from './recordings/host';
import { installDrive, type DriveHost } from './drive/host';
import { createBackgroundExit, type BackgroundExit, type BackgroundView } from './drive/background';
import { installTray, menuBarImage, trayIconFile, type AppTray } from './tray';
import { createStore } from './store';
import {
  createCompactWindows,
  installCompactWindows,
  overlayShortcut,
  type CompactWindows,
} from './windows';
import { allowSystemAudioLoopback } from './media';
import { allowOnlyOurPermissions, lockNavigation, secureWebPreferences } from './security';

/** The main window, or null before it is first needed and after it closes. */
let mainWindow: BrowserWindow | null = null;

/** The side window for pages opened during a call (v1.1.0), or null. */
let sideWindow: BrowserWindow | null = null;

/** 1.5.0 (ADR-0068): the recording player window, or null. */
let playerWindow: BrowserWindow | null = null;

/** 1.5.0 (ADR-0068): meeting recording (created when the app is ready). */
let recordings: RecordingsHost | null = null;

/** 1.6.0 (ADR-0072): Google Drive uploads of recordings and the "saved" notification. */
let drive: DriveHost | null = null;

/** The Kite URL, once loaded (the player opens on it). */
let kiteConfig: DesktopConfig | null = null;

/** The home panel (created when the app is ready; v1.1.0). */
let home: HomeWindow | null = null;

/** The compact live window (created when the app is ready). */
let compact: CompactWindows | null = null;

/** The global shortcuts (created when the app is ready). */
let hotkeys: HotkeyController | null = null;

/** ADR-0149: the shell's own log file (src/shellLog.ts), once the app is ready. */
let shellLog: ShellLog | null = null;

/**
 * ADR-0149 (Mac): the running apps known to take global shortcuts, by their process names (`ps`; names only).
 *
 * @returns Their names (keyAppsAmong()), or none when the list cannot be read.
 * Called from: installHotkeys (keyApps, on a Mac)
 */
function macKeyApps(): Promise<string[]> {
  return new Promise((resolve) => {
    execFile('ps', ['-A', '-o', 'comm='], { timeout: 2_000 }, (error, stdout) => {
      if (error) {
        resolve([]);
        return;
      }
      const names = stdout
        .split('\n')
        .map((line) => path.basename(line.trim()))
        .filter(Boolean);
      resolve(keyAppsAmong(names));
    });
  });
}

/**
 * Windows 1.7.8 (ADR-0150): the real file system and Electron's shortcut functions, for relabelDevShortcuts().
 *
 * @returns The dependencies: list a folder's file names, read a shortcut, change only its AppUserModelID.
 * Called from: start() (packaged Windows app)
 */
function electronShortcutDeps(): ShortcutRepairDeps {
  return {
    list: (dir) => {
      try {
        return readdirSync(dir);
      } catch {
        return [];
      }
    },
    // readShortcutLink throws for a file that is not a readable shortcut.
    read: (file) => {
      try {
        const details = shell.readShortcutLink(file);
        return { target: details.target, appUserModelId: details.appUserModelId };
      } catch {
        return null;
      }
    },
    // 'update' changes only the properties given; the target is passed back unchanged.
    setId: (file, info, id) =>
      shell.writeShortcutLink(file, 'update', { target: info.target, appUserModelId: id }),
  };
}

/** Screen-share protection of every window (created when the app is ready). */
let protection: Protection | null = null;

/** True while a live call is connected (the Kite page says so; v1.1.0). */
let callActive = false;

/** A paramountai:// link that arrived before the windows existed (macOS sends it early). */
let earlyLink: DesktopLink | null = null;

/**
 * v1.3.0 (ADR-0055): the main window was opened for a call started from the home panel's Connect card.
 * It then stays minimised when the call ends (the panel comes back instead) and closes itself once the
 * call's notes are saved.
 */
let callWindowFromPanel = false;

/** ADR-0160: the call window opened ahead of Connect, if any. */
const prepared = createCallWindowPreparer<BrowserWindow>();

/** True once the app is quitting: closing the main window then really closes it. */
let quitting = false;

/** 1.7.2 (ADR-0106): the Drive work left, and the exit that waits for it. */
let exitControl: BackgroundExit | null = null;

/** 1.7.2 (ADR-0106): the tray icon (created when the app is ready). */
let appTray: AppTray | null = null;

/** 1.7.2 (ADR-0106): the updater's hook for "the uploads are done" (installed builds only). */
let updater: Updater | null = null;

/**
 * 1.7.2 (ADR-0106): true while the app runs on after the user exited (windows closed, the panel's page
 * hidden and uploading). Closing windows then never brings the panel back.
 */
let runningOn = false;

/** 1.7.2 (ADR-0106): the quit was decided (work done, or "Quit now"): before-quit lets it through. */
let quitAllowed = false;

/**
 * 1.7.2 (ADR-0106): Windows is shutting down or signing out (or macOS powering off): nothing may hold the
 * app open; the queue resumes at the next start.
 */
let systemEnding = false;

/**
 * How long Windows takes to apply protection before a capture leaves a window out, in ms. It takes
 * effect with the next desktop composition (protection.ts), a frame or two; the rest is margin.
 */
const PROTECTION_SETTLE_MS = 120;

/**
 * Mac 1.8.1 / Windows 1.7.5: "Check for Updates…" (the Mac app menu, the Windows tray). Checks now and shows
 * what it found in a message box over the focused Paramount AI window; a downloaded update gets the usual Restart
 * now / Later question instead (never during a call or while Drive uploads are left). Logs the outcome only.
 *
 * Called from: the Mac menu's and the tray's "Check for Updates…" (start())
 */
async function checkForUpdatesNow(): Promise<void> {
  // ADR-0131: this box opens only because the user chose "Check for Updates…"; nothing else in the shell opens
  // a message box or a system notification on its own.
  const outcome = updater ? await updater.checkNow() : 'unavailable';
  console.info(`[kite] manual update check: ${outcome}`);
  // ADR-0185: what the user's own check found, in the shell log.
  shellLog?.log('update-manual-check', { outcome });
  const reply = manualCheckReply(outcome, {
    current: app.getVersion(),
    next: updater?.foundVersion() ?? null,
  });
  if (!reply) return;
  const box = { type: 'info' as const, title: 'Paramount AI', ...reply, buttons: ['OK'] };
  const parent = BrowserWindow.getFocusedWindow();
  await (parent ? dialog.showMessageBox(parent, box) : dialog.showMessageBox(box));
}

/**
 * ADR-0185: shows the downloaded update's state in the tray / menu bar item: "Restart to update", or disabled as
 * "Update ready, finish your call first" while a call or a Drive upload is on, or nothing.
 *
 * Called from: the updater (an update became ready), the call's start and end, the Drive queue's reports, a
 * dropped call, the tray's Restart to update
 */
function refreshUpdateTray(): void {
  // ADR-0186: the page's update notice follows the same changes (a Mac has no tray, so before the early return).
  broadcastUpdateState();
  if (!appTray) return;
  if (!updater?.isReady()) {
    appTray.setUpdate('none');
    return;
  }
  const busy = callActive || runningOn || (exitControl?.hasWork() ?? false);
  appTray.setUpdate(busy ? 'busy' : 'ready');
}

/**
 * ADR-0186: what holds "Restart to update" back now.
 *
 * @returns 'call' during a call, 'upload' while Drive uploads are left (or the app runs on to finish them), else null.
 * Called from: updateStateForPage(), the home panel's 'closed' event
 */
function updateBusy(): DesktopUpdateState['busy'] {
  if (callActive) return 'call';
  if (runningOn || (exitControl?.hasWork() ?? false)) return 'upload';
  return null;
}

/**
 * ADR-0186: the update state for the page: the updater's, or 'unavailable' when this copy does not update itself
 * (a development run, a Microsoft Store install, or updates turned off for a test).
 *
 * @returns The page's copy.
 * Called from: the update channels, broadcastUpdateState()
 */
function updateStateForPage(): DesktopUpdateState {
  const status = updater ? updater.status() : { ...IDLE_STATUS, phase: 'unavailable' as const };
  return pageUpdateState(status, app.getVersion(), updateBusy());
}

/** ADR-0186: the state last sent to the pages (reports come often while uploading; only changes are sent). */
let lastUpdateBroadcast = '';

/**
 * ADR-0186: sends the update state to every Kite page when it changed (the home panel shows it).
 *
 * Called from: refreshUpdateTray() (the updater's state, a call starting or ending, Drive uploads)
 */
function broadcastUpdateState(): void {
  const state = updateStateForPage();
  const key = JSON.stringify(state);
  if (key === lastUpdateBroadcast) return;
  lastUpdateBroadcast = key;
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(UPDATE_STATE_EVENT, state);
  }
}

/**
 * Whether a value from the page is a window action.
 *
 * @param value What arrived over IPC.
 * @returns True for 'minimize' or 'close'.
 * Called from: start()
 */
function isWindowControl(value: unknown): value is WindowControlAction {
  return value === 'minimize' || value === 'close';
}

/**
 * Brings up the first window a person should see: the overlay during a call, otherwise the panel.
 *
 * Called from: a second launch; the macOS Dock icon; the tray icon
 */
function showFront(): void {
  wakeFromBackground();
  const overlay = compact?.window();
  if (callActive && overlay) {
    overlay.showInactive();
    return;
  }
  home?.open();
}

/**
 * Acts on a paramountai:// link. It only brings a window forward: a link can come from any web page, so
 * it never starts a call or changes anything. During a call it brings up the overlay, as a launch does.
 *
 * @param link What the link asks for, or null for an invalid one.
 * Called from: a second launch, macOS's open-url, the first start
 */
function followLink(link: DesktopLink | null): void {
  const panel = home;
  if (!panel) {
    earlyLink = link;
    return;
  }
  wakeFromBackground();
  routeDesktopLink(link, callActive, {
    openSession: (sessionId, code) => panel.openSession(sessionId, code),
    openPlayer,
    showFront,
  });
}

/**
 * 1.5.0 (ADR-0068): opens the player window on a page (or brings it forward on that page). It is a
 * normal window of its own, so playing a recording never navigates a window that runs a call.
 *
 * @param page The player's path, /player/<id> (the id was checked by the link parser or the index).
 * Called from: followLink(), the recordings host (Play)
 */
function openPlayer(page: string): void {
  if (!kiteConfig) return;
  const url = new URL(page, kiteConfig.kiteUrl).toString();
  if (playerWindow && !playerWindow.isDestroyed()) {
    if (playerWindow.webContents.getURL() !== url) void playerWindow.loadURL(url);
    bringForward(playerWindow);
    return;
  }
  const window = createPagesWindow(kiteConfig, page, true);
  window.setSize(1180, 760);
  window.on('closed', () => {
    if (playerWindow === window) playerWindow = null;
  });
  playerWindow = window;
}

/**
 * 1.7.2 (ADR-0106): the user exited with Drive work left. Every window closes except the home panel, whose
 * page keeps running (hidden, at full timer speed) to finish the after-call work and the uploads; the tray
 * icon stays. The panel is the page kept because it runs both (the after-call runner and the uploader) and
 * is light. A window that was uploading hands its upload over (drive/host.ts stops it as its page goes).
 *
 * @returns False when there is no panel to keep (the app then just quits).
 * Called from: the background-exit controller (requestExit)
 */
function enterBackground(): boolean {
  const keep = home?.window() ?? null;
  if (!keep || keep.isDestroyed()) return false;
  runningOn = true;
  prepared.release();
  compact?.close();
  for (const window of BrowserWindow.getAllWindows()) {
    if (window !== keep && !window.isDestroyed()) window.close();
  }
  keep.hide();
  // Hidden pages are throttled to one timer a minute after a while; the queue must keep its pace.
  keep.webContents.setBackgroundThrottling(false);
  return true;
}

/**
 * 1.7.2 (ADR-0106): the user opened the app again while it was finishing uploads: it runs as usual from
 * here (the uploads go on in the panel's page), and quitting is the user's again.
 *
 * Called from: showFront(), followLink(), a new window (a shortcut), the tray's Open
 */
function wakeFromBackground(): void {
  if (!runningOn) return;
  runningOn = false;
  const panel = home?.window();
  if (panel && !panel.isDestroyed()) panel.webContents.setBackgroundThrottling(true);
  exitControl?.leave();
}

/**
 * 1.7.2 (ADR-0106): whether closing the home panel now is the user exiting: no main window, and no other
 * window on screen (closing the panel beside the player or a side window only closes the panel).
 *
 * @param panel The panel's window.
 * @returns True for an exit.
 * Called from: the panel's close event (its Exit button, Alt+F4, the taskbar's Close)
 */
function panelCloseIsExit(panel: BrowserWindow): boolean {
  if (quitting || runningOn || systemEnding || mainWindow) return false;
  return !BrowserWindow.getAllWindows().some(
    (window) => window !== panel && !window.isDestroyed() && window.isVisible(),
  );
}

/**
 * 1.7.2 (ADR-0106): asks before "Quit now" stops an upload.
 *
 * @returns True when the user chose to quit now.
 * Called from: the background-exit controller (quitNow)
 */
async function confirmQuitNow(): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: APP_NAME,
    message: 'Quit now?',
    detail: `The upload to Google Drive stops now. It resumes the next time you open ${APP_NAME}.`,
    buttons: ['Quit now', 'Keep uploading'],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
}

/**
 * Makes sure only one copy of Kite runs. A second launch brings up the running copy instead of
 * opening another one (two copies would compete for the microphone and hotkeys). A
 * paramountai:// link on Windows arrives this way too, as an argument of the second launch.
 *
 * @returns True if this is the first instance; false if it is quitting in favour of another.
 * Called from: start()
 */
function ensureSingleInstance(): boolean {
  // 1.5.1 (ADR-0069): the same AppUserModelID as the installer's Start Menu shortcut (electron-builder's
  // appId), so Windows treats the running app and the shortcut as one app (Start, search, taskbar pins).
  // Windows 1.7.8 (ADR-0150): a development or test run (plain electron.exe) uses its own ID, so a shortcut
  // Electron makes for it can never stand in for the installed app (which then showed as "Electron").
  if (process.platform === 'win32') app.setAppUserModelId(appUserModelId(app.isPackaged));
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  app.on('second-instance', (_event, argv) => followLink(linkFromArgv(argv)));
  return true;
}

/**
 * Creates a normal Kite window at a page. The window stays hidden until the page has painted
 * (ready-to-show), so users never see an empty white frame.
 *
 * @param config The Kite URL.
 * @param page   The path to open.
 * @param throttle False for the window that runs a call: its timers must keep their normal speed
 *                 while it is minimised.
 * @param show     How it appears once painted: 'show'; 'minimize' (v1.3.0: a call started from the home panel's
 *                 Connect card; the window is minimized out of the way); or 'not-yet' (ADR-0160: opened ahead
 *                 of Connect, which shows it minimised).
 * @returns The new window.
 * Called from: createMainWindow(), openPages(), prepareCallWindow()
 */
function createPagesWindow(
  config: DesktopConfig,
  page: string,
  throttle: boolean,
  show: 'show' | 'minimize' | 'not-yet' = 'show',
): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    title: APP_NAME,
    // Keep the desktop app tray-only: the window remains available through the tray/menu,
    // but it must not create a taskbar button (or Dock icon on macOS).
    skipTaskbar: true,
    icon: appIconPath(__dirname),
    show: false,
    backgroundColor: '#f8fafc',
    webPreferences: {
      ...secureWebPreferences(path.join(__dirname, 'preload.js'), app.getVersion()),
      backgroundThrottling: throttle,
    },
  });
  protection?.attach(window);
  // A minimized call window remains available through the tray/menu.
  if (show !== 'not-yet') {
    window.once('ready-to-show', () => (show === 'minimize' ? window.minimize() : window.show()));
  }
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    // Log the code only; the URL is known from the configuration.
    console.error('desktop: page failed to load', { errorCode, errorDescription });
  });
  void window.loadURL(new URL(page, config.kiteUrl).toString());
  return window;
}

/**
 * Creates the main window and loads a page.
 *
 * @param config The URL to load.
 * @param page   The path to open (default the dashboard).
 * @param minimized True to open it minimised (v1.3.0, openCallWindow()).
 * @returns The new window.
 * Called from: openPages(), openCallWindow(), start()
 */
function createMainWindow(config: DesktopConfig, page = '/', minimized = false): BrowserWindow {
  // This page runs the call while it is minimised (calls start in the overlay, ADR-0029).
  return adoptMainWindow(createPagesWindow(config, page, false, minimized ? 'minimize' : 'show'));
}

/**
 * Gives a window the main window's behaviour: the overlay beside it, closing during a call, and its keys.
 *
 * @param window The window (just created, or opened ahead of Connect: ADR-0160).
 * @returns The same window.
 * Called from: createMainWindow(), openCallWindow()
 */
function adoptMainWindow(window: BrowserWindow): BrowserWindow {
  // v1.0.4 (ADR-0040): one call view at a time. Bringing this window back (the taskbar, the Dock, or
  // the overlay's ⋮) hides the overlay, which would otherwise float over it; minimising it brings
  // the overlay back, so the user is never left with neither during a call.
  window.on('restore', () => compact?.window()?.hide());
  window.on('minimize', () => compact?.window()?.showInactive());
  window.on('close', (event) => {
    // v1.1.0: closing this window would end a running call. It steps aside instead: End is on the
    // overlay. A quitting app (an update, or Windows shutting down) still closes it.
    if (callActive && !quitting && !runningOn) {
      event.preventDefault();
      window.minimize();
    }
  });
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
    callWindowFromPanel = false;
    // The compact window belongs to the main window's call.
    compact?.close();
    // No page left to receive them: give the keys back to other apps.
    hotkeys?.disable();
    // 1.6.3 (ADR-0077): a call the window took with it has ended for Drive too (uploads resume).
    callActive = endCallOnClose(callActive, drive);
    // ADR-0185: "Restart to update" may be enabled again.
    refreshUpdateTray();
    // v1.1.0: back to the panel. It has nothing to come back to only when the app is quitting (or, 1.7.2,
    // runs on after an exit to finish its uploads).
    if (!quitting && !runningOn) home?.open();
  });
  // A reload or navigation ends the page's call; the live page turns them on again if needed.
  window.webContents.on('did-navigate', () => {
    // ADR-0149: a reload or navigation of the call window ends its call's keys: worth a line in the log.
    shellLog?.log('call-window-navigated', { callActive });
    hotkeys?.disable();
  });
  return window;
}

/**
 * 1.8.0 (ADR-0109 §5): the text of the test-feed file in the app's data folder (the real-Mac update test),
 * or null when there is none. testUpdateFeed() then accepts it only for an address on this computer.
 *
 * @returns The file's text, or null.
 * Called from: start() (when the updater starts)
 */
function readTestFeedFile(): string | null {
  try {
    return readFileSync(path.join(app.getPath('userData'), TEST_FEED_FILE), 'utf8');
  } catch {
    return null;
  }
}

/**
 * Brings a window forward with focus.
 *
 * @param window The window.
 * Called from: openPages(), start()
 */
function bringForward(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/**
 * Opens a Kite page in a normal window (v1.1.0, ADR-0041). With no call running that is the main
 * window. During a call it is the side window, because navigating the main window would end the call.
 *
 * @param config The Kite URL.
 * @param page   The path, already checked against PAGES_WINDOW_PATH.
 * Called from: the OPEN_PAGES_CHANNEL handler in start()
 */
function openPages(config: DesktopConfig, page: string): void {
  const url = new URL(page, config.kiteUrl).toString();
  if (callActive && mainWindow) {
    if (sideWindow && !sideWindow.isDestroyed()) {
      void sideWindow.loadURL(url);
      bringForward(sideWindow);
      return;
    }
    const side = createPagesWindow(config, page, true);
    side.on('closed', () => {
      if (sideWindow === side) sideWindow = null;
    });
    sideWindow = side;
    return;
  }
  // Any page opened this way is shown in front: no longer the panel's background call window.
  callWindowFromPanel = false;
  if (!mainWindow) {
    mainWindow = createMainWindow(config, page);
    return;
  }
  if (mainWindow.webContents.getURL() !== url) void mainWindow.loadURL(url);
  bringForward(mainWindow);
}

/**
 * v1.3.0 (ADR-0055): opens the main window on a session's live page, minimised, for a call started from
 * the home panel's Connect card. The panel stays in front while the call connects; the live page then
 * opens the overlay, and the shell hides the panel. During a call nothing changes (the running call is
 * never navigated away; its page reports that a call is already running).
 *
 * @param config    The Kite URL.
 * @param sessionId The session, already checked to be a UUID.
 * Called from: the OPEN_CALL_WINDOW_CHANNEL handler in start()
 */
function openCallWindow(config: DesktopConfig, sessionId: string): void {
  if (callActive) return;
  const page = `/live/${sessionId}`;
  const url = new URL(page, config.kiteUrl).toString();
  callWindowFromPanel = true;
  if (!mainWindow) {
    // ADR-0160: the window opened ahead for this session, if there is one: its page hears the start at once.
    const ready = prepared.take(sessionId);
    if (ready) {
      mainWindow = adoptMainWindow(ready);
      mainWindow.hide();
      return;
    }
    mainWindow = createMainWindow(config, page, true);
    // Calls are presented by the protected overlay; keep the full desktop page hidden so it
    // cannot create a taskbar button or expose the call to screen sharing.
    mainWindow.hide();
    return;
  }
  prepared.release();
  // ADR-0160: a window opened ahead has the same page with a query: it is not loaded again (Try again).
  if (!samePage(mainWindow.webContents.getURL(), url)) void mainWindow.loadURL(url);
  mainWindow.hide();
}

/**
 * ADR-0160: opens the call window ahead of Connect on a session's live page, not shown. Not during a call, while the
 * app is closing, or when the main window is already open (Connect then uses that one, as before).
 *
 * @param config    The Kite URL.
 * @param sessionId The session, already checked to be a UUID.
 * Called from: the PREPARE_CALL_WINDOW_CHANNEL handler in start()
 */
function prepareCallWindow(config: DesktopConfig, sessionId: string): void {
  if (callActive || mainWindow || quitting || runningOn) return;
  prepared.prepare(sessionId, () =>
    createPagesWindow(config, preparedPage(sessionId), false, 'not-yet'),
  );
}

/**
 * Starts the app: reads the configuration, turns on the sandbox for every renderer, takes the
 * single-instance lock, applies the security rules and opens the home panel.
 *
 * Called from: the bottom of this file
 */
function start(): void {
  // ADR-0185 (P-05): first of all, so nothing thrown later shows Electron's error dialog. The log file exists once
  // the app is ready; before that the event goes to the console.
  installProcessGuards(process, (event, fields) => {
    if (shellLog) shellLog.log(event, fields);
    else console.error(`[kite] ${event}`, fields);
  });
  // Before anything that uses the folder: the single-instance lock lives in it, and an upgrade from
  // 1.1.0 must find its sessions, settings and sign-in where they are (spec §2).
  const dataFolder = pinnedDataFolder({
    isPackaged: app.isPackaged,
    hasUserDataDirSwitch: app.commandLine.hasSwitch('user-data-dir'),
    appData: app.getPath('appData'),
  });
  if (dataFolder) app.setPath('userData', dataFolder);

  let config: DesktopConfig;
  try {
    config = loadConfig();
    kiteConfig = config;
  } catch (error) {
    dialog.showErrorBox(APP_NAME, error instanceof Error ? error.message : String(error));
    app.exit(1);
    return;
  }

  // Sandbox every renderer process, even if a window were ever created without the setting.
  app.enableSandbox();
  if (!ensureSingleInstance()) return;

  // v1.3.1 (ADR-0059): the private scheme the bundled speech model is served on. Before 'ready'
  // (Electron's rule). Privileged so the page's and the worker's fetch() can read it after the
  // redirect (secure, fetch, CORS, streamed); nothing navigates to it (security.ts locks navigation).
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MODEL_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
    // 1.5.0 (ADR-0068): the player's video. Streamed with byte ranges so it seeks; secure, so an https
    // page may play it. Nothing navigates to it (security.ts locks navigation).
    {
      scheme: RECORDING_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ]);

  // spec S9: the system opens this app for paramountai:// links. A test run must not change that.
  if (
    shouldRegisterProtocol({
      isPackaged: app.isPackaged,
      hasUserDataDirSwitch: app.commandLine.hasSwitch('user-data-dir'),
    })
  ) {
    app.setAsDefaultProtocolClient(DESKTOP_PROTOCOL);
  }
  // macOS sends a link as an event, possibly before the app is ready.
  app.on('open-url', (event, url) => {
    event.preventDefault();
    followLink(parseDesktopLink(url));
  });

  // ADR-0185 (P-05): a crashed or failed page is loaded again (with backoff and a limit), each step logged.
  const recovery = createPageRecovery({
    log: (event, fields) => shellLog?.log(event, fields),
    isQuitting: () => quitting,
    isLiveCallWindow: (contents) =>
      callActive &&
      mainWindow !== null &&
      !mainWindow.isDestroyed() &&
      mainWindow.webContents.id === contents.id,
    onCallDropped: () => {
      // The call's page is gone, so the call is over. The window closes; its 'closed' handler ends the call for
      // Drive, gives the keys back, closes the overlay and brings the panel back to connect again.
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
      refreshUpdateTray();
    },
    allowedOrigin: config.allowedOrigin,
    schedule: (run, ms) => void setTimeout(run, ms),
    now: () => Date.now(),
  });

  // ADR-0198: no window zooms, on any system (the keys, the wheel, pinching, or a level stored by an older version).
  lockZoomEverywhere(app);
  // Lock every web contents the app ever creates, not only the main window's.
  app.on('web-contents-created', (_event, contents) => {
    lockNavigation(contents, config.allowedOrigin);
    // ADR-0185: a window's page that fails to load is loaded again (not frames, not a replaced load).
    if (contents.getType() === 'window') {
      contents.on('did-fail-load', (_failEvent, errorCode, _description, url, isMainFrame) =>
        recovery.loadFailed(contents, errorCode, url, isMainFrame),
      );
    }
  });
  app.on('before-quit', (event) => {
    // 1.7.2 (ADR-0106): with Drive work left, an exit (the tray's Quit, Cmd+Q, the last window closing)
    // closes the windows and runs on until the work is done; a second one asks "Quit now?". A shutdown
    // or sign-out is never held up (the queue resumes at the next start).
    if (!quitAllowed && !systemEnding && exitControl?.requestExit() === 'background') {
      event.preventDefault();
      return;
    }
    quitting = true;
    shellLog?.log('quit', { callActive });
  });

  void app.whenReady().then(() => {
    // Keep the macOS app in the menu bar/tray without a Dock icon while its overlay and panels remain usable.
    if (process.platform === 'darwin') app.dock?.hide();
    // ADR-0149: the shell's own log file (codes and times only), first, so every later event can be written.
    shellLog = createShellLog(app.getPath('logs'));
    shellLog.log('start', {
      version: app.getVersion(),
      platform: process.platform,
      os: os.release(),
    });
    ipcMain.on(SHELL_LOG_CHANNEL, (event, name, fields) => {
      if (!isKiteSender(event, config.allowedOrigin) || typeof name !== 'string') return;
      const safe = Object.fromEntries(
        Object.entries(fields ?? {}).filter(
          ([key, value]) =>
            /^[a-z][a-z0-9-]{0,31}$/.test(key) &&
            (typeof value === 'string' ||
              typeof value === 'number' ||
              typeof value === 'boolean' ||
              value === null),
        ),
      );
      shellLog?.log(name.slice(0, 64), safe as Record<string, string | number | boolean | null>);
    });
    // Windows 1.7.8 (ADR-0150): before any window (Windows names its taskbar button when the window appears), a
    // Start-menu shortcut that a development run left with this app's ID gets the development ID, so Windows names
    // the app from its own shortcut again ("Paramount AI" with our icon, not "Electron"). Installed app only.
    if (process.platform === 'win32' && app.isPackaged && !process.windowsStore) {
      const relabelled = relabelDevShortcuts(
        path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
        electronShortcutDeps(),
      );
      if (relabelled > 0)
        shellLog.log('start-menu-dev-shortcuts-relabelled', { count: relabelled });
    }
    // ADR-0149: a window's page crashing or hanging, and the computer sleeping, waking, locking and unlocking.
    // ADR-0185: a crashed page ('page-gone' in the log) is loaded again unless it exited cleanly (crashGuard.ts).
    app.on('render-process-gone', (_event, contents, details) =>
      recovery.pageGone(contents, details),
    );
    powerMonitor.on('suspend', () => shellLog?.log('suspend', { callActive }));
    powerMonitor.on('resume', () => {
      shellLog?.log('resume', { callActive });
      // ADR-0185 (P-06): after sleep the 6-hour timer may be far behind; check now (rate-limited).
      updater?.checkSoon('resume');
    });
    // ADR-0185 (P-06): a window getting focus also checks, at most once every 30 minutes.
    app.on('browser-window-focus', () => updater?.checkSoon('focus'));
    powerMonitor.on('lock-screen', () => shellLog?.log('lock-screen', { callActive }));
    powerMonitor.on('unlock-screen', () => shellLog?.log('unlock-screen', { callActive }));
    allowOnlyOurPermissions(session.defaultSession, config.allowedOrigin);
    // 1.8.0 (ADR-0111): on a Mac the app menu's shortcuts reach every window, the overlay too; this menu has
    // no reload, close, minimise or developer tools. ADR-0198: Windows has Electron's default without its zoom items.
    if (process.platform === 'darwin') {
      // Mac 1.8.1: with "Check for Updates…" under About.
      Menu.setApplicationMenu(
        Menu.buildFromTemplate(macMenuTemplate(APP_NAME, () => void checkForUpdatesNow())),
      );
    } else {
      Menu.setApplicationMenu(Menu.buildFromTemplate(windowsMenuTemplate()));
    }
    // v1.3.1 (ADR-0059): the streaming speech model ships in the installer. Its exact addresses are
    // answered from the bundle (checked against SHA-256 first); anything missing or damaged still
    // downloads as before. KITE_BUNDLED_MODEL_DIR points tests at another folder (or none).
    const bundledModel = installBundledModel({
      session: session.defaultSession,
      fetchFile: (url) => net.fetch(url),
      dir:
        process.env.KITE_BUNDLED_MODEL_DIR ??
        (app.isPackaged
          ? path.join(process.resourcesPath, BUNDLED_MODEL_FOLDER)
          : path.join(__dirname, '..', 'native', BUNDLED_MODEL_FOLDER)),
      origin: config.allowedOrigin,
      verifiedFile: path.join(app.getPath('userData'), VERIFIED_FILE),
    });
    // Checked in the background now, so the first Connect does not wait for the hashing (about a
    // second, once per install: a file that passed is remembered).
    void bundledModel
      ?.verifyAll()
      .then((result) => console.info('speech model: bundled files checked', result));
    // "Them": the page's getDisplayMedia gets system audio with no picker (Kite origin only). 1.5.0
    // (ADR-0068): a video-only request (the recording's screen) gets the display picked for recordings.
    allowSystemAudioLoopback(session.defaultSession, config.allowedOrigin, {
      getSources: (options) => desktopCapturer.getSources(options),
      platform: process.platform,
      osVersion: process.getSystemVersion(),
      recordingDisplay: () => recordings?.pickedDisplay() ?? null,
    });
    hotkeys = installHotkeys({
      globalShortcut,
      ipcMain,
      sendToPage: (channel, action) => mainWindow?.webContents.send(channel, action),
      overlayAction: (action) => {
        if (compact) overlayShortcut(compact, action);
      },
      // During a call with the overlay up, the call's page opens Ask AI in its own window (1.6.4); with the
      // call window in front, its message box takes the question; otherwise the main window opens Ask Kite.
      showForAskKite: () => {
        const overlay = compact?.window();
        // v1.0.4: a hidden overlay means the full call window is in front: its message box takes
        // the typing (the page handles the shortcut too), so the overlay stays hidden.
        // 1.6.4 (ADR-0082): the overlay has no message box any more; the call's page opens Ask AI in its
        // own window, so nothing is brought up here and the meeting keeps the keyboard.
        if (overlay?.isVisible()) return;
        if (!mainWindow) {
          mainWindow = createMainWindow(config, '/ask-kite');
          return;
        }
        bringForward(mainWindow);
      },
      // 1.6.4 (ADR-0082): Ctrl+Shift+Space is the voice question, so it no longer gives the overlay the
      // keyboard (v1.1.0 to 1.6.3 it did, for typing in the chat box): the meeting keeps it.
      allowedOrigin: config.allowedOrigin,
      // Mac 1.8.3 (ADR-0139): a Mac holds the Windows keys with Command (⌘) for Ctrl (⌃ in 1.8.1 and 1.8.2).
      accelerators: globalHotkeys(process.platform === 'darwin'),
      ownKeys: {
        askKite: hotkeyAccelerator('ask-kite', process.platform === 'darwin'),
        transcript: hotkeyAccelerator('transcript', process.platform === 'darwin'),
      },
      // ADR-0139: on a Mac Ask AI's key is held only during a call, like the others (Windows: always, ADR-0030).
      askKiteDuringCallOnly: !askKiteHeldOutsideCalls(process.platform === 'darwin'),
      // ADR-0055 (amended 26 Nov 2026): the tray offers "Turn click-through off" during a call.
      onCallChange: (on) => appTray?.setCall(on),
      // ADR-0149: keys on, off, taken and regained go to the shell's log; on a Mac, the key apps running.
      log: (event, fields) => shellLog?.log(event, fields),
      ...(process.platform === 'darwin' ? { keyApps: macKeyApps } : {}),
      // ADR-0201: a Compass quick-question key goes to the overlay, whose Compass panel asks the question.
      sendCompassQuick: (number) =>
        compact?.window()?.webContents.send(COMPASS_QUICK_CHANNEL, number),
    });
    // The compact live window and screen-share protection (Day 5); the shell remembers the
    // window's position and size and the protection setting in its own small file.
    const store = createStore(path.join(app.getPath('userData'), 'kite-shell.json'));
    const shield = createProtection(store, process.platform, os.release());
    protection = shield;
    // v1.3.0 (ADR-0055): every window, including any created later (by Electron itself or by future
    // code), gets the protection setting as it is created. Owners still attach their own windows too;
    // attaching twice changes nothing. Tray-only windows stay out of taskbar/Dock buttons.
    app.on('browser-window-created', (_event, window) => {
      shield.attach(window);
      // ADR-0149: a page that stops answering (and comes back) is worth a line in the log.
      window.on('unresponsive', () =>
        shellLog?.log('page-unresponsive', { page: pageKind(window.webContents.getURL()) }),
      );
      window.on('responsive', () =>
        shellLog?.log('page-responsive', { page: pageKind(window.webContents.getURL()) }),
      );
      // 1.7.2 (ADR-0106): Windows is shutting down or signing out: nothing holds the app open. (Not
      // query-session-end: another app may still cancel the shutdown after it.)
      window.on('session-end', () => {
        systemEnding = true;
      });
      // A window opening while the app finishes its uploads (a shortcut, a link) means it is in use again.
      if (runningOn && !quitting) wakeFromBackground();
    });
    // macOS and Linux: the system is powering off.
    powerMonitor.on('shutdown', () => {
      systemEnding = true;
    });
    // 1.8.0 (ADR-0111): the macOS permissions for the page's permission screen, and their states in the
    // log at each start (ADR-0109 §5: the real-Mac test checks they survive an update). Nothing is asked
    // here: macOS's questions come only after the person presses a button.
    const macPermissionDeps: MacPermissionDeps = {
      platform: process.platform,
      systemPreferences,
      desktopCapturer,
      openExternal: (url) => shell.openExternal(url),
      // Through before-quit, like any exit: with Drive work left the app finishes it first (ADR-0106).
      relaunch: () => {
        app.relaunch();
        app.quit();
      },
    };
    installMacPermissions(ipcMain, macPermissionDeps, config.allowedOrigin);
    logMacPermissions(macPermissionDeps);
    // Screenshot answers (Day 5): in memory only. Mac 1.8.1 / Windows 1.7.5: the display under the mouse
    // pointer, or the next one for "Wrong screen?"; before that, the display under the overlay.
    installScreenshot({
      desktopCapturer,
      screen,
      systemPreferences,
      platform: process.platform,
      ipcMain,
      getWindow: () => compact?.window() ?? mainWindow ?? home?.window() ?? null,
      // Mac 1.8.1 / Windows 1.7.5: a fallback when the pointer cannot be read (screenshot.ts pickDisplay()).
      getFocusedWindow: () => BrowserWindow.getFocusedWindow(),
      allowedOrigin: config.allowedOrigin,
      // v1.1.0 (ADR-0043): the answer should be about what is behind Kite, not about Kite. With
      // protection on, its windows are already left out, so nothing changes.
      hideOwnWindows: async () => {
        const windows = BrowserWindow.getAllWindows();
        // 1.8.0 (ADR-0111): on a Mac the screen capture ignores content protection (Private too), so the
        // windows are made see-through for the moment instead, and put back as they were.
        if (process.platform === 'darwin') {
          return hideByOpacity(
            windows,
            (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
            PROTECTION_SETTLE_MS,
          );
        }
        const wanted = shield.state().on;
        if (wanted) return () => undefined;
        for (const window of windows) window.setContentProtection(true);
        await new Promise((resolve) => setTimeout(resolve, PROTECTION_SETTLE_MS));
        return () => {
          for (const window of windows) {
            if (!window.isDestroyed()) window.setContentProtection(false);
          }
        };
      },
    });
    const snap = createSnapZones({
      createWindow: (options) => {
        const window = new BrowserWindow(options);
        shield.attach(window);
        return window;
      },
      screen,
      kiteUrl: config.kiteUrl,
      preloadPath: path.join(__dirname, 'preload.js'),
      appVersion: app.getVersion(),
      platform: process.platform,
      snapTo: (preset, size) => compact?.snapTo(preset, size),
      // ADR-0197: a Mac does not say when a window drag ends: the mouse button does.
      ...(process.platform === 'darwin' ? { watchRelease: watchMouseRelease } : {}),
    });
    compact = createCompactWindows({
      createWindow: (options) => new BrowserWindow({ ...options, icon: appIconPath(__dirname) }),
      screen,
      kiteUrl: config.kiteUrl,
      preloadPath: path.join(__dirname, 'preload.js'),
      appVersion: app.getVersion(),
      store,
      protection: shield,
      // 1.6.5 (ADR-0085): opening the overlay turns Private on for every window first.
      allWindows: () => BrowserWindow.getAllWindows(),
      snap,
      // v1.3.1 (ADR-0058): jumps between the six places slide over 150 ms, unless the system asks for
      // reduced motion (Windows: Settings → Accessibility → Visual effects → Animation effects off).
      slideJumps: () => !systemPreferences.getAnimationSettings().prefersReducedMotion,
      // The overlay is gone: never leave the user with the main window still minimised.
      onClosed: () => {
        snap.close();
        // ADR-0201: the closed overlay's Compass panel no longer asks for its quick-question keys.
        hotkeys?.setCompassQuick(false);
        // v1.3.0 (ADR-0055): a call from the panel's Connect card: the panel comes back instead, and
        // the main window closes itself once the notes are saved.
        if (mainWindow?.isMinimized() && !callWindowFromPanel) mainWindow.restore();
      },
      onInteractiveChange: (active) => {
        hotkeys?.setConflictKeysActive(active);
        // ADR-0201: the Compass quick-question keys only while the overlay is shown (hidden or closed releases them).
        hotkeys?.setOverlayShown(active);
      },
    });
    installCompactWindows(
      ipcMain,
      compact,
      config.allowedOrigin,
      () => mainWindow?.minimize(),
      () => {
        if (!mainWindow) return;
        compact?.window()?.hide();
        bringForward(mainWindow);
      },
    );
    // Accurate transcription (v1.0.1, ADR-0034; opt-in, off by default in the page's Settings):
    // the model downloads to the app's data folder only when the user turns it on; the engine
    // runs in a utility process. KITE_ACCURATE_MODEL_DIR points tests at an existing copy.
    installAccurate({
      ipcMain,
      allowedOrigin: config.allowedOrigin,
      modelDir:
        process.env.KITE_ACCURATE_MODEL_DIR ??
        path.join(app.getPath('userData'), 'models', MODEL_FOLDER),
      // Installed: shipped next to the app (extraResources); development: staged by the build.
      nativeDir: app.isPackaged
        ? path.join(process.resourcesPath, 'sherpa-onnx')
        : path.join(__dirname, '..', 'native', 'sherpa-onnx'),
      workerPath: path.join(__dirname, 'accurate-worker.js'),
      fork: (modulePath, env) => {
        const child = utilityProcess.fork(modulePath, [], {
          env,
          serviceName: `${APP_NAME} accurate transcription`,
          stdio: 'ignore',
        });
        // 1.5.1 (ADR-0069): below-normal priority, so the live speech engine (in the page) always comes
        // first on a busy computer. A failure only leaves the normal priority.
        runBelowNormal(child, 'accurate');
        return child as unknown as WorkerProcess;
      },
    });
    // ADR-0042: one toggle, one state, every window.
    installProtection(ipcMain, shield, () => BrowserWindow.getAllWindows(), config.allowedOrigin);
    // 1.5.0 (ADR-0068): meeting recording. The files go to Documents/Paramount AI/Recordings (or
    // KITE_RECORDINGS_DIR, for tests), never anywhere else; a background process finalises them.
    recordings = installRecordings({
      ipcMain,
      allowedOrigin: config.allowedOrigin,
      session: session.defaultSession,
      folder: () =>
        process.env.KITE_RECORDINGS_DIR ??
        path.join(app.getPath('documents'), APP_NAME, 'Recordings'),
      dataFolder: app.getPath('userData'),
      store,
      forkWorker: () => {
        const child = utilityProcess.fork(path.join(__dirname, 'recording-worker.js'), [], {
          serviceName: `${APP_NAME} recording finaliser`,
          stdio: 'ignore',
        });
        // 1.6.3 (ADR-0077): below-normal priority too, so finalising a recording never slows a call.
        runBelowNormal(child, 'recording finaliser');
        return child as unknown as FinaliseProcess;
      },
      openPlayer,
      dialog,
      shell,
      screen,
      windowOf: (contents) => BrowserWindow.fromWebContents(contents),
    });
    // Recordings a crash or a quit left open are finalised now, in the background process.
    void recordings.manager.recover();
    // 1.6.0 (ADR-0072): Google Drive. The page decides what goes where; the shell sends recording files
    // from its index to Google's upload address only (net.fetch: the system's proxy applies), and
    // stops while a call is live.
    drive = installDrive({
      ipcMain,
      allowedOrigin: config.allowedOrigin,
      recordings: recordings.manager,
      fetch: (url, init) => net.fetch(url, init),
      // 1.7.2 (ADR-0106): the page's report of the work left, and the shell's own uploads.
      onQueueReport: (report) => exitControl?.report(report),
      onUploadsChanged: () => exitControl?.uploadsChanged(),
    });
    const driveHost = drive;
    // 1.7.2 (ADR-0106): exiting with Drive work left runs on, with the tray icon, until it is done.
    const control = createBackgroundExit({
      now: () => Date.now(),
      activeUploads: () => driveHost.activeUploads(),
      enterBackground,
      quit: () => {
        quitAllowed = true;
        app.quit();
      },
      confirmQuitNow,
      showView: (view: BackgroundView) => {
        appTray?.update(view);
        // ADR-0131: the uploads being done asks nothing (no update question pops up on its own).
        // ADR-0185: the tray's "Restart to update" is enabled again once the uploads are done.
        refreshUpdateTray();
      },
      startTimer: (run, ms) => setInterval(run, ms),
      stopTimer: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
    });
    exitControl = control;
    // macOS keeps the native application menu but intentionally has no status-bar tray icon.
    // Windows retains its notification-area tray for reopening and background controls.
    if (process.platform !== 'darwin') {
      const trayImage = nativeImage.createFromPath(
        trayIconFile({
          isPackaged: app.isPackaged,
          resourcesPath: process.resourcesPath,
          baseDir: __dirname,
          platform: process.platform,
        }),
      );
      if (trayImage.isEmpty()) console.warn('desktop: tray icon file missing');
      appTray = installTray(
        {
          createTray: (image) => new Tray(image),
          buildMenu: (template) => Menu.buildFromTemplate(template),
          // The menu bar wants a small picture (the .ico on Windows already has every size). 1.8.0
          // (ADR-0111): 18 px and 36 px in one picture, so it is sharp on a Retina screen.
          image:
            process.platform === 'win32'
              ? trayImage
              : menuBarImage(trayImage, () => nativeImage.createEmpty()),
          onOpen: showFront,
          // Through before-quit, which decides (runs on with work left).
          onQuit: () => app.quit(),
          onQuitNow: () => void control.quitNow(),
          // ADR-0055 (amended 26 Nov 2026): the overlay takes clicks again at once, and the live page (which
          // holds the mode) turns it off, so the next pointer move does not pass clicks again.
          onClickThroughOff: () => {
            compact?.setClickThrough(false);
            mainWindow?.webContents.send(HOTKEY_CHANNEL, 'click-through-off');
          },
          // Windows 1.7.5: "Check for Updates…" in the tray (the Mac has it in the app menu). Not for a Microsoft
          // Store install, which the Store updates.
          ...(!process.windowsStore
            ? {
                onCheckForUpdates: () => void checkForUpdatesNow(),
                onRestartToUpdate: () => {
                  updater?.restartToUpdate('tray');
                  refreshUpdateTray();
                },
              }
            : {}),
          // Windows retains updater controls in its notification-area tray.
          // Windows 1.7.5: "Check for Updates…" in the tray. ADR-0185 (P-02): the Mac's menu bar item too: with no
          // Dock icon the app menu is rarely on screen. Not for a Microsoft Store install, which the Store updates.
          // "Restart to update" shows once an update is downloaded (refreshUpdateTray()).
          // ADR-0149: "Show log file" opens the log's folder with the file selected (the user sends it to us).
          onShowLog: () => {
            if (shellLog) shell.showItemInFolder(shellLog.file);
          },
        },
        control.view(),
      );
    }

    // v1.1.0 (ADR-0041): the panel's own buttons, and the pages it opens. Each value is checked.
    ipcMain.handle(OPEN_PAGES_CHANNEL, (event, page: unknown) => {
      if (!isKiteSender(event, config.allowedOrigin)) {
        throw new Error('Only the Kite page can do this');
      }
      if (typeof page !== 'string' || !PAGES_WINDOW_PATH.test(page)) {
        throw new Error('Not a Kite page');
      }
      openPages(config, page);
    });
    // v1.3.0 (ADR-0055): the Connect card starts a call in the main window; the panel asks for its size.
    ipcMain.handle(OPEN_CALL_WINDOW_CHANNEL, (event, sessionId: unknown) => {
      if (!isKiteSender(event, config.allowedOrigin)) {
        throw new Error('Only the Kite page can do this');
      }
      if (!isSessionId(sessionId)) throw new Error('Not a session');
      openCallWindow(config, sessionId);
    });
    // ADR-0160: the call window opened ahead of Connect, and let go when the card is left. Only for the panel.
    ipcMain.handle(PREPARE_CALL_WINDOW_CHANNEL, (event, sessionId: unknown) => {
      if (!isKiteSender(event, config.allowedOrigin)) {
        throw new Error('Only the Kite page can do this');
      }
      if (!isSessionId(sessionId)) throw new Error('Not a session');
      if (BrowserWindow.fromWebContents(event.sender) !== home?.window()) return;
      prepareCallWindow(config, sessionId);
    });
    ipcMain.handle(RELEASE_CALL_WINDOW_CHANNEL, (event) => {
      if (!isKiteSender(event, config.allowedOrigin)) {
        throw new Error('Only the Kite page can do this');
      }
      prepared.release();
    });
    ipcMain.handle(SIZE_PANEL_CHANNEL, (event, size: unknown) => {
      if (!isKiteSender(event, config.allowedOrigin)) {
        throw new Error('Only the Kite page can do this');
      }
      if (!isPanelSize(size)) throw new Error('Not a size');
      // Only the panel may resize itself this way.
      if (BrowserWindow.fromWebContents(event.sender) !== home?.window()) return;
      home?.resize(size);
    });
    ipcMain.handle(WINDOW_CONTROL_CHANNEL, (event, action: unknown) => {
      if (!isKiteSender(event, config.allowedOrigin)) {
        throw new Error('Only the Kite page can do this');
      }
      if (!isWindowControl(action)) throw new Error('Not a window action');
      const window = BrowserWindow.fromWebContents(event.sender);
      if (!window) return;
      if (action === 'minimize') {
        window.minimize();
        return;
      }
      // The panel's close button: it quits when nothing else is open. With the main window open it
      // only steps aside, and that window's close brings it back.
      if (window === home?.window() && mainWindow) window.hide();
      else window.close();
    });
    // v1.1.0: a call hides the panel, and the end of a call brings it back behind the call's review.
    ipcMain.on(CALL_ACTIVE_CHANNEL, (event, active: unknown) => {
      if (!isKiteSender(event, config.allowedOrigin)) return;
      const next = active === true;
      if (next === callActive) return;
      callActive = next;
      // 1.6.0 (ADR-0072): a call stops every Drive upload at once; the page resumes them afterwards.
      drive?.setCallActive(next);
      // 1.7.2 (ADR-0106): the call's page reports its upload in a moment; an exit meanwhile waits for it.
      if (!next) exitControl?.callEnded();
      // ADR-0185: "Restart to update" is disabled during a call.
      refreshUpdateTray();
      if (next) {
        home?.hide();
        // The live page is the background renderer for the call, not a second surface for the user.
        // Keep it hidden while the overlay is active so the taskbar/Dock stays clear.
        mainWindow?.hide();
      } else home?.showInactive();
    });

    home = createHomeWindow({
      createWindow: (options) => {
        const window = new BrowserWindow({ ...options, icon: appIconPath(__dirname) });
        shield.attach(window);
        // 1.7.2 (ADR-0106): closing the panel with nothing else open is the user exiting (its Exit button,
        // Alt+F4, the taskbar's Close). With Drive work left, the app runs on instead of losing it.
        window.on('close', (event) => {
          if (panelCloseIsExit(window) && exitControl?.requestExit() === 'background') {
            event.preventDefault();
          }
        });
        // ADR-0160: a window opened ahead never outlives the Connect card it was opened for: the panel closing
        // (it would keep the app running, unseen) or loading another page (a sign-out, a reload) ends it.
        window.on('closed', () => {
          prepared.release();
          // ADR-0186: on a Mac, closing the panel with nothing else open leaves an app with no window, no Dock
          // icon and no menu bar item; it would never quit, so a downloaded update would never install. Outside a
          // call and Drive uploads, quit now so it installs (the app is not reopened: the user closed it).
          const othersOpen = BrowserWindow.getAllWindows().some(
            (other) => other !== window && !other.isDestroyed() && other.isVisible(),
          );
          if (
            updater &&
            closeAppliesUpdate({
              platform: process.platform,
              staged: updater.isStaged(),
              busy: updateBusy() !== null,
              quitting,
              othersOpen,
            })
          ) {
            updater.installOnClose('panel-closed');
          }
        });
        window.webContents.on('did-navigate', () => prepared.release());
        return window;
      },
      screen,
      kiteUrl: config.kiteUrl,
      preloadPath: path.join(__dirname, 'preload.js'),
      appVersion: app.getVersion(),
      store,
      // A rolled-back web app has no /home: behave as a 1.0.x shell does.
      onUnavailable: () => {
        mainWindow ??= createMainWindow(config);
      },
    });
    // A first start may come from a paramountai:// link (on Windows, an argument).
    const firstLink = earlyLink ?? linkFromArgv(process.argv);
    earlyLink = null;
    const panel = home;
    // The same decision as a running app's (no call yet). 1.5.0 (ADR-0068): a recording link also opens
    // the panel, beside the player.
    routeDesktopLink(firstLink, false, {
      openSession: (sessionId, code) => panel.openSession(sessionId, code),
      openPlayer: (page) => {
        panel.open();
        openPlayer(page);
      },
      showFront: () => panel.open(),
    });

    // v1.3.0 (ADR-0052): a link's one-time sign-in code goes to the Kite page once, and only from the
    // shell's memory: it is never put in an address. (1.2.0's session file hand-off is gone.)
    ipcMain.handle(LINK_CODE_CHANNEL, (event) => {
      if (!isKiteSender(event, config.allowedOrigin)) return null;
      return home?.takeLinkCode() ?? null;
    });

    // Updates (Day 6, ADR-0028): installed builds only; tests turn them off. Store builds
    // (process.windowsStore) are updated by the Microsoft Store, which forbids self-updating.
    if (app.isPackaged && !process.windowsStore && process.env.KITE_NO_UPDATE_CHECK !== '1') {
      updater = startUpdater({
        ipcMain,
        allowedOrigin: config.allowedOrigin,
        getWindow: () => mainWindow ?? home?.window() ?? null,
        // 1.7.2 (ADR-0106): never restart into an update while Drive uploads are left.
        uploadsBusy: () => runningOn || (exitControl?.hasWork() ?? false),
        // 1.8.0 (ADR-0109 §5): the real-Mac update test's feed on this computer, if one is set.
        testFeed: testUpdateFeed(process.env.KITE_TEST_UPDATE_FEED, readTestFeedFile()),
        // ADR-0185: every updater event and decision goes to the shell log.
        log: (event, fields) => shellLog?.log(event, fields),
        // ADR-0185: the tray offers "Restart to update" once one is downloaded.
        onReadyChange: () => refreshUpdateTray(),
        // ADR-0186: every state change reaches the page's update notice (and the tray).
        onStatus: () => refreshUpdateTray(),
        // ADR-0185: this process's view of the call (it also ends a call whose page crashed).
        isCallActive: () => callActive,
      });
    }
    // ADR-0186: the home panel's update notice. Nothing comes from the page but the request; the sender is checked.
    ipcMain.handle(UPDATE_STATE_CHANNEL, (event) => {
      if (!isKiteSender(event, config.allowedOrigin))
        throw new Error('Only the Kite page can do this');
      return updateStateForPage();
    });
    ipcMain.handle(UPDATE_CHECK_CHANNEL, async (event) => {
      if (!isKiteSender(event, config.allowedOrigin))
        throw new Error('Only the Kite page can do this');
      await updater?.checkFromPage();
      const state = updateStateForPage();
      shellLog?.log('update-manual-check', { outcome: state.phase, via: 'page' });
      return state;
    });
    ipcMain.handle(UPDATE_RESTART_CHANNEL, (event) => {
      if (!isKiteSender(event, config.allowedOrigin))
        throw new Error('Only the Kite page can do this');
      const result = updater?.restartToUpdate('page') ?? 'none';
      refreshUpdateTray();
      return result;
    });
    // macOS convention: clicking the Dock icon re-opens a window if none is open.
    app.on('activate', showFront);
  });

  // Global shortcuts must be released before the app exits (Electron docs). 1.5.0: open recordings
  // are closed with what they hold; the next start finalises them.
  app.on('will-quit', () => {
    prepared.release();
    hotkeys?.releaseAll();
    recordings?.manager.closeAllNow();
  });

  // Quit when the window is closed, except on macOS, where apps stay in the Dock.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

start();
