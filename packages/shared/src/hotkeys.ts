/**
 * File: packages/shared/src/hotkeys.ts
 * Purpose: Kite's keyboard shortcuts, defined once so the desktop shell (global shortcuts), the
 *          web app (in-page shortcuts) and the labels on buttons and in Settings agree. Two kinds:
 *          global ones work from any app (desktop app, during a call); focused ones work only
 *          while Kite has focus, because system-wide they would break typing in other apps.
 *          The map follows docs/design/parakeet-parity.md (the team's current tool). Mac 1.8.3 (ADR-0139): a Mac uses
 *          the same keys as Windows with Command (⌘) for Ctrl and Option (⌥) for Alt, as ParakeetAI does (Mac 1.8.1
 *          and 1.8.2 used Control, ⌃); show or hide the overlay is Ctrl+Alt+Y (⌘⌥Y) since ADR-0127. ADR-0139 also
 *          groups Settings → Hotkeys' rows by purpose, with an icon and a one-line description each.
 *          ADR-0162 (Windows 1.7.10, Mac 1.8.6): the keys from before ADR-0161, except four groups that took common
 *          text-editing or zoom keys (previous / next, Clear answers, move the overlay, zoom). migrateHotkey() moves an
 *          earlier default and keeps a key the user chose; meetingKeys.ts holds the other apps' shortcuts.
 *          ADR-0174 (Windows 1.7.12, Mac 1.8.8): moving the overlay is back on Ctrl+Shift+arrows, and previous / next is
 *          on Ctrl+Left / Right while the visible overlay holds them; the prior Ctrl+Alt forms remain silent backups.
 * Used by: apps/web/src/platform (types.ts, desktop.ts, keymap.ts), apps/web/src/features/live,
 *          apps/web/src/features/settings, apps/desktop/src/hotkeys.ts, apps/desktop/src/preload.ts
 * Depends on: nothing (types and constants only)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §3.3, §7.3; ADR-0029
 */

/**
 * An action the Kite page carries out.
 * - `answer`: answer the latest question. ADR-0123: on a call (the other side spoke in the last two minutes) the
 *   other person's newest question; on your own, the user's own newest spoken question.
 * - `screenshot`: answer from a screenshot of the screen.
 * - `chat`: ADR-0123: answer the user's own newest spoken question from the "You" transcript (Ctrl+Shift+Space),
 *   on a call too. ADR-0082 to ADR-0123 it was the voice question (listen, then send after a pause). The id stays
 *   'chat' so a desktop app from before 1.6.4 still sends it (it opened the typed chat box until then).
 * - `clear`: ADR-0082: clear the answers on screen (it only cancelled a streaming answer before).
 * - `clear-transcript`: clear the words on screen (v1.1.0: Ctrl+Shift+Backspace, formerly Chat).
 * - `prev` / `next`: move through earlier answers.
 * - `ask-kite`: open Ask Kite (ADR-0030).
 * - `script-bar`: show or hide the overlay's slim script bar (v1.0.2, ADR-0035).
 * - `screenshot-send`: ADR-0082: the screenshot and voice question (Ctrl+Alt+Enter): a screenshot first, then
 *   the spoken question, sent together. The id stays (it sent the chat bar's message with a screenshot from
 *   v1.2.0, spec S14).
 * - `click-through`: turn the overlay's Click-through mode on or off (v1.3.2): every click and key goes to
 *   the app behind (the whole overlay since ADR-0055's amendment, 26 Nov 2026).
 * - `click-through-off`: ADR-0055 (amended 26 Nov 2026): turn Click-through off (never on). Not a shortcut:
 *   the tray's "Turn click-through off" sends it (desktop 1.8.0 on a Mac, the next Windows release).
 * - `record`: start or stop recording the meeting (desktop 1.5.0, ADR-0068). The page asks for consent
 *   before a start and confirms a stop, as the Rec pill does.
 * - `zoom-in` / `zoom-out` / `zoom-reset`: ADR-0082: the overlay's zoom (the ⋮ menu's Zoom), one step up or
 *   down, or back to 100 %.
 * - `voice-cancel`: ADR-0082: Escape while a voice question is listening: stop without sending.
 * - `transcript`: ADR-0166: the Transcript key, held by the shell only in a call with Compass (Windows 1.7.11, Mac
 *   1.8.7; setTranscriptHotkey): the overlay switches its left tab. The page's own key handling never sends it.
 */
export type HotkeyAction =
  | 'answer'
  | 'screenshot'
  | 'chat'
  | 'clear'
  | 'clear-transcript'
  | 'prev'
  | 'next'
  | 'ask-kite'
  | 'script-bar'
  | 'compass'
  | 'screenshot-send'
  | 'click-through'
  | 'click-through-off'
  | 'record'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'voice-cancel'
  | 'transcript';

/** Every action the Kite page carries out (messages from the shell are checked against it). */
export const HOTKEY_ACTIONS: readonly HotkeyAction[] = [
  'answer',
  'screenshot',
  'chat',
  'clear',
  'clear-transcript',
  'prev',
  'next',
  'ask-kite',
  'script-bar',
  'compass',
  'screenshot-send',
  'click-through',
  'click-through-off',
  'record',
  'zoom-in',
  'zoom-out',
  'zoom-reset',
  'voice-cancel',
  'transcript',
];

/** A direction the overlay can move in. */
export type OverlayDirection = 'up' | 'down' | 'left' | 'right';

/**
 * A jump between the overlay's six positions (v1.3.0, ADR-0056): one spot left or right within its row
 * (stopping at the edges), or to the top or bottom row.
 */
export type OverlayJump =
  'overlay-spot-left' | 'overlay-spot-right' | 'overlay-row-top' | 'overlay-row-bottom';

/**
 * Something the shell does to the overlay window itself, without the page: show or hide it, jump
 * between positions, or nudge it a little (`overlay-up` and so on). Until 1.2.0 the nudge was on
 * Ctrl+Alt+Arrows and a bigger nudge (`-big`) on Ctrl+Alt+Shift+Arrows; 1.3.0 has no bigger nudge. The jumps
 * were on Ctrl+Alt+Arrows from 1.3.0 to 1.6.5 and are on Ctrl+Shift+Arrows from desktop 1.7.0 (ADR-0095), except in
 * Windows 1.7.9 to 1.7.11 and Mac 1.8.5 to 1.8.7 (ADR-0161, ADR-0162: Ctrl+Alt+Home and the like; back in ADR-0174).
 */
export type OverlayAction = 'overlay-toggle' | `overlay-${OverlayDirection}` | OverlayJump;

/**
 * A shortcut that works from any app while a call is on. `chat` and `script-bar` go to the page like
 * Answer (the live page decides what the overlay shows); the overlay actions are done by the shell.
 * ADR-0082 (desktop 1.6.4, the developer's choice, as ParakeetAI does): Clear answers, Clear transcript,
 * previous / next answer, the zoom keys and the screenshot and voice question are held during a call too.
 * ADR-0179 releases the first four conflict-prone editing/navigation keys while the overlay is hidden or an icon.
 */
