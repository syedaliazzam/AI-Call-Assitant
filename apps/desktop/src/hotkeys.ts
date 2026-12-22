/**
 * File: apps/desktop/src/hotkeys.ts
 * Purpose: The desktop app's global shortcuts (architecture §7.3; ADR-0029): Electron
 *          globalShortcut with the default accelerators. Answer, Screenshot, Chat (v1.1.0) and
 *          (v1.0.2, ADR-0035) the script bar are forwarded to the Kite page as `kite:hotkey` messages
 *          (preload.ts hands them to
 *          window.kiteDesktop.onHotkey); showing, hiding and moving the overlay is done by the
 *          shell itself. The page turns them on for a live call and off at End
 *          (`kite:set-hotkeys`, from the Kite origin only); they are also released when the app
 *          quits. A shortcut another app already uses is reported back, so the page can say which
 *          one, and Settings can check them all before a call (`kite:check-hotkeys`). Click-through
 *          (v1.3.2, ADR-0061: Ctrl+Alt+X) goes to the page like the script bar. 1.6.4 (ADR-0082): the
 *          screenshot and voice question (Ctrl+Alt+Enter), Clear answers, Clear transcript, previous / next
 *          answer are held for the whole call too, and Escape only while a voice question
 *          listens. On macOS main.ts passes the Mac keys (globalHotkeys(true)): ⌘ for Ctrl from Mac 1.8.3
 *          (ADR-0139; ⌃ in 1.8.1 and 1.8.2). ADR-0139: on a Mac, Ask AI's key is held only during a call too
 *          (askKiteDuringCallOnly), so outside a call the app holds no key at all and every ⌘ key is the other
 *          apps'. Windows keeps Ask AI for as long as the app runs (ADR-0030). ADR-0149 (Mac 1.8.4, Windows 1.7.7): during
 *          a call a key another app held is tried again every RETRY_TAKEN_MS (on Windows it was never taken back), keys
 *          on, off, taken and regained go to the shell's log file, and on a Mac the running apps known to take global
 *          keys are named on the Answer key's status. ADR-0166 (Windows 1.7.11, Mac 1.8.7): the Transcript key is held
 *          only during a call and while the page asks (Compass on), so it works with Click-through on. ADR-0201
 *          (Windows 1.7.27, Mac 1.8.24): the Compass panel's quick-question keys (Ctrl+1 to Ctrl+5, ⌘1 to ⌘5) are held
 *          only while the overlay's page asks (its Compass panel open and usable), the call's keys are on and the
 *          overlay is shown; End, the overlay hiding or closing, and quitting release them. A press goes to the
 *          overlay's page, which asks the matching question as its button would.
 * Used by: src/main.ts (installHotkeys)
 * Depends on: electron (globalShortcut, ipcMain types), @kite/shared (DEFAULT_GLOBAL_HOTKEYS,
 *             HOTKEY_ACTIONS, HotkeyStatus), src/channels.ts
 * Architecture: docs/architecture/kite-architecture-v3.1.md §7.3 (hotkeys.ts); day-04-answers.md
 *               Stage 8
 *
 * Why only during a call: a global shortcut takes its keys away from every other app while it
 * is registered (Electron docs). Ctrl+Backspace / Ctrl+← / Ctrl+→ edit text everywhere: until 1.6.3 they
 * were never global; from 1.6.4 (ADR-0082, the developer's choice for ParakeetAI parity) they are held
 * during a call only, and released at End.
 * Electron's register() returns false, silently, when another app already holds a shortcut.
 */
