/**
 * File: apps/web/src/platform/desktop.ts
 * Purpose: The Platform implementation used when Kite runs inside the desktop app (Electron).
 *          It wraps `window.kiteDesktop`, the bridge exposed by the shell's preload script.
 *          It reports the shell version and OS, opens the microphone (Day 1) and the other side as
 *          system audio (Day 2), the hotkeys (Day 4), and screenshots, the compact live window and
 *          its screen-share protection through the shell (Day 5), and the overlay's presets,
 *          page-driven resizing and modes (v1.0.2, ADR-0035), and meeting recording (1.5.0, ADR-0068,
 *          recording.ts).
 * Used by: src/platform/index.ts (getPlatform)
 * Depends on: @kite/shared (KiteDesktopApi), src/platform/types.ts, errors.ts, media.ts,
 *             keymap.ts
 * Architecture: docs/architecture/kite-architecture-v3.1.md §3.3 (desktop column), §7.3
 */
import type {
  DesktopOs,
  HotkeyStatus,
  KiteDesktopApi,
  OverlayLayout,
  OverlayMode,
  OverlayPreset,
  OverlayResizeStep,
  ScreenshotPick,
  ScreenshotRequest,
  ScreenshotScreen,
  ShareProtectionState,
  WindowControlAction,
} from '@kite/shared';
import { LINK_CODE_PATTERN, worksInPage } from '@kite/shared';
import { installDesktopDocument } from './desktopDocument';
import { CaptureError } from './errors';
import { listenForAskKite, listenForHotkeys } from './keymap';
import { desktopDriveHost } from './drive';
import { desktopRecordingHost } from './recording';
import {
  defaultOutputKind,
  listMicrophones,
  openMicrophone,
  requestDisplayMedia,
  stopAllTracks,
  watchBatteryState,
  type DisplayCaptureOptions,
} from './media';
import type { DesktopUpdatesHost, MacPermissionsHost, Platform } from './types';

/**
 * What the desktop page asks for. The shell (apps/desktop/src/media.ts) answers for the Kite
 * origin only, with the primary screen plus system-audio loopback and no picker. Video is
 * required by getDisplayMedia.
 *
 * v1.4 (ADR-0062): the loopback track asks for no audio processing. With `audio: true`, Chromium
 * reported echo cancellation, noise suppression and auto gain all on for it (measured 9 Nov 2026,
 * Electron 44.9.3, track.getSettings()). The other side's sound is already clean digital audio; noise
 * suppression and gain changes only take away from it, and published studies found noise suppression
 * raises speech-to-text errors. A shell that cannot apply them ignores the request.
 */
export const DESKTOP_DISPLAY_OPTIONS: DisplayCaptureOptions = {
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  video: true,
};

/**
 * Message when the OS gave no audio track (macOS before 14.2 cannot capture system audio for the app;
 * 1.8.0, ADR-0111).
 *
 * @param os The desktop OS.
 * @returns Text for the user.
 */
function noSystemAudioMessage(os: DesktopOs): string {
  return os === 'mac'
    ? 'This version of macOS can’t share your computer’s sound with Paramount AI (macOS 14.2 or later is needed). Use Paramount AI in Chrome and share the meeting tab with its audio instead.'
    : 'Paramount AI couldn’t capture your computer’s sound. Use Paramount AI in Chrome and share the meeting tab with its audio instead.';
}

/**
 * Message when the audio track arrived already ended. On macOS 14.2+ that means the "System
 * Audio Recording" permission is missing or denied (Electron's desktopCapturer docs: the track
 * is created ended and never delivers sound, with no error).
 *
 * @param os The desktop OS.
 * @returns Text for the user.
 */
function endedAudioMessage(os: DesktopOs): string {
  return os === 'mac'
    ? 'Paramount AI is not allowed to record system audio. Allow Paramount AI under System Settings → Privacy & Security → Screen & System Audio Recording, then quit and reopen Paramount AI and connect again.'
    : 'Paramount AI couldn’t capture your computer’s sound. Try again; if it keeps failing, use Paramount AI in Chrome and share the meeting tab with its audio.';
}

/**
 * The macOS permission host over the bridge (1.8.0, ADR-0111), or null on Windows and in an older shell.
 *
 * @param bridge The shell's bridge.
 * @returns The host, or null.
 * Called from: createDesktopPlatform(); tests
 */