export type CallHotkey =
  | 'answer'
  | 'screenshot'
  | 'chat'
  | 'screenshot-send'
  | 'clear'
  | 'clear-transcript'
  | 'prev'
  | 'next'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'script-bar'
  | 'compass'
  | 'click-through'
  | 'record'
  | OverlayAction;

/**
 * A shortcut that works from any app, the shortcut held for as long as the app runs, Escape while a voice
 * question listens (ADR-0082), or the Transcript key in a call with Compass (ADR-0166).
 */
export type GlobalHotkey = CallHotkey | 'ask-kite' | 'voice-cancel' | 'transcript';

/**
 * Opens Ask Kite from any app (ADR-0030). On Windows it is the one global shortcut held outside a call, for as long
 * as the desktop app runs: unlike the others its keys edit nothing in other apps. ADR-0139 (Mac 1.8.3): on a Mac it
 * is held only during a call, like every other key (askKiteHeldOutsideCalls()). On layouts where Ctrl+Alt types a
 * letter (AltGr), it can clash, which Settings → Hotkeys reports.
 */
export const ASK_KITE_HOTKEY = 'CommandOrControl+Alt+K';

/**
 * ADR-0139: whether the desktop app holds Ask AI's key outside a call too. Windows does (ADR-0030, unchanged); a Mac
 * from 1.8.3 holds it only during a call, so no ⌘ key is taken from other apps while no call runs.
 *
 * @param mac True on macOS.
 * @returns True on Windows, false on a Mac.
 * Called from: apps/desktop/src/main.ts (installHotkeys' askKiteDuringCallOnly), hotkeyRows(),
 *              apps/web/src/features/settings/HotkeyList.tsx (the note above the list); tests
 */
export function askKiteHeldOutsideCalls(mac: boolean): boolean {
  return !mac;
}

/**
 * The screenshot and voice question (ADR-0082; v1.2.0 to 1.6.3 it sent the chat bar's message with a
 * screenshot). Desktop 1.6.4 holds it for the whole call with the other call shortcuts; a 1.2.0–1.6.3 shell
 * holds it while the page asks (setChatHotkey), which the page now does for the whole call. On layouts where
 * Ctrl+Alt is AltGr it can clash, which Settings → Hotkeys reports.
 */
export const SCREENSHOT_SEND_HOTKEY = 'CommandOrControl+Alt+Enter';

/**
 * ADR-0082: cancels a voice question while it listens. Held by desktop 1.6.4 only for those few seconds
 * (Escape belongs to every other app the rest of the time).
 */
export const VOICE_CANCEL_HOTKEY = 'Escape';

/** The chat bar's own Send key: only ever in the chat box, never a shortcut. */
export const CHAT_SEND_KEY = 'Enter';

/**
 * The global shortcuts, as Electron accelerators (the Windows set; a Mac's is MAC_GLOBAL_HOTKEYS). "CommandOrControl"
 * is Ctrl on Windows. Registered only during a call (a global shortcut takes its keys from every other app while it
 * is registered).
 */
export const DEFAULT_GLOBAL_HOTKEYS: Readonly<Record<CallHotkey, string>> = {
  // ADR-0162: kept although Teams' chat uses it for Send (an accepted choice of the developer's).
  answer: 'CommandOrControl+Enter',
  screenshot: 'CommandOrControl+Shift+Enter',
  // v1.1.0 (ADR-0041), ADR-0123: the user's own newest spoken question.
  chat: 'CommandOrControl+Shift+Space',
  // ADR-0082: the screenshot and voice question, held with the others from desktop 1.6.4.
  'screenshot-send': SCREENSHOT_SEND_HOTKEY,
  'clear-transcript': 'CommandOrControl+Shift+Backspace',
  clear: 'CommandOrControl+Backspace',
  prev: 'CommandOrControl+Left',
  next: 'CommandOrControl+Right',
  // ADR-0162: Ctrl+= / - / 0 (⌘) zoom Teams, Zoom's chat and the browser Meet runs in.
  'zoom-in': 'CommandOrControl+Alt+]',
  'zoom-out': 'CommandOrControl+Alt+[',
  'zoom-reset': 'CommandOrControl+Alt+;',
  // ADR-0127: on the French (Standard AZERTY) layout AltGr+Y types a character.
  'overlay-toggle': 'CommandOrControl+Alt+Y',
  // v1.0.2 (ADR-0035).
  'script-bar': 'CommandOrControl+Alt+S',
  compass: 'CommandOrControl+Alt+C',
  // v1.3.2: goes to the live page like the script bar.
  'click-through': 'CommandOrControl+Alt+X',
  // Desktop 1.5.0 (ADR-0068): the live page asks for consent first.
  record: 'CommandOrControl+Alt+R',
  // v1.3.0 (ADR-0056): the jumps between the six positions. ADR-0174: back on Ctrl+Shift+Arrows (Ctrl+Alt+Home and the
  // like in ADR-0162). They select text in other apps, which those lose during a call: the developer's choice.
  'overlay-spot-left': 'CommandOrControl+Shift+Left',
  'overlay-spot-right': 'CommandOrControl+Shift+Right',
  'overlay-row-top': 'CommandOrControl+Shift+Up',
  'overlay-row-bottom': 'CommandOrControl+Shift+Down',
  // The small nudge.
  'overlay-up': 'CommandOrControl+Alt+Shift+Up',
  'overlay-down': 'CommandOrControl+Alt+Shift+Down',
  'overlay-left': 'CommandOrControl+Alt+Shift+Left',
  'overlay-right': 'CommandOrControl+Alt+Shift+Right',
};

/**
 * The previous answer-navigation and clear accelerators, kept as unlisted fallbacks for one release.
 * The desktop shell registers them only while the new conflict-prone keys are active; the browser page
 * accepts them while it has focus. They are deliberately absent from Settings and key caps.
 */
export const LEGACY_CONFLICT_HOTKEYS: Readonly<Partial<Record<CallHotkey, readonly string[]>>> = {
  clear: ['CommandOrControl+Alt+Backspace'],
  prev: ['CommandOrControl+Alt+Left'],
  next: ['CommandOrControl+Alt+Right'],
  'clear-transcript': ['CommandOrControl+Alt+Shift+Backspace'],
};

/**
 * The defaults before Windows 1.7.9 and Mac 1.8.5 (a Mac: with Command for Ctrl), with Ask AI's: the keys people know.
 * ADR-0162 kept all of them but four groups, ADR-0174 all but three (move is back).
 */