import {
  ASK_KITE_HOTKEY,
  COMPASS_QUICK_HOTKEYS,
  DEFAULT_GLOBAL_HOTKEYS,
  GLOBAL_HOTKEYS,
  LEGACY_CONFLICT_HOTKEYS,
  TRANSCRIPT_HOTKEY,
  VOICE_CANCEL_HOTKEY,
  macKeys,
  type CallHotkey,
  type GlobalHotkey,
  type HotkeyStatus,
} from '@kite/shared';
import type { GlobalShortcut, IpcMain, IpcMainInvokeEvent } from 'electron';
import {
  CHAT_HOTKEY_CHANNEL,
  CHECK_HOTKEYS_CHANNEL,
  COMPASS_QUICK_KEYS_CHANNEL,
  HOTKEY_CHANNEL,
  SET_HOTKEYS_CHANNEL,
  TRANSCRIPT_HOTKEY_CHANNEL,
  COMPASS_HOTKEY_CHANNEL,
  VOICE_CANCEL_HOTKEY_CHANNEL,
} from './channels';

/** The global shortcuts and what they do. */
export interface HotkeyController {
  /**
   * Registers every shortcut (first releasing any registered earlier).
   *
   * @returns Whether each one could be registered.
   */
  enable(): HotkeyStatus[];
  /**
   * The screenshot and voice question's shortcut (Ctrl+Alt+Enter). 1.6.4 (ADR-0082): held for the whole call
   * with the others, so this only reports it; a page that still asks (every page does, for the shells from
   * 1.2.0 to 1.6.3) changes nothing.
   *
   * @param on True to ask for it.
   * @returns Its status during a call when asked for; otherwise null.
   */
  setChatSend(on: boolean): HotkeyStatus | null;
  /**
   * Holds or releases Escape while a voice question listens (1.6.4, ADR-0082; only during a call).
   *
   * @param on True while a voice question listens.
   * @returns Whether it could be registered, when turning it on; otherwise null.
   */
  setVoiceCancel(on: boolean): HotkeyStatus | null;
  /**
   * ADR-0166: holds or releases the Transcript key while Compass is on in a call (only during a call). Nothing
   * holds it otherwise: the overlay's own page reads it while the bars have focus.
   *
   * @param on True while Compass is on in the call.
   * @returns Whether it could be registered, when turning it on; otherwise null.
   */
  setTranscript(on: boolean): HotkeyStatus | null;
  /** Holds or releases Compass's native side-chat shortcut while manual Compass is enabled. */
  setCompass(on: boolean): HotkeyStatus | null;
  /**
   * ADR-0201: the overlay's page asks for (or gives up) the Compass quick-question keys (Ctrl+1 to Ctrl+5, ⌘1 to ⌘5),
   * while its Compass panel is open and Compass is usable. They are held only while this is asked, the call's keys
   * are on (enable() to disable()) and the overlay is shown (setOverlayShown); any one of those ending releases them.
   *
   * @param on True to ask for them, false to give them up.
   * @returns True when all five are held now, false when another app holds one or more, null when none is held.
   */
  setCompassQuick(on: boolean): boolean | null;
  /**
   * ADR-0201: tells the controller whether the overlay is shown with its panels (main.ts, from the overlay window's
   * show, hide, mode and close). Hidden or closed releases the Compass quick-question keys.
   *
   * @param shown True while the overlay is visible in its full (or script) mode.
   */
  setOverlayShown(shown: boolean): void;
  /**
   * ADR-0201: the Compass quick-question keys held now (for tests and the shell log).
   *
   * @returns Their accelerators; empty when none is held.
   */
  compassQuickHeld(): readonly string[];
  /** Releases every shortcut this controller registered. */
  disable(): void;
  /** True while the shortcuts are on. */
  enabled(): boolean;
  /**
   * Holds the Ask Kite shortcut for as long as the app runs (ADR-0030, Windows). disable() leaves it, unless the
   * controller holds it only during calls (ADR-0139, Mac), where enable() and disable() hold and release it.
   *
   * @returns Whether it could be registered.
   */
  enableAskKite(): HotkeyStatus;
  /** Releases everything, the Ask Kite shortcut too (the app is quitting). */
  releaseAll(): void;
  /**
   * Finds which shortcuts another app already uses (Settings). Outside a call it registers each
   * one for a moment and releases it again; during a call it reports the current state. v1.3.0
   * (ADR-0056): it also tries Transcript's keys (Ctrl+Alt+T) for a moment; another app holding them globally
   * would keep them from the bars. ADR-0166: while this app holds them (Compass), they are reported as held.
   *
   * @returns Whether each one can be registered.
   */
  check(): HotkeyStatus[];
  /**
   * ADR-0149: during a call, tries again each key another app held at the start (or since). On Windows a key
   * another app held at Connect was never taken back during that call, even after the other app let it go.
   *
   * @returns The keys registered now that were not before (none outside a call).
   */
  retryTaken(): HotkeyStatus[];
  /**
   * Holds the text-editing/navigation shortcuts only while the live overlay is fully shown.
   * Other call shortcuts remain registered, including Show/Hide so a hidden overlay can be restored.
   */
  setConflictKeysActive(active: boolean): void;
}