export function desktopMacPermissions(bridge: KiteDesktopApi): MacPermissionsHost | null {
  const { macPermissions, requestMacPermission, openMacPrivacySettings, relaunchApp } = bridge;
  if (
    bridge.os !== 'mac' ||
    !macPermissions ||
    !requestMacPermission ||
    !openMacPrivacySettings ||
    !relaunchApp
  ) {
    return null;
  }
  return {
    read: () => macPermissions(),
    request: (kind) => requestMacPermission(kind),
    openSettings: (kind) => openMacPrivacySettings(kind),
    relaunch: () => relaunchApp(),
  };
}

/**
 * ADR-0186: the desktop updater over the bridge, or null in a shell before Windows 1.7.25 / Mac 1.8.22.
 *
 * @param bridge The shell's bridge.
 * @returns The host, or null.
 * Called from: createDesktopPlatform(); tests
 */
export function desktopUpdates(bridge: KiteDesktopApi): DesktopUpdatesHost | null {
  const { getUpdateState, onUpdateState, checkForUpdates, restartToUpdate } = bridge;
  if (!getUpdateState || !onUpdateState || !checkForUpdates || !restartToUpdate) return null;
  return {
    get: () => getUpdateState(),
    subscribe: (handler) => onUpdateState(handler),
    check: () => checkForUpdates(),
    restart: () => restartToUpdate(),
  };
}

/** How a Mac 1.8.1 / Windows 1.7.5 shell may say it chose the screen. */
const SCREEN_PICKS: readonly ScreenshotPick[] = ['pointer', 'window', 'overlay', 'other'];

/**
 * Mac 1.8.1 / Windows 1.7.5: the screen a shell screenshot came from, checked. An older shell (Windows 1.7.4, Mac
 * 1.8.0) sends none: null, and the page then shows no screen number and no "Wrong screen?".
 *
 * @param value The result's `screen` field.
 * @returns The screen, or null when absent or malformed.
 * Called from: captureScreenshot() below; tests
 */
export function screenOf(value: unknown): ScreenshotScreen | null {
  const screen = value as Partial<ScreenshotScreen> | null | undefined;
  if (
    !screen ||
    typeof screen.id !== 'string' ||
    screen.id.length > 20 ||
    !Number.isInteger(screen.number) ||
    !Number.isInteger(screen.count) ||
    screen.number! < 1 ||
    screen.number! > screen.count! ||
    !SCREEN_PICKS.includes(screen.picked as ScreenshotPick)
  ) {
    return null;
  }
  return { id: screen.id, number: screen.number!, count: screen.count!, picked: screen.picked! };
}

/** The desktop Platform, plus details about the shell that only exist on desktop. */
export interface DesktopPlatform extends Platform {
  /** Always 'desktop'. */
  kind: 'desktop';
  /** Version of the desktop shell, for example '0.1.0' (shown in the sidebar, Stage 5). */
  version: string;
  /** Operating system the shell runs on. */
  os: DesktopOs;
}

/** Protection state reported where it cannot be applied. */
const UNSUPPORTED_PROTECTION: ShareProtectionState = { on: false, supported: false };

/** A hotkey seen twice within this many ms (global shortcut and in-page key) counts once. */
const DUPLICATE_PRESS_MS = 150;

/** ADR-0149: while a call key is taken, the page asks the shell again this often, ms (the shell retries every 10 s). */
export const TAKEN_RECHECK_MS = 15_000;

/**
 * Turns an Electron accelerator into the label users know.
 *
 * @param accelerator For example 'CommandOrControl+Left'.
 * @param os          The desktop OS.
 * @returns For example '⌘←' on macOS or 'Ctrl+←' on Windows.
 * Called from: onHotkey() (taken shortcuts); tests
 */
export function acceleratorLabel(accelerator: string, os: DesktopOs): string {
  const keys: Record<string, string> = { Left: '←', Right: '→', Enter: 'Enter' };
  const parts = accelerator.split('+').map((part) => {
    if (part === 'CommandOrControl') return os === 'mac' ? '⌘' : 'Ctrl';
    // ADR-0110: a Mac's keys name ⌃ (Control), ⌘ (Command) and ⌥ (Option) themselves.
    if (part === 'Control') return os === 'mac' ? '⌃' : 'Ctrl';
    if (part === 'Command') return '⌘';
    if (part === 'Alt') return os === 'mac' ? '⌥' : 'Alt';
    if (part === 'Shift') return os === 'mac' ? '⇧' : 'Shift';
    return keys[part] ?? part;
  });
  return os === 'mac' ? parts.join('') : parts.join('+');
}