export const HOTKEYS_BEFORE_0161: Readonly<Record<CallHotkey | 'ask-kite', string>> = {
  answer: 'CommandOrControl+Enter',
  screenshot: 'CommandOrControl+Shift+Enter',
  chat: 'CommandOrControl+Shift+Space',
  'screenshot-send': 'CommandOrControl+Alt+Enter',
  'clear-transcript': 'CommandOrControl+Shift+Backspace',
  clear: 'CommandOrControl+Backspace',
  prev: 'CommandOrControl+Left',
  next: 'CommandOrControl+Right',
  'zoom-in': 'CommandOrControl+=',
  'zoom-out': 'CommandOrControl+-',
  'zoom-reset': 'CommandOrControl+0',
  'overlay-toggle': 'CommandOrControl+Alt+Y',
  'script-bar': 'CommandOrControl+Alt+S',
  compass: 'CommandOrControl+Alt+C',
  'click-through': 'CommandOrControl+Alt+X',
  record: 'CommandOrControl+Alt+R',
  'overlay-spot-left': 'CommandOrControl+Shift+Left',
  'overlay-spot-right': 'CommandOrControl+Shift+Right',
  'overlay-row-top': 'CommandOrControl+Shift+Up',
  'overlay-row-bottom': 'CommandOrControl+Shift+Down',
  'overlay-up': 'CommandOrControl+Alt+Shift+Up',
  'overlay-down': 'CommandOrControl+Alt+Shift+Down',
  'overlay-left': 'CommandOrControl+Alt+Shift+Left',
  'overlay-right': 'CommandOrControl+Alt+Shift+Right',
  'ask-kite': 'CommandOrControl+Alt+K',
};

/**
 * ADR-0162: the defaults of ADR-0161 (Windows 1.7.9 and Mac 1.8.5, 2 Dec 2026 only). Apps that have not updated hold
 * them; migrateHotkey() moves them.
 */
export const HOTKEYS_0161: Readonly<Record<CallHotkey | 'ask-kite', string>> = {
  answer: "CommandOrControl+'",
  screenshot: 'CommandOrControl+Alt+G',
  chat: "CommandOrControl+Shift+'",
  'screenshot-send': "CommandOrControl+Alt+'",
  'clear-transcript': 'CommandOrControl+Alt+Shift+W',
  clear: 'CommandOrControl+Alt+Backspace',
  prev: 'CommandOrControl+Alt+,',
  next: 'CommandOrControl+Alt+.',
  'zoom-in': 'CommandOrControl+Alt+]',
  'zoom-out': 'CommandOrControl+Alt+[',
  'zoom-reset': 'CommandOrControl+Alt+;',
  'overlay-toggle': 'CommandOrControl+Alt+/',
  'script-bar': 'CommandOrControl+Alt+Shift+S',
  compass: 'CommandOrControl+Alt+C',
  'click-through': 'CommandOrControl+Alt+Shift+X',
  record: 'CommandOrControl+Alt+Shift+E',
  'overlay-spot-left': 'CommandOrControl+Alt+Home',
  'overlay-spot-right': 'CommandOrControl+Alt+End',
  'overlay-row-top': 'CommandOrControl+Alt+PageUp',
  'overlay-row-bottom': 'CommandOrControl+Alt+PageDown',
  'overlay-up': 'CommandOrControl+Alt+Shift+PageUp',
  'overlay-down': 'CommandOrControl+Alt+Shift+PageDown',
  'overlay-left': 'CommandOrControl+Alt+Shift+Home',
  'overlay-right': 'CommandOrControl+Alt+Shift+End',
  'ask-kite': 'CommandOrControl+Alt+Shift+K',
};

/**
 * ADR-0174: the defaults of ADR-0162 (Windows 1.7.10 and 1.7.11, Mac 1.8.6 and 1.8.7). Apps that have not updated hold
 * them; migrateHotkey() moves them, and the one-time notice lists what differs from them.
 */
export const HOTKEYS_0162: Readonly<Record<CallHotkey | 'ask-kite', string>> = {
  ...HOTKEYS_BEFORE_0161,
  clear: 'CommandOrControl+Alt+Backspace',
  prev: 'CommandOrControl+Alt+,',
  next: 'CommandOrControl+Alt+.',
  'zoom-in': 'CommandOrControl+Alt+]',
  'zoom-out': 'CommandOrControl+Alt+[',
  'zoom-reset': 'CommandOrControl+Alt+;',
  'overlay-spot-left': 'CommandOrControl+Alt+Home',
  'overlay-spot-right': 'CommandOrControl+Alt+End',
  'overlay-row-top': 'CommandOrControl+Alt+PageUp',
  'overlay-row-bottom': 'CommandOrControl+Alt+PageDown',
};

/** Defaults shipped in Windows 1.7.12 / Mac 1.8.8 (ADR-0174), the migration baseline for this release. */
export const HOTKEYS_0174: Readonly<Record<CallHotkey | 'ask-kite', string>> = {
  ...HOTKEYS_0162,
  'overlay-spot-left': 'CommandOrControl+Shift+Left',
  'overlay-spot-right': 'CommandOrControl+Shift+Right',
  'overlay-row-top': 'CommandOrControl+Shift+Up',
  'overlay-row-bottom': 'CommandOrControl+Shift+Down',
  prev: 'CommandOrControl+Alt+Left',
  next: 'CommandOrControl+Alt+Right',
};

/**
 * A Windows key as a Mac holds it (ADR-0139, Mac 1.8.3): Command (⌘) for Ctrl and Option (⌥) for Alt, as ParakeetAI
 * does on a Mac. Written out as "Command" (not "CommandOrControl") so a Mac key can never be read as Ctrl, and so a
 * Mac 1.8.1 / 1.8.2 app's reported "Control+…" keys differ from the table's (Settings then shows what it holds).
 * Mac 1.8.1 and 1.8.2 used Control (⌃) here (ADR-0110 amended 27 Nov 2026).
 *
 * @param accelerator A Windows accelerator ("CommandOrControl+Alt+K").
 * @returns The same keys with Command ("Command+Alt+K"); other accelerators unchanged.
 * Called from: MAC_GLOBAL_HOTKEYS, hotkeyAccelerator(), hotkeyRows(); apps/web/src/features/help/guideKeys.ts;
 *              tests
 */
export function macKeys(accelerator: string): string {
  return accelerator.replace('CommandOrControl', 'Command');
}

/**
 * The global shortcuts on a Mac (ADR-0139; desktop Mac 1.8.3 and the web app on a Mac): every Windows key with
 * Command (⌘) for Ctrl, so the two systems share one table.
 *
 * Older Mac apps hold other keys until they update (each reports what it holds, and the screens show that:
 * heldAccelerator(), heldRowKeys()):
 * - Mac 1.8.6 and 1.8.7: HOTKEYS_0162 with Command;
 * - Mac 1.8.5: HOTKEYS_0161 with Command;
 * - Mac 1.8.3 and 1.8.4: HOTKEYS_BEFORE_0161 with Command;
 * - Mac 1.8.1 and 1.8.2 (ADR-0110 amended 27 Nov 2026): the same keys with Control (⌃) for Ctrl;
 * - Mac 1.8.0 (ADR-0110 as of 19 Nov 2026): ⌘ for Answer, Screenshot and the voice keys, ⌃⌥ for Clear,
 *   previous / next and zoom, ⌃⌘ arrows for the jumps.
 */