/** Keys whose normal text/browser behaviour must be restored while the overlay is hidden or collapsed. */
const CONFLICT_ACTIONS: ReadonlySet<CallHotkey> = new Set([
  'clear',
  'clear-transcript',
  'prev',
  'next',
]);

/** Mac 1.8.1: the keys of the two shortcuts outside the call set (ADR-0110 amended 27 Nov 2026; ⌘ from 1.8.3). */
export interface OwnKeys {
  /** Ask Kite's keys (held for as long as the app runs). */
  askKite: string;
  /** Transcript's keys (held only in a call with Compass, ADR-0166; Settings checks no other app holds them). */
  transcript: string;
}

/**
 * Creates the global-shortcut controller.
 *
 * @param globalShortcut Electron's globalShortcut (mocked in tests).
 * @param send           Carries out a shortcut (the page's actions go to the page, the overlay's
 *                       to the overlay window).
 * @param accelerators   The shortcuts (default DEFAULT_GLOBAL_HOTKEYS).
 * @param own            Ask Kite's and Transcript's keys (on a Mac the Mac's; default the Windows keys).
 * @param askKiteWithCall ADR-0139 (Mac 1.8.3): true to hold Ask Kite's key only during a call: enable() registers it
 *                       with the call's keys and disable() releases it. False (Windows, default): enableAskKite()
 *                       holds it for as long as the app runs.
 * @param sendQuick      ADR-0201: carries out a Compass quick-question key (its number, 1 to 5); absent in older
 *                       tests, where the keys are never held.
 * @returns The controller.
 * Called from: installHotkeys(); tests
 */