/**
 * Builds the desktop Platform around the bridge object from the shell.
 * A factory (instead of a module-level constant) because `window` does not exist while Next.js
 * renders on the server, so the bridge can only be read once the code runs in the page.
 *
 * @param bridge The `window.kiteDesktop` object exposed by apps/desktop/src/preload.ts.
 * @returns A DesktopPlatform backed by that bridge.
 * Called from: getPlatform() in src/platform/index.ts
 */
export function createDesktopPlatform(bridge: KiteDesktopApi): DesktopPlatform {
  /**
   * ADR-0180 (amended 8 Dec 2026): settles once the shell has turned the call's keys on (onHotkey()). The shell holds
   * the Compass key only during a call, and turning the call's keys on releases it, so Compass asks after this.
   */
  let callKeysOn: Promise<void> = Promise.resolve();
  /**
   * Does nothing (a settled promise's value is not needed).
   *
   * @returns undefined.
   */
  const noop = () => undefined;
  return {
    kind: 'desktop',
    // Already in the desktop app: sessions open directly, without the Choose platform dialog.
    offersPlatformChoice: false,
    version: bridge.version,
    os: bridge.os,
    shellLog: (event, fields) => bridge.shellLog?.(event, fields),

    // The page calls getUserMedia exactly as in a browser; the shell grants the microphone
    // permission for the Kite origin only (Stage 5, security.ts). Needed on Day 1 for the
    // speech-to-text spike inside the desktop app (Stage 6).
    getMicStream: openMicrophone,
    listMicrophones,
    watchBattery: watchBatteryState,
    outputKind: defaultOutputKind,

    /**
     * The snap zone under the pointer (a shell before 1.1.0 draws no zones).
     *
     * @param handler Called with the zone.
     * @returns A function that stops listening.
     */
    onSnapZone(handler) {
      return bridge.onSnapZone?.(handler) ?? (() => undefined);
    },

    /**
     * System audio ("Them"): getDisplayMedia, answered by the shell with loopback and no picker.
     * The video track is stopped and removed at once: it is not needed (Day 5 screenshots use
     * the shell's desktopCapturer instead), and a live screen capture would only cost CPU.
     *
     * @returns The audio-only stream, with source 'system-loopback'.
     */
    async getOtherSideStream() {
      const stream = await requestDisplayMedia(DESKTOP_DISPLAY_OPTIONS, 'desktop', bridge.os);
      for (const track of stream.getVideoTracks()) {
        track.stop();
        stream.removeTrack(track);
      }
      const audio = stream.getAudioTracks();
      if (audio.length === 0) {
        throw new CaptureError('not-supported', noSystemAudioMessage(bridge.os));
      }
      if (audio.every((track) => track.readyState === 'ended')) {
        stopAllTracks(stream);
        throw new CaptureError('permission-denied', endedAudioMessage(bridge.os));
      }
      return { stream, source: 'system-loopback' as const };
    },

    /**
     * Day 5: a screenshot taken by the shell already scaled to ≤ 1,568 px (apps/desktop/src/screenshot.ts). Mac
     * 1.8.1 / Windows 1.7.5: the display under the mouse pointer, and which screen it was; an older shell takes the
     * display under its window, ignores the request and names no screen (feature-detected by the result).
     *
     * @param request "Wrong screen?": the screen not to take (sent only when given, so a call without it is the
     *                same as before).
     * @returns The PNG as a Blob (in memory only), and its screen or null.
     * @throws CaptureError: 'not-supported' (a desktop app from before Day 5),
     *         'permission-denied' (macOS Screen Recording), or 'failed'.
     */
    async captureScreenshot(request?: ScreenshotRequest) {
      if (!bridge.captureScreenshot) {
        throw new CaptureError(
          'not-supported',
          'This version of the Paramount AI desktop app cannot take screenshots. Install the latest version.',
        );
      }
      const result = await (request
        ? bridge.captureScreenshot(request)
        : bridge.captureScreenshot());
      if (result.ok) {
        return {
          image: new Blob([result.png.slice()], { type: 'image/png' }),
          screen: screenOf(result.screen),
        };
      }
      if (result.code === 'permission-denied') {
        throw new CaptureError(
          'permission-denied',
          'Paramount AI needs the Screen Recording permission: System Settings → Privacy & Security → Screen Recording → turn on Paramount AI, then reopen Paramount AI.',
        );
      }
      throw new CaptureError('failed', 'Paramount AI could not take a screenshot. Try again.');
    },

    /**
     * The shell opens the compact live window (frameless, always on top, shown without focus).
     *
     * @param sessionId The session to show.
     * @throws CaptureError('not-supported') in a desktop app from before Day 5.
     */
    async openCompactView(sessionId: string) {
      if (!bridge.openCompactView) {
        throw new CaptureError(
          'not-supported',
          'This version of the Paramount AI desktop app has no compact view. Install the latest version.',
        );
      }
      await bridge.openCompactView(sessionId);
    },

    /**
     * Closes the compact live window (End).
     *
     * @returns Resolves when closed.
     */
    async closeCompactView() {
      await bridge.closeCompactView?.();
    },

    /**
     * Whether this shell can change the overlay window (older shells cannot).
     *
     * @returns True when it has the controls.
     */
    overlayWindowControls() {
      return typeof bridge.setOverlayOpacity === 'function';
    },

    /**
     * Sets the overlay window's opacity (older shells ignore it).
     *
     * @param opacity 0–1.
     */
    setOverlayOpacity(opacity: number) {
      void bridge.setOverlayOpacity?.(opacity).catch(() => undefined);
    },

    /**
     * Collapses or opens the overlay window (older shells ignore it).
     *
     * @param collapsed True to collapse.
     */
    setOverlayCollapsed(collapsed: boolean) {
      void bridge.setOverlayCollapsed?.(collapsed).catch(() => undefined);
    },

    /**
     * Whether this shell can place, resize and switch the overlay (1.0.2 and later, ADR-0035).
     *
     * @returns True when it has all four methods.
     */
    overlayPlacement() {
      return (
        typeof bridge.placeOverlay === 'function' &&
        typeof bridge.getOverlayPreset === 'function' &&
        typeof bridge.resizeOverlay === 'function' &&
        typeof bridge.setOverlayMode === 'function'
      );
    },

    /**
     * Puts the overlay at a preset place (older shells ignore it).
     *
     * @param preset Where.
     */
    placeOverlay(preset: OverlayPreset) {
      void bridge.placeOverlay?.(preset).catch(() => undefined);
    },

    /**
     * The remembered overlay preset.
     *
     * @returns The preset, or null on an older shell or when the shell does not answer.
     */
    async getOverlayPreset() {
      if (!bridge.getOverlayPreset) return null;
      return bridge.getOverlayPreset().catch(() => null);
    },

    /**
     * One step of resizing the overlay from an edge (older shells ignore it).
     *
     * @param step The step.
     */
    resizeOverlay(step: OverlayResizeStep) {
      void bridge.resizeOverlay?.(step).catch(() => undefined);
    },

    /**
     * Switches the overlay's mode. A shell before 1.0.2 has no modes: it can only collapse the
     * overlay ('collapsed') and open it again ('full'); the script bar then stays full size.
     *
     * @param mode The mode.
     */
    setOverlayMode(mode: OverlayMode) {
      if (bridge.setOverlayMode) {
        void bridge.setOverlayMode(mode).catch(() => undefined);
      } else if (mode === 'collapsed' || mode === 'full') {
        void bridge.setOverlayCollapsed?.(mode === 'collapsed').catch(() => undefined);
      }
    },

    /**
     * The link's one-time sign-in code, where this shell has one (1.3.0 and later, ADR-0052). Only a
     * well-formed code is passed on.
     *
     * @returns The code, or null.
     */
    async consumeLinkCode() {
      const code = await bridge.consumeLinkCode?.().catch(() => null);
      return typeof code === 'string' && LINK_CODE_PATTERN.test(code) ? code : null;
    },

    /**
     * Whether this shell has the home panel's calls (1.1.0 and later, ADR-0041).
     *
     * @returns True when it has them.
     */
    hasHomePanel() {
      return (
        typeof bridge.openPagesWindow === 'function' && typeof bridge.windowControl === 'function'
      );
    },

    /**
     * Opens a Kite page: through the shell where it can (a page must not navigate the window running
     * a call), otherwise in this window, as a shell before 1.1.0 expects.
     *
     * @param path The page's path.
     */
    openPagesWindow(path: string) {
      // An older shell refuses a page it does not know (for example /help): the system browser opens it.
      if (bridge.openPagesWindow) {
        void bridge.openPagesWindow(path).catch(() => window.open(path, '_blank', 'noopener'));
      } else {
        window.location.assign(path);
      }
    },

    /**
     * Opens the window that runs a call on a session's live page: minimised in 1.3.0, otherwise as any
     * page (the 1.1.0 and 1.2.0 main window, in front).
     *
     * @param sessionId The session.
     */
    openCallWindow(sessionId: string) {
      if (bridge.openCallWindow) {
        // An older 1.3.0 build that refuses: the page opens the way every shell knows.
        void bridge
          .openCallWindow(sessionId)
          .catch(() => this.openPagesWindow(`/live/${encodeURIComponent(sessionId)}`));
        return;
      }
      this.openPagesWindow(`/live/${encodeURIComponent(sessionId)}`);
    },

    /**
     * ADR-0160: opens the call window ahead of Connect, where this shell can (older ones do nothing).
     *
     * @param sessionId The session on the Connect card.
     */
    prepareCallWindow(sessionId: string) {
      void bridge.prepareCallWindow?.(sessionId).catch(() => undefined);
    },

    /** ADR-0160: lets it go again, where this shell can. */
    releaseCallWindow() {
      void bridge.releaseCallWindow?.().catch(() => undefined);
    },

    /**
     * Asks for the home panel's size (desktop 1.3.0; older shells keep theirs).
     *
     * @param width  Width, CSS px.
     * @param height Height, CSS px.
     */
    sizePanel(width: number, height: number) {
      void bridge.sizePanel?.({ width, height }).catch(() => undefined);
    },

    /**
     * Lets clicks pass through the overlay's gaps (desktop 1.3.0; older shells keep the window
     * clickable).
     *
     * @param through True to pass clicks through.
     */
    setOverlayClickThrough(through: boolean) {
      void bridge.setOverlayClickThrough?.(through).catch(() => undefined);
    },

    /** Gives the keyboard back to the app behind the overlay (desktop 1.3.2; older shells keep it). */
    releaseOverlayFocus() {
      void bridge.releaseOverlayFocus?.().catch(() => undefined);
    },

    /**
     * Whether the shell has the overlay's six positions (1.3.0 and later).
     *
     * @returns True when it has the three position methods.
     */
    overlayPositions() {
      return (
        typeof bridge.getOverlayPosition === 'function' &&
        typeof bridge.setOverlayPosition === 'function' &&
        typeof bridge.onOverlayPosition === 'function'
      );
    },

    /**
     * The open overlay's position.
     *
     * @returns The position, or null on an older shell or when the shell does not answer.
     */
    async getOverlayPosition() {
      if (!bridge.getOverlayPosition) return null;
      return bridge.getOverlayPosition().catch(() => null);
    },

    /**
     * Puts the open overlay at a position (older shells ignore it).
     *
     * @param preset Where.
     */
    setOverlayPosition(preset: OverlayPreset) {
      void bridge.setOverlayPosition?.(preset).catch(() => null);
    },

    /**
     * Listens for the overlay's position.
     *
     * @param handler Called with the position.
     * @returns A function that stops listening.
     */
    onOverlayPosition(handler: (preset: OverlayPreset) => void) {
      return bridge.onOverlayPosition?.(handler) ?? (() => undefined);
    },

    /**
     * Keeps the page's popups inside its window (platform/desktopDocument.ts).
     */
    keepPopupsInWindow() {
      installDesktopDocument();
    },

    /**
     * Minimises or closes this window (older shells ignore it).
     *
     * @param action What to do.
     */
    windowControl(action: WindowControlAction) {
      void bridge.windowControl?.(action).catch(() => undefined);
    },

    /**
     * Whether the overlay's window fits its panels (1.1.0 and later).
     *
     * @returns True when it does.
     */
    overlayFitsPanels() {
      return typeof bridge.setOverlayLayout === 'function';
    },

    /**
     * Whether this shell can make the icon (1.2.0 and later).
     *
     * @returns True when it can.
     */
    overlayIconMode() {
      return typeof bridge.moveOverlay === 'function';
    },

    /**
     * Moves the overlay, where this shell can.
     *
     * @param dx Pixels to the right.
     * @param dy Pixels down.
     */
    moveOverlay(dx: number, dy: number) {
      void bridge.moveOverlay?.(dx, dy).catch(() => undefined);
    },

    /**
     * Holds the chat bar's screenshot shortcut, where this shell can.
     *
     * @param on True while the chat bar is open.
     */
    setChatHotkey(on: boolean) {
      void bridge.setChatHotkey?.(on).catch(() => undefined);
    },

    /**
     * ADR-0082: holds Escape while a voice question listens, where this shell can (1.6.4).
     *
     * @param on True while a voice question listens.
     */
    setVoiceCancelHotkey(on: boolean) {
      void bridge.setVoiceCancelHotkey?.(on).catch(() => undefined);
    },

    /**
     * ADR-0166: holds the Transcript key in a call with Compass, where this shell can (Windows 1.7.11, Mac 1.8.7).
     *
     * @param on True while Compass is on in the call.
     */
    setTranscriptHotkey(on: boolean) {
      void bridge.setTranscriptHotkey?.(on).catch(() => undefined);
    },
    /**
     * Manual Compass: holds or releases the Compass key (Ctrl+Alt+C, ⌘⌥C) from any app. ADR-0180 (amended 8 Dec
     * 2026): asked only after the call's keys are on (callKeysOn), because the shell holds it only during a call and
     * turning the call's keys on releases it.
     *
     * @param on True while Compass is allowed and on in the call.
     * @returns Whether the shell holds it (false: another app does), or null when unknown (an older shell, a release,
     *          no call).
     */
    setCompassHotkey(on: boolean) {
      return callKeysOn
        .then(() => bridge.setCompassHotkey?.(on))
        .then((status) =>
          status && typeof status.registered === 'boolean' ? status.registered : null,
        )
        .catch(() => null);
    },
    /**
     * ADR-0201: the Compass quick-question keys from every app, asked for by the overlay's Compass panel. Not chained
     * to callKeysOn: the overlay's page never turns the call's keys on (the call page does), and the shell keeps the
     * request until they are on. Older shells (no method) hold nothing.
     *
     * @param on True while the panel is open and Compass is usable.
     * @returns True when all five are held, false when another app holds some, null when none is held or unknown.
     */
    setCompassQuickKeys(on: boolean) {
      if (!bridge.setCompassQuickKeys) return Promise.resolve(null);
      return bridge
        .setCompassQuickKeys(on)
        .then((held) => (typeof held === 'boolean' ? held : null))
        .catch(() => null);
    },
    /**
     * ADR-0201: presses of the Compass quick-question keys (older shells send none).
     *
     * @param handler Gets the question's number, 1 to 5.
     * @returns Stops listening.
     */
    onCompassQuick(handler: (number: number) => void) {
      return bridge.onCompassQuick?.(handler) ?? (() => undefined);
    },
    /**
     * ADR-0203: the overlay resized by its own border (older shells send nothing).
     *
     * @param handler Gets each resize step.
     * @returns Stops listening.
     */
    onOverlayEdgeDrag(handler: (step: OverlayResizeStep) => void) {
      return bridge.onOverlayEdgeDrag?.(handler) ?? (() => undefined);
    },

    /**
     * ADR-0101: the desktop app holds the voice shortcut from every app: nothing to tell.
     *
     * @returns null.
     */
    voiceShortcutHint() {
      return null;
    },

    /**
     * Tells the window which panels are open (older shells ignore it).
     *
     * @param layout The open panels.
     */
    setOverlayLayout(layout: OverlayLayout) {
      void bridge.setOverlayLayout?.(layout).catch(() => undefined);
    },

    /** Minimises the main window (older shells ignore it). */
    minimizeMainWindow() {
      void bridge.minimizeMainWindow?.().catch(() => undefined);
    },

    /**
     * Brings the full call window forward (v1.0.4). A shell before 1.0.4 cannot: closing the overlay
     * brings the main window back there.
     *
     * @returns Resolves when done.
     */
    async showCallWindow() {
      if (bridge.showCallWindow) await bridge.showCallWindow();
      else await bridge.closeCompactView?.();
    },

    /**
     * Which global shortcuts another app already uses.
     *
     * @returns The statuses, or null on a shell that cannot check.
     */
    async checkHotkeys() {
      return bridge.checkHotkeys ? bridge.checkHotkeys() : null;
    },

    /**
     * The Ask Kite shortcut: from the shell, which holds it for as long as the app runs, and while
     * this window has focus. A press that reaches both is handled once. An older shell has only
     * the in-page one.
     *
     * @param handler Called each time it is pressed.
     * @returns A function that stops listening.
     */
    onAskKiteHotkey(handler) {
      let lastAt = -Infinity;
      const once = () => {
        const now = performance.now();
        if (now - lastAt < DUPLICATE_PRESS_MS) return;
        lastAt = now;
        handler();
      };
      const stopPage = listenForAskKite(window, bridge.os === 'mac', once);
      const stopGlobal = bridge.onHotkey?.((action) => {
        if (action === 'ask-kite') once();
      });
      return () => {
        stopPage();
        stopGlobal?.();
      };
    },

    /**
     * The in-page shortcuts on another window (the overlay).
     *
     * @param target  The window.
     * @param handler Called with each action.
     * @returns A function that stops listening.
     */
    listenForFocusedHotkeys(target, handler) {
      return listenForHotkeys(target, bridge.os === 'mac', handler);
    },

    /**
     * Tells the shell whether a call is live (older shells without it ignore the call).
     *
     * @param active True while connected.
     */
    setCallActive(active: boolean) {
      bridge.setCallActive?.(active);
    },

    // v1.0.1 (ADR-0034): present only when this desktop app has the four methods; a failed call
    // reads as "the engine failed", so the page keeps the live engine's line.
    accurate:
      bridge.accurateStatus &&
      bridge.accurateDownload &&
      bridge.accurateRemove &&
      bridge.accurateTranscribe
        ? {
            status: () => bridge.accurateStatus!(),
            download: () => bridge.accurateDownload!(),
            cancel: () =>
              bridge.accurateCancel ? bridge.accurateCancel() : bridge.accurateStatus!(),
            remove: () => bridge.accurateRemove!(),
            transcribe: (samples: Float32Array) =>
              bridge.accurateTranscribe!(samples).catch(() => ({
                ok: false as const,
                code: 'engine' as const,
              })),
          }
        : null,

    // 1.5.0 (ADR-0068): meeting recording, when this shell has every recording method.
    recording: desktopRecordingHost(bridge),

    // 1.8.0 (ADR-0111): the macOS permissions, in a Mac shell that has the four methods.
    macPermissions: desktopMacPermissions(bridge),

    // ADR-0186: the in-app update notice, in a shell that has the four update methods.
    updates: desktopUpdates(bridge),

    // 1.6.0 (ADR-0072): Drive uploads of recordings and native notifications, when this shell has them.
    drive: desktopDriveHost(bridge),

    /**
     * Google's pages cannot open in the shell (it loads only the Kite address).
     *
     * @returns False.
     */
    driveSetupHere: () => false,

    /**
     * Opens the web app's page in the system browser: the shell sends every window.open of an http(s)
     * address there (security.ts), where the person is signed in to Kite and Google.
     *
     * @param path The web app's path.
     */
    openDriveSetup(path: string) {
      window.open(new URL(path, window.location.origin).toString(), '_blank', 'noopener');
    },

    /**
     * The hotkeys: the shell's global shortcuts (work from any app, Stage 8) and the in-page
     * shortcuts (while the Kite window has focus; the only ones in a desktop app installed
     * before Day 4, whose bridge has no onHotkey). A key press that reaches both is handled
     * once.
     *
     * @param handler Receives each hotkey action.
     * @param onTaken Receives the shortcuts another app already uses, as labels.
     * @returns A function that stops listening and releases the global shortcuts.
     */
    onHotkey(handler, onTaken) {
      let last: { action: string; at: number } | null = null;
      const once = (action: Parameters<typeof handler>[0], via: 'global' | 'page') => {
        const now = performance.now();
        // The same action within 150 ms is one key press seen twice (global and in-page).
        if (last && last.action === action && now - last.at < DUPLICATE_PRESS_MS) return;
        last = { action, at: now };
        // ADR-0145: where it came from, for the call log.
        handler(action, via);
      };
      const stopPage = listenForHotkeys(window, bridge.os === 'mac', (action) =>
        once(action, 'page'),
      );
      const stopGlobal = bridge.onHotkey?.((action) => once(action, 'global'));
      let active = true;
      /** ADR-0149: whether a taken key (or a key app) was reported, so a later all-clear is reported too. */
      let reported = false;
      /** ADR-0149: the call's own keys (a check also lists Transcript's and Ask AI's, which are not the call's). */
      let callActions: ReadonlySet<string> = new Set();
      /** ADR-0149: the re-check while a key is taken. */
      let recheck: ReturnType<typeof setInterval> | null = null;
      /**
       * Tells the page which of the call's keys another app holds (and, on a Mac, which key apps run).
       *
       * @param statuses The shell's statuses.
       * @returns How many of the call's keys are taken.
       */
      const report = (statuses: readonly HotkeyStatus[]): number => {
        const taken = statuses.filter(
          (status) => callActions.has(status.action) && !status.registered,
        );
        const keyApps = statuses.find((status) => status.action === 'answer')?.sharedWith ?? [];
        if (!active || (taken.length === 0 && keyApps.length === 0 && !reported))
          return taken.length;
        reported = taken.length > 0 || keyApps.length > 0;
        // ADR-0076 (G4): the Answer shortcut is named apart, for the overlay's lasting warning.
        const answer = taken.find((status) => status.action === 'answer');
        // ADR-0110 (amended 25 Nov 2026): the page handles some of them itself (they still work with
        // Paramount AI in front); the rest (show or hide, moves, Click-through, Rec) then do not work.
        const label = (status: HotkeyStatus) => acceleratorLabel(status.accelerator, bridge.os);
        onTaken?.(
          taken.filter((status) => worksInPage(status.action)).map(label),
          answer ? acceleratorLabel(answer.accelerator, bridge.os) : null,
          taken.filter((status) => !worksInPage(status.action)).map(label),
          // ADR-0055 (amended 26 Nov 2026): by action, so the page knows when Click-through's key is taken.
          taken.map((status) => status.action),
          // ADR-0149 (Mac 1.8.4): the key apps running, which may take the Answer key.
          keyApps,
        );
        return taken.length;
      };
      const enabling = bridge.setHotkeysEnabled?.(true);
      // ADR-0180 (amended 8 Dec 2026): the Compass key waits for this (setCompassHotkey()).
      callKeysOn = enabling ? enabling.then(noop, noop) : Promise.resolve();
      enabling
        ?.then((statuses) => {
          callActions = new Set(statuses.map((status) => status.action));
          if (report(statuses) === 0 || !bridge.checkHotkeys) return;
          // ADR-0149: the shell tries a taken key again during the call (desktop 1.8.4 / 1.7.7); a check now and
          // then shows the page when it came free, so its warning goes away. An older shell answers the same.
          recheck = setInterval(() => {
            void bridge
              .checkHotkeys?.()
              .then((now) => {
                if (report(now) === 0 && recheck) {
                  clearInterval(recheck);
                  recheck = null;
                }
              })
              .catch(() => undefined);
          }, TAKEN_RECHECK_MS);
        })
        .catch(() => undefined);
      return () => {
        active = false;
        if (recheck) clearInterval(recheck);
        stopPage();
        stopGlobal?.();
        void bridge.setHotkeysEnabled?.(false).catch(() => undefined);
      };
    },

    /**
     * The hotkeys' modifier for labels.
     *
     * @returns '⌘' on macOS, 'Ctrl+' on Windows and Linux.
     */
    hotkeyModifier() {
      return bridge.os === 'mac' ? '⌘' : 'Ctrl+';
    },

    /**
     * The desktop app runs on Windows and macOS computers: live calls always work.
     *
     * @returns True.
     */
    supportsLiveCalls() {
      return true;
    },

    /**
     * setContentProtection on the compact window, through the shell (remembered there).
     *
     * @param on True to hide the compact window from screen sharing.
     * @returns The new state; unsupported in a desktop app from before Day 5.
     */
    async setShareProtection(on: boolean) {
      return bridge.setShareProtection ? bridge.setShareProtection(on) : UNSUPPORTED_PROTECTION;
    },

    /**
     * The shell's remembered protection setting.
     *
     * @returns The state; unsupported in a desktop app from before Day 5.
     */
    async getShareProtection() {
      return bridge.getShareProtection ? bridge.getShareProtection() : UNSUPPORTED_PROTECTION;
    },
  };
}