export const MAC_GLOBAL_HOTKEYS: Readonly<Record<CallHotkey, string>> = Object.fromEntries(
  Object.entries(DEFAULT_GLOBAL_HOTKEYS).map(([action, keys]) => [action, macKeys(keys)]),
) as Record<CallHotkey, string>;

/**
 * The global shortcuts for this computer (ADR-0110).
 *
 * @param mac True on macOS.
 * @returns MAC_GLOBAL_HOTKEYS on a Mac, otherwise DEFAULT_GLOBAL_HOTKEYS.
 * Called from: apps/desktop/src/main.ts (installHotkeys), hotkeyAccelerator(), hotkeyRows(); the overlay's
 *              labels; tests
 */
export function globalHotkeys(mac: boolean): Readonly<Record<CallHotkey, string>> {
  return mac ? MAC_GLOBAL_HOTKEYS : DEFAULT_GLOBAL_HOTKEYS;
}

/**
 * Turns the transcript on or off (v1.3.0, ADR-0056): only while the overlay's bars have focus (the
 * page's own key handling). ADR-0166: from any app too, only in a call with Compass on (setTranscriptHotkey).
 * Settings checks whether another app holds it globally (then it never reaches the bars). On layouts where Ctrl+Alt is AltGr, Ctrl+Alt+T may type a letter there.
 */
export const TRANSCRIPT_HOTKEY = 'CommandOrControl+Alt+T';

/** The global shortcuts, in the order the shell registers them. */
export const GLOBAL_HOTKEYS = Object.keys(DEFAULT_GLOBAL_HOTKEYS) as readonly CallHotkey[];

/** The shortcuts the page also handles itself while it has focus. */
export type FocusedHotkey = 'clear' | 'clear-transcript' | 'prev' | 'next';

/**
 * The shortcuts that the page also handles itself while Kite has focus (platform/keymap.ts): in a browser,
 * and with a desktop app before 1.6.4, they work only then. ADR-0082: desktop 1.6.4 also holds them during a
 * call (DEFAULT_GLOBAL_HOTKEYS); the keys are the same. ADR-0110: focusedHotkeys(true) for a Mac.
 */
export const FOCUSED_HOTKEYS: Readonly<Record<FocusedHotkey, string>> = {
  // v1.1.0: this key was Chat until 1.0.4; Chat moved to Ctrl+Shift+Space.
  'clear-transcript': DEFAULT_GLOBAL_HOTKEYS['clear-transcript'],
  clear: DEFAULT_GLOBAL_HOTKEYS.clear,
  prev: DEFAULT_GLOBAL_HOTKEYS.prev,
  next: DEFAULT_GLOBAL_HOTKEYS.next,
};

/**
 * The page's own shortcuts for this computer (ADR-0110).
 *
 * @param mac True on macOS.
 * @returns The keys of Clear transcript, Clear answers, previous and next.
 * Called from: hotkeyAccelerator(); the overlay's labels (OverlayAnswer.tsx, StatusBar.tsx); tests
 */
export function focusedHotkeys(mac: boolean): Readonly<Record<FocusedHotkey, string>> {
  const keys = globalHotkeys(mac);
  return {
    'clear-transcript': keys['clear-transcript'],
    clear: keys.clear,
    prev: keys.prev,
    next: keys.next,
  };
}

/** Whether one global shortcut could be registered. */
export interface HotkeyStatus {
  /**
   * The shortcut. 'transcript' (v1.3.0): Settings only checks that no other app holds its keys (ADR-0166: it is
   * held only in a call with Compass).
   */
  action: GlobalHotkey;
  /** Its keys, as an Electron accelerator (for example 'CommandOrControl+Enter'). */
  accelerator: string;
  /**
   * True when the shell registered it. False when another app already uses it. Answer and
   * Screenshot then work only while Kite has focus; the overlay shortcuts do not work.
   */
  registered: boolean;
  /**
   * ADR-0149 (Mac 1.8.4): the names of running apps known to use global shortcuts (ParakeetAI, Raycast, Alfred…),
   * on the Answer key only. On a Mac two apps can hold the same key and nobody is told: the press may go to the
   * other app. Absent on Windows (registering there fails instead) and from older apps.
   */
  sharedWith?: string[];
}

/**
 * ADR-0149: apps known to take global shortcuts on a Mac, as their process names start (matched without case). Shown
 * by name when one runs during a call, so the user knows why ⌘↵ may not reach Paramount AI.
 */
export const MAC_KEY_APPS: readonly string[] = [
  'ParakeetAI',
  'Parakeet',
  'Cluely',
  'Raycast',
  'Alfred',
  'BetterTouchTool',
  'Karabiner',
  'Final Round AI',
  'Interview Coder',
  'LockedIn AI',
];

/**
 * ADR-0149: which known key apps (MAC_KEY_APPS) are among running process names.
 *
 * @param processNames The running processes' names (their file names, without folders).
 * @returns The apps' names, each once, in MAC_KEY_APPS' order.
 * Called from: apps/desktop/src/main.ts (keyApps, on a Mac); tests
 */
export function keyAppsAmong(processNames: readonly string[]): string[] {
  const names = processNames.map((name) => name.toLowerCase());
  const found = MAC_KEY_APPS.filter((app) =>
    names.some((name) => name.startsWith(app.toLowerCase())),
  );
  // "Parakeet" is the start of "ParakeetAI": keep the longer name only.
  return found.filter(
    (app) =>
      !found.some((other) => other !== app && other.toLowerCase().startsWith(app.toLowerCase())),
  );
}

/** ADR-0139: what a Settings → Hotkeys group is for; the groups show in HOTKEY_GROUPS' order. */
export type HotkeyGroup =
  'answers' | 'chat' | 'overlay' | 'screenshots' | 'click-through' | 'transcript' | 'recording';

/** ADR-0139: one group of Settings → Hotkeys. */
export interface HotkeyGroupInfo {
  /** Which group. */
  id: HotkeyGroup;
  /** Its heading. */
  title: string;
}

/** ADR-0139: the groups, most used first (the developer's order, with Recording last). */
export const HOTKEY_GROUPS: readonly HotkeyGroupInfo[] = [
  { id: 'answers', title: 'Answers' },
  { id: 'chat', title: 'Chat' },
  { id: 'overlay', title: 'Overlay & window' },
  { id: 'screenshots', title: 'Screenshots' },
  { id: 'click-through', title: 'Click-through' },
  { id: 'transcript', title: 'Transcript' },
  { id: 'recording', title: 'Recording' },
];