export function createHotkeys(
  globalShortcut: Pick<GlobalShortcut, 'register' | 'unregister'>,
  send: (action: GlobalHotkey) => void,
  accelerators: Readonly<Record<CallHotkey, string>> = DEFAULT_GLOBAL_HOTKEYS,
  own: OwnKeys = {
    askKite: ASK_KITE_HOTKEY,
    transcript: TRANSCRIPT_HOTKEY,
  },
  askKiteWithCall = false,
  sendQuick?: (number: number) => void,
): HotkeyController {
  /** The Ask Kite shortcut, once the app has asked for it. */
  let askKite: HotkeyStatus | null = null;
  /** Accelerators this controller registered (and so may release). */
  let registered: string[] = [];
  let on = false;
  let statuses: HotkeyStatus[] = [];
  /** 1.6.4 (ADR-0082): Escape, while a voice question listens. */
  let voiceCancel: HotkeyStatus | null = null;
  /** ADR-0166: the Transcript key, while the page asks for it (Compass on in the call). */
  let transcript: HotkeyStatus | null = null;
  let compass: HotkeyStatus | null = null;
  let conflictKeysActive = true;
  /** ADR-0201: the overlay's page asks for the Compass quick-question keys (its Compass panel is open and usable). */
  let quickWanted = false;
  /** ADR-0201: the overlay is shown with its panels (main.ts); it starts hidden, so nothing is held before it says. */
  let overlayShown = false;
  /** ADR-0201: the quick-question keys held now (accelerators). */
  let quickHeld: string[] = [];
  /** ADR-0201: whether every one of the five could be held, the last time they were asked for. */
  let quickAll = false;

  /** ADR-0201: releases the Compass quick-question keys, if held. */
  const releaseQuick = () => {
    for (const accelerator of quickHeld) globalShortcut.unregister(accelerator);
    quickHeld = [];
    quickAll = false;
  };

  /**
   * ADR-0201: holds the Compass quick-question keys when all three hold (asked for, a call's keys on, the overlay
   * shown) and releases them otherwise. Safe to call any number of times.
   */
  const syncQuick = () => {
    const wanted = quickWanted && on && overlayShown && sendQuick !== undefined;
    if (!wanted) {
      releaseQuick();
      return;
    }
    if (quickHeld.length > 0) return;
    // On a Mac the accelerators' CommandOrControl is ⌘, as for every other key here.
    COMPASS_QUICK_HOTKEYS.forEach((accelerator, index) => {
      let ok = false;
      try {
        ok = globalShortcut.register(accelerator, () => sendQuick?.(index + 1));
      } catch {
        // An accelerator the OS cannot register at all counts as unavailable.
        ok = false;
      }
      if (ok) quickHeld.push(accelerator);
    });
    quickAll = quickHeld.length === COMPASS_QUICK_HOTKEYS.length;
  };

  /** Releases Escape, if held. */
  const releaseVoiceCancel = () => {
    if (voiceCancel?.registered) globalShortcut.unregister(VOICE_CANCEL_HOTKEY);
    voiceCancel = null;
  };

  /** Releases the Transcript key, if held. */
  const releaseTranscript = () => {
    if (transcript?.registered) globalShortcut.unregister(own.transcript);
    transcript = null;
  };
  const releaseCompass = () => {
    if (compass?.registered) globalShortcut.unregister(accelerators.compass);
    compass = null;
  };

  /**
   * Registers the Transcript key.
   *
   * @returns Whether it could be registered.
   */
  const holdTranscript = (): HotkeyStatus => {
    let ok = false;
    try {
      ok = globalShortcut.register(own.transcript, () => send('transcript'));
    } catch {
      // An accelerator the OS cannot register at all counts as unavailable.
      ok = false;
    }
    transcript = { action: 'transcript', accelerator: own.transcript, registered: ok };
    return transcript;
  };

  /**
   * Registers Ask Kite's key (once; a second call keeps the first status).
   *
   * @returns Whether it could be registered.
   */
  const holdAskKite = (): HotkeyStatus => {
    if (askKite?.registered) return askKite;
    let ok = false;
    try {
      ok = globalShortcut.register(own.askKite, () => send('ask-kite'));
    } catch {
      // An accelerator the OS cannot register at all counts as unavailable.
      ok = false;
    }
    askKite = { action: 'ask-kite', accelerator: own.askKite, registered: ok };
    return askKite;
  };

  /** Releases Ask Kite's key, if held. */
  const releaseAskKite = () => {
    if (askKite?.registered) globalShortcut.unregister(own.askKite);
    askKite = null;
  };

  const disable = () => {
    for (const accelerator of registered) globalShortcut.unregister(accelerator);
    registered = [];
    on = false;
    // Escape never outlives the call.
    releaseVoiceCancel();
    // ADR-0166: nor does the Transcript key.
    releaseTranscript();
    releaseCompass();
    // ADR-0201: the Compass quick-question keys never outlive the call's keys either.
    releaseQuick();
    // ADR-0139 (Mac): Ask AI's key ends with the call too, so no key is held outside one.
    if (askKiteWithCall) releaseAskKite();
  };

  /**
   * Registers every shortcut.
   *
   * @param withQuick ADR-0201: false for check()'s brief try outside a call, which must never take the Compass
   *                  quick-question keys.
   * @returns Whether each one could be registered.
   */
  const enable = (withQuick = true) => {
    disable();
    on = true;
    statuses = GLOBAL_HOTKEYS.map((action) => {
      const accelerator = accelerators[action];
      if (CONFLICT_ACTIONS.has(action) && !conflictKeysActive) {
        return { action, accelerator, registered: false };
      }
      if (action === 'compass') return { action, accelerator, registered: false };
      let ok = false;
      try {
        ok = globalShortcut.register(accelerator, () => send(action));
      } catch {
        // An accelerator the OS cannot register at all counts as unavailable.
        ok = false;
      }
      if (ok) registered.push(accelerator);
      return { action, accelerator, registered: ok };
    });
    // Keep the former Ctrl+Alt / Command+Option forms working without listing them in Settings.
    for (const action of CONFLICT_ACTIONS) {
      if (!conflictKeysActive) continue;
      for (const fallback of LEGACY_CONFLICT_HOTKEYS[action] ?? []) {
        const accelerator = own.askKite.startsWith('Command+') ? macKeys(fallback) : fallback;
        try {
          if (globalShortcut.register(accelerator, () => send(action)))
            registered.push(accelerator);
        } catch {
          // A backup being unavailable never changes the primary shortcut's status.
        }
      }
    }
    // ADR-0201: the Compass quick-question keys come back with the call's keys when the panel already asked for them
    // (the overlay's page may ask before the call page turns the call's keys on).
    if (withQuick) syncQuick();
    // ADR-0139 (Mac): Ask AI's key is one of the call's keys (kept apart from statuses, which check() adds it to).
    const visibleStatuses = statuses.filter((status) => status.action !== 'compass');
    return askKiteWithCall ? [...visibleStatuses, holdAskKite()] : visibleStatuses;
  };

  return {
    enable: () => enable(),
    disable() {
      disable();
      // ADR-0201: the call is over (or the app quits): the page's request ends with it, so nothing can bring the
      // quick-question keys back until a panel asks again during the next call.
      quickWanted = false;
    },
    enabled: () => on,
    setCompassQuick(wanted) {
      quickWanted = wanted;
      syncQuick();
      if (quickHeld.length === 0) return null;
      return quickAll;
    },
    setOverlayShown(shown) {
      overlayShown = shown;
      syncQuick();
    },
    compassQuickHeld: () => [...quickHeld],
    setChatSend(wanted) {
      if (!wanted || !on) return null;
      return statuses.find((status) => status.action === 'screenshot-send') ?? null;
    },
    setVoiceCancel(wanted) {
      if (!wanted) {
        releaseVoiceCancel();
        return null;
      }
      // Only during a call: a late message after End must not take Escape from other apps.
      if (!on) return null;
      if (!voiceCancel) {
        let ok = false;
        try {
          ok = globalShortcut.register(VOICE_CANCEL_HOTKEY, () => send('voice-cancel'));
        } catch {
          // An accelerator the OS cannot register at all counts as unavailable.
          ok = false;
        }
        voiceCancel = { action: 'voice-cancel', accelerator: VOICE_CANCEL_HOTKEY, registered: ok };
      }
      return voiceCancel;
    },
    setTranscript(wanted) {
      if (!wanted) {
        releaseTranscript();
        return null;
      }
      // Only during a call, as Escape above.
      if (!on) return null;
      return transcript ?? holdTranscript();
    },
    setCompass(wanted) {
      if (!wanted) {
        releaseCompass();
        return null;
      }
      if (!on) return null;
      if (compass) return compass;
      let ok = false;
      try {
        ok = globalShortcut.register(accelerators.compass, () => send('compass'));
      } catch {
        ok = false;
      }
      compass = { action: 'compass', accelerator: accelerators.compass, registered: ok };
      return compass;
    },
    enableAskKite: holdAskKite,
    releaseAll() {
      disable();
      quickWanted = false;
      releaseAskKite();
    },
    check() {
      const always = askKite ? [askKite] : [];
      // Tried for a moment and released straight away; ADR-0166: not while this app holds it.
      const tryTranscript = (): HotkeyStatus => {
        if (transcript?.registered) return transcript;
        let ok = false;
        try {
          ok = globalShortcut.register(own.transcript, () => undefined);
        } catch {
          // An accelerator the OS cannot register at all counts as unavailable.
          ok = false;
        }
        if (ok) globalShortcut.unregister(own.transcript);
        return { action: 'transcript', accelerator: own.transcript, registered: ok };
      };
      // 1.6.4 (ADR-0082): Ctrl+Alt+Enter is one of the call shortcuts, so it is in the statuses.
      if (on)
        return [
          ...statuses.filter((status) => status.action !== 'compass'),
          tryTranscript(),
          ...always,
        ];
      // Outside a call: each key for a moment (on a Mac Ask AI's too, which disable() releases again).
      const previousConflictState = conflictKeysActive;
      conflictKeysActive = true;
      const found = enable(false);
      disable();
      conflictKeysActive = previousConflictState;
      return [...found, tryTranscript(), ...(askKiteWithCall ? [] : always)];
    },
    retryTaken() {
      if (!on) return [];
      const gained: HotkeyStatus[] = [];
      statuses = statuses.map((status) => {
        if (status.action === 'compass') return status;
        if (status.registered) return status;
        let ok = false;
        try {
          ok = globalShortcut.register(status.accelerator, () =>
            send(status.action as GlobalHotkey),
          );
        } catch {
          // Still not available.
          ok = false;
        }
        if (!ok) return status;
        registered.push(status.accelerator);
        const now = { ...status, registered: true };
        gained.push(now);
        return now;
      });
      // ADR-0166: the Transcript key too, while the page asks for it.
      if (transcript && !transcript.registered && holdTranscript().registered) {
        gained.push(transcript);
      }
      return gained;
    },
    setConflictKeysActive(active) {
      if (conflictKeysActive === active) return;
      conflictKeysActive = active;
      // Rebuild only while a call is active. enable() releases this controller's keys before registering
      // the wanted set, so normal editing keys return immediately on hide/collapse.
      if (on) enable();
    },
  };
}