/**
 * ADR-0139: the picture a Settings row shows. The web app draws each one (src/features/settings/HotkeyList.tsx),
 * with the overlay button's own icon where the overlay has one (Chat, Move, show or hide).
 */
export type HotkeyIcon =
  | 'answer'
  | 'own-question'
  | 'prev-next'
  | 'clear'
  | 'chat'
  | 'show-hide'
  | 'zoom'
  | 'script-bar'
  | 'move'
  | 'nudge'
  | 'screenshot'
  | 'screenshot-voice'
  | 'cancel'
  | 'click-through'
  | 'transcript'
  | 'clear-transcript'
  | 'record';

/** One row of the shortcut list in Settings. */
export interface HotkeyRow {
  /** ADR-0139: a stable name for the row (React keys, tests, data attributes). */
  id: string;
  /** ADR-0139: the group it is listed in. */
  group: HotkeyGroup;
  /** ADR-0139: its picture. */
  icon: HotkeyIcon;
  /** The action's name ("Answer", "Clear answers"). */
  label: string;
  /** ADR-0139: what it does, in one line. */
  description: string;
  /** Its keys, as an accelerator (the plain form when it has variants). */
  accelerator: string;
  /** The same keys in words where an accelerator cannot say it, for example the arrows. */
  keysOverride?: string;
  /** 'global' works from any app; 'focused' only while Kite has focus. */
  scope: 'global' | 'focused';
  /** The global shortcuts this row stands for (to report conflicts). */
  actions: readonly (GlobalHotkey | 'transcript')[];
  /**
   * ADR-0162: the keys it had before (an accelerator, or a group in words), only where they changed: Settings shows
   * "Changed" and what they were. ADR-0174: the last release's keys where those differ, else the ones before ADR-0161.
   */
  changedFrom?: string;
  /** ADR-0174: who else uses the default keys, in one line; Settings shows it under the row. */
  note?: string;
  /**
   * Which desktop apps the row is for (v1.3.0, ADR-0056): 'positions' for one with the six positions
   * (1.3.0 and later, and the browser's list), 'classic' only for an older desktop app. Absent: all.
   */
  shells?: 'positions' | 'classic';
}

/**
 * The list Settings and Help show (ADR-0139): grouped by purpose (HOTKEY_GROUPS), most used first within each group,
 * each row with an icon, its name and a one-line description. ADR-0110 / ADR-0139: with a Mac's keys on a Mac.
 *
 * @param mac True on macOS.
 * @returns The rows, group by group.
 * Called from: apps/web/src/features/settings/HotkeyList.tsx; HOTKEY_ROWS; tests
 */
export function hotkeyRows(mac: boolean): readonly HotkeyRow[] {
  const keys = globalHotkeys(mac);
  const rows: HotkeyRow[] = [
    {
      id: 'answer',
      group: 'answers',
      icon: 'answer',
      label: 'Answer',
      // ADR-0123: who it answers depends on whether the other side spoke in the last two minutes.
      description: 'On a call, their newest question; on your own, your own.',
      accelerator: keys.answer,
      scope: 'global',
      actions: ['answer'],
    },
    {
      id: 'own-question',
      group: 'answers',
      icon: 'own-question',
      label: 'Answer your own question',
      // ADR-0123: the user's own newest spoken question, on a call too.
      description: 'Answers the last question you asked out loud, on a call too.',
      accelerator: keys.chat,
      scope: 'global',
      actions: ['chat'],
    },
    {
      id: 'prev-next',
      group: 'answers',
      icon: 'prev-next',
      label: 'Previous or next answer',
      description: 'Moves between this call’s answers.',
      accelerator: keys.prev,
      scope: 'global',
      actions: ['prev', 'next'],
      // ADR-0179: a Mac browser may keep its own navigation; desktop holds these only with the overlay visible.
      note: mac
        ? 'Command+arrows normally move to a line edge and browsers may navigate. Paramount AI holds them only while the full live overlay is shown.'
        : 'Ctrl+arrows normally jump by word. Paramount AI holds them only while the full live overlay is shown.',
    },
    {
      id: 'clear',
      group: 'answers',
      icon: 'clear',
      label: 'Clear answers',
      description: 'Takes the answers off the screen until the next one.',
      accelerator: keys.clear,
      scope: 'global',
      actions: ['clear'],
      note: mac
        ? 'Command+Delete normally deletes to the start of the line.'
        : 'Ctrl+Backspace normally deletes the previous word.',
    },
    {
      id: 'ask-kite',
      group: 'chat',
      icon: 'chat',
      label: 'Open Ask AI',
      // ADR-0122: during a call with the overlay open, the same key opens the overlay's chat bar. ADR-0139: a Mac
      // holds it only during a call (askKiteHeldOutsideCalls()).
      description: askKiteHeldOutsideCalls(mac)
        ? 'During a call, the chat bar; otherwise Ask AI, from any app.'
        : 'During a call, the chat bar; otherwise Ask AI, while Paramount AI is in front.',
      accelerator: hotkeyAccelerator('ask-kite', mac),
      scope: 'global',
      actions: ['ask-kite'],
    },
    {
      id: 'show-hide',
      group: 'overlay',
      icon: 'show-hide',
      label: 'Show or hide the overlay',
      description: 'Hides the bars and panels, or brings them back.',
      accelerator: keys['overlay-toggle'],
      scope: 'global',
      actions: ['overlay-toggle'],
    },
    {
      id: 'zoom',
      group: 'overlay',
      icon: 'zoom',
      label: 'Zoom the overlay',
      description: 'In, out, or back to 100 %.',
      accelerator: keys['zoom-in'],
      scope: 'global',
      actions: ['zoom-in', 'zoom-out', 'zoom-reset'],
    },
    {
      id: 'script-bar',
      group: 'overlay',
      icon: 'script-bar',
      label: 'Script bar',
      description: 'Shrinks the overlay to one slim bar, or back.',
      accelerator: keys['script-bar'],
      scope: 'global',
      actions: ['script-bar'],
    },
    {
      id: 'compass',
      group: 'overlay',
      icon: 'chat',
      label: 'Open Compass',
      description: 'Opens the private Compass side chat during a call.',
      accelerator: keys.compass,
      scope: 'global',
      actions: ['compass'],
    },
    {
      // ADR-0174: Ctrl+Shift+arrows; Settings shows an older app's own keys.
      id: 'move',
      group: 'overlay',
      icon: 'move',
      label: 'Move the overlay',
      description: 'Left or right along its row, up or down between the rows.',
      accelerator: keys['overlay-spot-left'],
      scope: 'global',
      actions: ['overlay-spot-left', 'overlay-spot-right', 'overlay-row-top', 'overlay-row-bottom'],
      note: `${mac ? '⌘ ⇧' : 'Ctrl+Shift'} + arrows select text in other apps. During a call they move the overlay instead.`,
      shells: 'positions',
    },
    {
      id: 'nudge',
      group: 'overlay',
      icon: 'nudge',
      label: 'Nudge the overlay',
      description: 'Moves it a small step in any direction.',
      accelerator: keys['overlay-left'],
      scope: 'global',
      actions: ['overlay-left', 'overlay-right', 'overlay-up', 'overlay-down'],
      shells: 'positions',
    },
    {
      // An older desktop app (before 1.3.0, Windows only) still moves the overlay step by step on these keys.
      id: 'move-classic',
      group: 'overlay',
      icon: 'move',
      label: 'Move the overlay',
      description: 'Step by step; add Shift for bigger steps.',
      accelerator: 'CommandOrControl+Alt+Up',
      keysOverride: 'CommandOrControl+Alt+Arrows',
      scope: 'global',
      actions: [],
      shells: 'classic',
    },
    {
      id: 'screenshot',
      group: 'screenshots',
      icon: 'screenshot',
      label: 'Answer from a screenshot',
      description: 'Takes a picture of the screen under the pointer and answers what it shows.',
      accelerator: keys.screenshot,
      scope: 'global',
      actions: ['screenshot'],
    },
    {
      id: 'screenshot-voice',
      group: 'screenshots',
      icon: 'screenshot-voice',
      label: 'Screenshot and voice question',
      description: 'A screenshot, then the question you say, sent together. Esc cancels.',
      accelerator: keys['screenshot-send'],
      scope: 'global',
      actions: ['screenshot-send'],
    },
    {
      id: 'voice-cancel',
      group: 'screenshots',
      icon: 'cancel',
      label: 'Cancel a voice question',
      description: 'Stops listening without sending; held only while it listens.',
      accelerator: hotkeyAccelerator('voice-cancel', mac),
      scope: 'global',
      actions: ['voice-cancel'],
    },
    {
      id: 'click-through',
      group: 'click-through',
      icon: 'click-through',
      label: 'Click-through on or off',
      description: 'Clicks and typing go to the app behind the overlay.',
      accelerator: keys['click-through'],
      scope: 'global',
      actions: ['click-through'],
    },
    {
      id: 'transcript',
      group: 'transcript',
      icon: 'transcript',
      label: 'Transcript on or off',
      description: 'Shows or hides the transcript: bars in focus, or any app in a Compass call.',
      accelerator: hotkeyAccelerator('transcript', mac),
      scope: 'focused',
      actions: ['transcript'],
      shells: 'positions',
    },
    {
      id: 'clear-transcript',
      group: 'transcript',
      icon: 'clear-transcript',
      label: 'Clear transcript',
      description: 'Takes the words on screen away; the call goes on.',
      accelerator: keys['clear-transcript'],
      scope: 'global',
      actions: ['clear-transcript'],
      note: mac
        ? 'Command+Shift+Delete opens Clear browsing data in Chrome.'
        : 'Released whenever the overlay is hidden or collapsed.',
    },
    {
      id: 'record',
      group: 'recording',
      icon: 'record',
      label: 'Start or stop recording',
      description: 'Asks before it starts, and before it stops.',
      accelerator: keys.record,
      scope: 'global',
      actions: ['record'],
    },
  ];
  // ADR-0162: the keys shown for a group, and what a moved one was, are written from the registered keys themselves,
  // so the list can never show other keys than the ones that work.
  return rows.map((row) => {
    if (row.actions.length === 0) return row;
    const shown = row.actions.map((action) => hotkeyAccelerator(action, mac));
    const before = row.actions.map(
      (action) => keyBefore(action, mac) ?? hotkeyAccelerator(action, mac),
    );
    return {
      ...row,
      ...(shown.length > 1 ? { keysOverride: groupKeys(shown) } : {}),
      ...(before.some((keys, at) => keys !== shown[at]) ? { changedFrom: groupKeys(before) } : {}),
    };
  });
}

/**
 * ADR-0162, ADR-0174: what a shortcut's keys were before today's: ADR-0162's where they differ, otherwise the ones
 * before ADR-0161 (the same as today's for a shortcut that never moved).
 *
 * @param action The shortcut.
 * @param mac    True on macOS.
 * @returns The keys, or null for one that has no earlier default (Transcript, Escape).
 * Called from: hotkeyRows()
 */
function keyBefore(action: string, mac: boolean): string | null {
  if (!(action in HOTKEYS_BEFORE_0161)) return null;
  const movable = action as MovableHotkey;
  const last = HOTKEYS_0174[movable];
  const keys = last === hotkeyAccelerator(movable) ? HOTKEYS_BEFORE_0161[movable] : last;
  return mac ? macKeys(keys) : keys;
}

/** The list Settings and Help show on Windows (hotkeyRows(false)). */
export const HOTKEY_ROWS: readonly HotkeyRow[] = hotkeyRows(false);

/**
 * ADR-0110 (amended 25 Nov 2026): the shortcuts the page also handles itself while a Paramount AI window has
 * the keyboard (apps/web/src/platform/keymap.ts; Escape for the voice question; Ctrl+Alt+T for the transcript).
 * When another app holds one of these, it still works with Paramount AI in front, and in a browser these are
 * the ones that work (while the tab has the keyboard). The others (show or hide the overlay, its jumps and
 * nudges, Click-through, Rec) exist only as the desktop app's global shortcuts: held by another app, they do
 * not work at all, and a browser has none of them.
 */
export const PAGE_HANDLED_HOTKEYS: ReadonlySet<GlobalHotkey | 'transcript'> = new Set<
  GlobalHotkey | 'transcript'
>([
  'answer',
  'screenshot',
  'chat',
  'screenshot-send',
  'clear',
  'clear-transcript',
  'prev',
  'next',
  'zoom-in',
  'zoom-out',
  'zoom-reset',
  'script-bar',
  'compass',
  'ask-kite',
  'voice-cancel',
  'transcript',
]);

/**
 * Whether a shortcut still works through the page when the desktop app cannot hold it (PAGE_HANDLED_HOTKEYS).
 *
 * @param action The shortcut.
 * @returns True when the page handles it too (with Paramount AI in front, or in a browser tab).
 * Called from: apps/web/src/platform/desktop.ts (the in-call warning), desktopOnlyRow(); tests
 */
export function worksInPage(action: GlobalHotkey | 'transcript'): boolean {
  return PAGE_HANDLED_HOTKEYS.has(action);
}

/**
 * Whether a Settings row works only in the desktop app: none of its shortcuts is handled by the page (the
 * classic move row of a desktop app before 1.3.0 names none, and is desktop-only too).
 *
 * @param row The row.
 * @returns True for show or hide, the moves, Click-through and Rec.
 * Called from: apps/web/src/features/settings/HotkeyList.tsx; tests
 */
export function desktopOnlyRow(row: Pick<HotkeyRow, 'actions'>): boolean {
  return row.actions.every((action) => !worksInPage(action));
}

/** A shortcut a key-cap chip can show (v1.2.0, spec §4): any global or focused one. */
export type KeycapHotkey = GlobalHotkey | keyof typeof FOCUSED_HOTKEYS | 'chat-send' | 'transcript';