/**
 * Whether a set-hotkeys request comes from the Kite page itself (its top frame on the Kite
 * origin), so no other page or frame can take the user's shortcuts.
 *
 * @param event         The IPC event.
 * @param allowedOrigin The Kite origin.
 * @returns True for the Kite page's main frame.
 * Called from: installHotkeys(); tests
 */
export function isKiteSender(
  event: Pick<IpcMainInvokeEvent, 'senderFrame'>,
  allowedOrigin: string,
): boolean {
  const frame = event.senderFrame;
  if (!frame || frame.parent) return false;
  try {
    return new URL(frame.url).origin === allowedOrigin;
  } catch {
    return false;
  }
}

/** What installHotkeys() needs from Electron and main.ts. */
export interface HotkeyDeps {
  /** Electron's globalShortcut. */
  globalShortcut: Pick<GlobalShortcut, 'register' | 'unregister'>;
  /** Electron's ipcMain. */
  ipcMain: Pick<IpcMain, 'handle'>;
  /** Sends a message to the Kite window (does nothing when it is closed). */
  sendToPage: (channel: string, action: GlobalHotkey) => void;
  /** Carries out an overlay shortcut (show, hide, move). Optional in tests. */
  overlayAction?: (action: GlobalHotkey) => void;
  /** Brings up the window where Ask Kite will open (ADR-0030). Optional in tests. */
  showForAskKite?: () => void;
  /** The Kite origin. */
  allowedOrigin: string;
  /**
   * ADR-0110: the shortcuts to hold (globalHotkeys(true) on macOS, which leaves the Mac's text-editing and
   * window keys alone); DEFAULT_GLOBAL_HOTKEYS when absent (Windows, tests).
   */
  accelerators?: Readonly<Record<CallHotkey, string>>;
  /**
   * Mac 1.8.1 (ADR-0110 amended 27 Nov 2026): Ask Kite's and Transcript's keys (hotkeyAccelerator(…, true) on a
   * Mac); the Windows keys when absent.
   */
  ownKeys?: OwnKeys;
  /**
   * ADR-0139 (Mac 1.8.3): true to hold Ask Kite's key only during a call (!askKiteHeldOutsideCalls(mac)); false or
   * absent (Windows, tests): held from the start for as long as the app runs (ADR-0030).
   */
  askKiteDuringCallOnly?: boolean;
  /**
   * ADR-0055 (amended 26 Nov 2026): told when the page turns the call's shortcuts on (a call started) or off
   * (it ended), so the tray offers "Turn click-through off" only during a call. Optional in tests.
   */
  onCallChange?: (on: boolean) => void;
  /** ADR-0149: the shell's log file (src/shellLog.ts): keys on, off, taken and regained. Optional in tests. */
  log?: (event: string, fields?: Record<string, number | string | boolean | null>) => void;
  /**
   * ADR-0149 (Mac): the running apps known to take global shortcuts (keyAppsAmong()), reported on the Answer key's
   * status at call start. Absent on Windows and in tests.
   */
  keyApps?: () => Promise<string[]>;
  /** ADR-0149: how often a taken key is tried again during a call, ms (default RETRY_TAKEN_MS). */
  retryEveryMs?: number;
  /**
   * ADR-0201: sends a Compass quick-question key's number (1 to 5) to the overlay's page (does nothing when the overlay
   * is closed). Absent in tests that do not need it: the keys are then never held.
   */
  sendCompassQuick?: (number: number) => void;
}