/**
 * The keys of a shortcut, from the one map above, so no screen ever writes a key itself.
 *
 * @param hotkey The shortcut.
 * @param mac    True on macOS (ADR-0110: a Mac's keys); default false.
 * @returns Its Electron accelerator.
 * Called from: apps/web/src/ui/KeyCap.tsx, apps/web/src/features/settings/HotkeyList.tsx; tests
 */
export function hotkeyAccelerator(hotkey: KeycapHotkey, mac = false): string {
  // ADR-0139 (Mac 1.8.3): on a Mac, Command (⌘) for Ctrl here too.
  if (hotkey === 'ask-kite') return mac ? macKeys(ASK_KITE_HOTKEY) : ASK_KITE_HOTKEY;
  if (hotkey === 'voice-cancel') return VOICE_CANCEL_HOTKEY;
  if (hotkey === 'chat-send') return CHAT_SEND_KEY;
  if (hotkey === 'transcript') return mac ? macKeys(TRANSCRIPT_HOTKEY) : TRANSCRIPT_HOTKEY;
  if (hotkey in FOCUSED_HOTKEYS) return focusedHotkeys(mac)[hotkey as FocusedHotkey];
  return globalHotkeys(mac)[hotkey as CallHotkey];
}

/**
 * ADR-0128: the keys to show for a shortcut, from the one source every screen uses (Settings → Hotkeys, Help, the
 * key-caps and the tooltips): the keys the desktop app reports holding when it reports them, otherwise this table's
 * keys for the computer. A desktop app that has not updated yet (Mac 1.8.0, Windows 1.7.4) still holds its own
 * release's keys, and those are the ones that work from other apps until it updates.
 *
 * @param hotkey   The shortcut.
 * @param mac      True for the Mac's keys.
 * @param statuses What the desktop app reported (checkHotkeys()); null in a browser or before it answers.
 * @returns The accelerator to show.
 * Called from: apps/web/src/ui/shownKeys.ts (shownAccelerator); tests
 */
export function heldAccelerator(
  hotkey: KeycapHotkey,
  mac: boolean,
  statuses: readonly HotkeyStatus[] | null,
): string {
  const own = hotkeyAccelerator(hotkey, mac);
  // The transcript key is never held (the page reads it, with this table's keys), and Escape and Enter are the
  // same everywhere: what an app reports for them says nothing about the keys that work.
  if (hotkey === 'transcript' || hotkey === 'voice-cancel' || hotkey === 'chat-send') return own;
  return statuses?.find((status) => status.action === hotkey)?.accelerator || own;
}

/**
 * ADR-0128: the modifiers of an accelerator, with the trailing plus ("Control+Alt+Left" → "Control+Alt+").
 *
 * @param accelerator An Electron accelerator.
 * @returns Everything before its last key ('' for a single key).
 * Called from: heldRowKeys()
 */
function modifiersOf(accelerator: string): string {
  // The last key can itself be "-" or "=", never "+", so the last plus ends the modifiers.
  const at = accelerator.lastIndexOf('+');
  return at < 0 ? '' : accelerator.slice(0, at + 1);
}

/**
 * ADR-0128 (ADR-0095 generalised): the keys a Settings or Help row shows. A row stands for one shortcut or for a
 * group written in words ("Control+Left / Right", "CommandOrControl+Shift+Arrows"). When the desktop app reports
 * holding different keys for one of the row's shortcuts, the row shows those: for a group, the reported modifiers
 * in place of the table's ("Control+Alt+Left / Right" for a Mac 1.8.0 app, "CommandOrControl+Alt+Arrows" for a
 * Windows app before 1.7.0).
 *
 * @param row      The row.
 * @param statuses What the desktop app reported (null in a browser, before it answers, or for the other
 *                 computer's set).
 * @param mac      True for the Mac's keys (the row's own are then the Mac's).
 * @returns The accelerator, or the group in words, to show.
 * Called from: apps/web/src/features/settings/HotkeyList.tsx (rowKeys); tests
 */
export function heldRowKeys(
  row: Pick<HotkeyRow, 'accelerator' | 'keysOverride' | 'actions'>,
  statuses: readonly HotkeyStatus[] | null,
  mac: boolean,
): string {
  const shown = row.keysOverride ?? row.accelerator;
  // The first of the row's shortcuts that the app holds on other keys than the table's.
  const status = (statuses ?? []).find(
    (candidate) =>
      row.actions.includes(candidate.action) &&
      candidate.action !== 'transcript' &&
      candidate.accelerator !== '' &&
      candidate.accelerator !== hotkeyAccelerator(candidate.action, mac),
  );
  if (!status) return shown;
  if (!row.keysOverride) return status.accelerator;
  // ADR-0161: an older app's keys can differ in the last key too, so the group is written from all it reports.
  // (Only what it reports: an app from before one of them has no such key.)
  return groupKeys(
    row.actions.flatMap((action) => {
      const keys = statuses?.find((candidate) => candidate.action === action)?.accelerator;
      return keys ? [keys] : [];
    }),
  );
}

/**
 * ADR-0161: several combinations as a group in words: "CommandOrControl+Left / Right" when they share their
 * modifiers ("…+Arrows" for all four arrows), otherwise each in full.
 *
 * @param accelerators The combinations, in the row's order.
 * @returns The group, as keyCombos() splits it.
 * Called from: heldRowKeys(), movedHotkeys()
 */
export function groupKeys(accelerators: readonly string[]): string {
  const modifiers = modifiersOf(accelerators[0] ?? '');
  if (accelerators.some((keys) => modifiersOf(keys) !== modifiers)) return accelerators.join(' / ');
  const last = accelerators.map((keys) => keys.slice(modifiers.length));
  const arrows = ['Left', 'Right', 'Up', 'Down'];
  if (last.length === 4 && arrows.every((arrow) => last.includes(arrow)))
    return `${modifiers}Arrows`;
  return modifiers + last.join(' / ');
}

/** ADR-0161: a shortcut that had an earlier default. */
export type MovableHotkey = keyof typeof HOTKEYS_BEFORE_0161;

/**
 * ADR-0161, ADR-0162, ADR-0174: the keys a shortcut has now, given the keys it had: one on an earlier default (from
 * before ADR-0161, ADR-0161's or ADR-0162's) moves to today's default, and any other (a key the user chose) is kept.
 *
 * @param action The shortcut.
 * @param had    The keys it had (an Electron accelerator).
 * @param mac    True on macOS.
 * @returns The keys it has now.
 * Called from: movedHotkeys(); tests
 */
export function migrateHotkey(action: MovableHotkey, had: string, mac: boolean): string {
  const earlier = [
    HOTKEYS_BEFORE_0161[action],
    HOTKEYS_0161[action],
    HOTKEYS_0162[action],
    HOTKEYS_0174[action],
  ];
  return earlier.some((keys) => had === (mac ? macKeys(keys) : keys))
    ? hotkeyAccelerator(action, mac)
    : had;
}

/** ADR-0161: one changed row of the one-time notice. */
export interface MovedHotkey {
  /** The row's id. */
  id: string;
  /** The action's name. */
  label: string;
  /** The keys before (an accelerator, or a group in words). */
  from: string;
  /** The keys now. */
  to: string;
}

/**
 * ADR-0161: what the one-time notice lists: each row whose keys moved with the new defaults, against the last release's
 * (ADR-0174: ADR-0162's). A shortcut the user had set to other keys (there is no way to in the app yet) is not moved and
 * not listed.
 *
 * @param mac True on macOS.
 * @param had The keys the user had for some shortcuts (the last release's defaults for the others).
 * @returns The rows, most used first.
 * Called from: apps/web/src/features/notices/HotkeysMovedNotice.tsx; tests
 */
export function movedHotkeys(
  mac: boolean,
  had: Readonly<Partial<Record<MovableHotkey, string>>> = {},
): MovedHotkey[] {
  return hotkeyRows(mac).flatMap((row) => {
    const moves = row.actions.flatMap((action) => {
      if (!(action in HOTKEYS_BEFORE_0161)) return [];
      const movable = action as MovableHotkey;
      const last = HOTKEYS_0174[movable];
      const from = had[movable] ?? (mac ? macKeys(last) : last);
      const to = migrateHotkey(movable, from, mac);
      return from === to ? [] : [{ from, to }];
    });
    if (moves.length === 0) return [];
    return [
      {
        id: row.id,
        label: row.label,
        from: groupKeys(moves.map((move) => move.from)),
        to: groupKeys(moves.map((move) => move.to)),
      },
    ];
  });
}

/** What each part of an accelerator looks like on a key-cap chip. */
const KEYCAP_SYMBOLS: Readonly<Record<string, string>> = {
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  // ADR-0110: a Mac's keys name ⌘ and ⌃ themselves (Control+Alt, Control+Command).
  Command: '⌘',
  Shift: '⇧',
  Backspace: '⌫',
  Enter: '↵',
  Space: '␣',
  Left: '←',
  Right: '→',
  Up: '↑',
  Down: '↓',
};

/**
 * An accelerator as a key-cap chip's parts: ["Ctrl", "⇧", "↵"] on Windows, ["⌘", "⇧", "↵"] on macOS
 * (spec §4: on macOS, Ctrl shows as ⌘). ADR-0110: "Control" is ⌃ on a Mac (Ctrl elsewhere).
 *
 * @param accelerator An Electron accelerator.
 * @param mac         True on macOS.
 * @returns The parts, in order.
 * Called from: apps/web/src/ui/KeyCap.tsx; tests
 */
export function keycapParts(accelerator: string, mac: boolean): string[] {
  return accelerator.split('+').map((part) => {
    if (part === 'CommandOrControl') return mac ? '⌘' : 'Ctrl';
    if (part === 'Control') return mac ? '⌃' : 'Ctrl';
    if (part === 'Alt') return mac ? '⌥' : 'Alt';
    return KEYCAP_SYMBOLS[part] ?? part;
  });
}

/**
 * An accelerator in words for a button or a list: "Ctrl+Enter" on Windows, "⌘ Enter" on macOS.
 * ADR-0110: "Control" is ⌃ and "Command" ⌘ on a Mac ("⌃ ⌥ ←").
 *
 * @param accelerator An Electron accelerator.
 * @param mac         True on macOS.
 * @returns The label.
 * Called from: the live view's and overlay's buttons, Settings; tests
 */
export function hotkeyLabel(accelerator: string, mac: boolean): string {
  const keys = accelerator
    .replace('CommandOrControl', mac ? '⌘' : 'Ctrl')
    .replace(/\bControl\b/, mac ? '⌃' : 'Ctrl')
    .replace(/\bCommand\b/, '⌘')
    .replace('Alt', mac ? '⌥' : 'Alt')
    .replace('Shift', mac ? '⇧' : 'Shift')
    .replace('Backspace', '⌫')
    .replace('Enter', '↵')
    .replace('Space', '␣')
    .replace(/\bLeft\b/, '←')
    .replace(/\bRight\b/, '→')
    .replace(/\bUp\b/, '↑')
    .replace(/\bDown\b/, '↓')
    .replaceAll('PageUp', 'PgUp')
    .replaceAll('PageDown', 'PgDn');
  return mac ? keys.replaceAll('+', ' ') : keys;
}

/**
 * ADR-0139: a row's keys as separate combinations, for Settings → Hotkeys' key-cap chips. A group written in words
 * shares the first key's modifiers: "Command+Left / Right" → ["Command+Left", "Command+Right"],
 * "CommandOrControl+= / - / 0" → three. "…+Arrows" stays one combination (its last part is the arrow keys).
 *
 * @param keys A row's keys (heldRowKeys()).
 * @returns The combinations, in order.
 * Called from: apps/web/src/features/settings/HotkeyList.tsx (KeyChips); tests
 */
export function keyCombos(keys: string): string[] {
  const [first = '', ...rest] = keys.split(' / ');
  const modifiers = modifiersOf(first);
  return [first, ...rest.map((key) => modifiers + key)];
}

/** ADR-0139: what a screen reader says for each key part ("Command, Enter"). */
const SPOKEN_KEYS: Readonly<Record<string, string>> = {
  Shift: 'Shift',
  Enter: 'Enter',
  Space: 'Space',
  Left: 'Left arrow',
  Right: 'Right arrow',
  Up: 'Up arrow',
  Down: 'Down arrow',
  Arrows: 'arrow keys',
  Escape: 'Escape',
  '=': 'Equals',
  '-': 'Minus',
  "'": 'Quote',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  ';': 'Semicolon',
  '[': 'Left bracket',
  ']': 'Right bracket',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
};

/**
 * ADR-0139: one key combination in words for a screen reader: "Command, Enter" on a Mac, "Control, Shift, Enter" on
 * Windows. On a Mac Backspace is the key marked "delete", and Alt is Option.
 *
 * @param accelerator An Electron accelerator ("Command+Shift+Enter").
 * @param mac         True for the Mac's key names.
 * @returns The words, parts joined by commas.
 * Called from: apps/web/src/features/settings/HotkeyList.tsx (KeyChips); tests
 */
export function spokenKeys(accelerator: string, mac: boolean): string {
  return accelerator
    .split('+')
    .map((part) => {
      if (part === 'CommandOrControl') return mac ? 'Command' : 'Control';
      if (part === 'Command') return 'Command';
      if (part === 'Control') return 'Control';
      if (part === 'Alt') return mac ? 'Option' : 'Alt';
      if (part === 'Backspace') return mac ? 'Delete' : 'Backspace';
      return SPOKEN_KEYS[part] ?? part;
    })
    .join(', ');
}