/** ADR-0149: during a call, keys another app holds are tried again this often, ms. */
export const RETRY_TAKEN_MS = 10_000;

/** ADR-0201: what the quick-key handler uses of the page that asked (its webContents). */
interface AskingPage {
  /**
   * Listens for one of the page's events.
   *
   * @param name     The event ('did-navigate', 'destroyed').
   * @param listener Called when it happens.
   */
  on(name: string, listener: () => void): unknown;
}

/**
 * Wires the global shortcuts: the page turns them on and off over IPC, presses are forwarded
 * to the page, and the caller releases them when the app quits.
 *
 * @param deps Electron objects, the window sender and the Kite origin.
 * @returns The controller (main.ts calls disable() on quit and when the window closes).
 * Called from: start() in main.ts; tests
 */
export function installHotkeys(deps: HotkeyDeps): HotkeyController {
  const controller = createHotkeys(
    deps.globalShortcut,
    (action) => {
      if (action.startsWith('overlay-')) deps.overlayAction?.(action);
      else {
        // The page has to be in view for Ask Kite: main.ts brings up the right window first.
        if (action === 'ask-kite') deps.showForAskKite?.();
        deps.sendToPage(HOTKEY_CHANNEL, action);
      }
    },
    deps.accelerators,
    deps.ownKeys,
    deps.askKiteDuringCallOnly === true,
    deps.sendCompassQuick,
  );
  // ADR-0139: on a Mac nothing is held until a call starts.
  if (deps.askKiteDuringCallOnly !== true) {
    const askKite = controller.enableAskKite();
    if (!askKite.registered) console.info('desktop: Ask Kite shortcut taken by another app');
  }
  deps.ipcMain.handle(CHECK_HOTKEYS_CHANNEL, (event) => {
    if (!isKiteSender(event, deps.allowedOrigin)) {
      throw new Error('Hotkeys can only be checked by the Kite page');
    }
    return controller.check();
  });
  deps.ipcMain.handle(CHAT_HOTKEY_CHANNEL, (event, on: unknown) => {
    if (!isKiteSender(event, deps.allowedOrigin)) {
      throw new Error('Hotkeys can only be changed by the Kite page');
    }
    controller.setChatSend(on === true);
  });
  // 1.6.4 (ADR-0082): Escape while a voice question listens.
  deps.ipcMain.handle(VOICE_CANCEL_HOTKEY_CHANNEL, (event, on: unknown) => {
    if (!isKiteSender(event, deps.allowedOrigin)) {
      throw new Error('Hotkeys can only be changed by the Kite page');
    }
    controller.setVoiceCancel(on === true);
  });
  // ADR-0166: the Transcript key while Compass is on in the call.
  deps.ipcMain.handle(TRANSCRIPT_HOTKEY_CHANNEL, (event, on: unknown) => {
    if (!isKiteSender(event, deps.allowedOrigin)) {
      throw new Error('Hotkeys can only be changed by the Kite page');
    }
    controller.setTranscript(on === true);
  });
  deps.ipcMain.handle(COMPASS_HOTKEY_CHANNEL, (event, on: unknown) => {
    if (!isKiteSender(event, deps.allowedOrigin)) {
      throw new Error('Hotkeys can only be changed by the Kite page');
    }
    const status = controller.setCompass(on === true);
    // ADR-0180 (amended 8 Dec 2026): never silent. The result goes to the shell log (no key text, no call data) and
    // back to the page, which names a key another app holds on the Compass button.
    if (on === true) {
      deps.log?.('compass-hotkey', {
        held: status?.registered ?? null,
        reason: status ? (status.registered ? 'ok' : 'taken') : 'no-call',
      });
    }
    return status;
  });
  // ADR-0201: pages that asked for the quick-question keys, each watched once for a reload or its end.
  const quickAskers = new WeakSet<object>();
  // ADR-0201: the overlay's page asks for the Compass quick-question keys while its Compass panel is open and usable.
  deps.ipcMain.handle(COMPASS_QUICK_KEYS_CHANNEL, (event, on: unknown) => {
    if (!isKiteSender(event, deps.allowedOrigin)) {
      throw new Error('Hotkeys can only be changed by the Kite page');
    }
    // A reload, a navigation or the page's end drops its request: its panel's clean-up never runs then, and the keys
    // must not stay held for a panel that is gone. A new page that shows the panel asks again.
    const sender = (event as { sender?: Partial<AskingPage> }).sender;
    if (on === true && sender && typeof sender.on === 'function' && !quickAskers.has(sender)) {
      quickAskers.add(sender);
      /** Releases the keys for the page that asked (it reloaded, navigated or ended). */
      const drop = () => {
        controller.setCompassQuick(false);
      };
      sender.on('did-navigate', drop);
      sender.on('destroyed', drop);
    }
    const before = controller.compassQuickHeld().length;
    const held = controller.setCompassQuick(on === true);
    const now = controller.compassQuickHeld().length;
    // Counts only (no key text, nothing of the call), and only when something changed.
    if (now !== before) deps.log?.('compass-quick-keys', { asked: on === true, held: now });
    return held;
  });
  // ADR-0149: during a call, keys another app held are tried again; the page sees the change on its next check.
  const retry = setInterval(() => {
    const gained = controller.retryTaken();
    if (gained.length > 0) {
      deps.log?.('hotkeys-regained', { actions: gained.map((status) => status.action).join(',') });
    }
  }, deps.retryEveryMs ?? RETRY_TAKEN_MS);
  // Never keeps the app running by itself.
  (retry as { unref?: () => void }).unref?.();
  deps.ipcMain.handle(SET_HOTKEYS_CHANNEL, (event, on: unknown) => {
    // Checked before anything else, and synchronously (a refused page gets its error at once).
    if (!isKiteSender(event, deps.allowedOrigin)) {
      throw new Error('Hotkeys can only be changed by the Kite page');
    }
    if (on === true) {
      const statuses = controller.enable();
      // Which shortcuts are taken (accelerators only; nothing about the call).
      const taken = statuses.filter((status) => !status.registered);
      console.info('desktop: hotkeys on', { taken: taken.map((s) => s.accelerator) });
      deps.log?.('hotkeys-on', {
        held: statuses.length - taken.length,
        taken: taken.map((status) => status.action).join(','),
      });
      deps.onCallChange?.(true);
      if (!deps.keyApps) return statuses;
      // ADR-0149 (Mac): other apps that may take the same keys, named on the Answer key's status.
      return deps
        .keyApps()
        .catch(() => [])
        .then((apps) => {
          if (apps.length === 0) return statuses;
          deps.log?.('key-apps', { apps: apps.join(',') });
          return statuses.map((status) =>
            status.action === 'answer' ? { ...status, sharedWith: apps } : status,
          );
        });
    }
    controller.disable();
    deps.log?.('hotkeys-off', {});
    deps.onCallChange?.(false);
    return [];
  });
  return controller;
}
