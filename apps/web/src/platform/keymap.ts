/**
 * File: apps/web/src/platform/keymap.ts
 * Purpose: The hotkeys (packages/shared/src/hotkeys.ts) as a key-press → action map, used for the
 *          in-page shortcuts (while a Kite window has focus) in the browser and the desktop app.
 * Used by: src/platform/browser.ts and src/platform/desktop.ts (onHotkey, listenForFocusedHotkeys)
 * Depends on: @kite/shared (HotkeyAction)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §7.3 (default hotkeys);
 *               day-04-answers.md Stage 6
 *
 * The modifier is Ctrl, and on a Mac Command (⌘) from Mac 1.8.3 (ADR-0139, as ParakeetAI; ⌃ in Mac 1.8.1 and 1.8.2,
 * ADR-0110 amended 27 Nov 2026). The in-page keys are listened for only while a call's page is open (and Ask AI on
 * signed-in pages). ADR-0161: the keys are read from the shared table (hotkeyAccelerator()), punctuation by its place
 * on the keyboard, as the desktop app's global shortcuts are. While the user types in a text box no shortcut is taken,
 * except two that edit nothing and are meant for use from the chat box itself (v1.2.0, spec S14): "Answer your own
 * question" (Ctrl+Shift+Space), and the screenshot and voice question (Ctrl+Alt+Enter).
 */
import {
  hotkeyAccelerator,
  type FocusedHotkey,
  type HotkeyAction,
  type KeycapHotkey,
} from '@kite/shared';

/** The parts of a keyboard event the keymap reads (a KeyboardEvent has them all). */
export interface KeyPress {
  /** The key's value, for example 'Enter', 'Backspace', 'ArrowLeft'. */
  key: string;
  /** Ctrl held. */
  ctrlKey: boolean;
  /** ⌘ (macOS) or the Windows key held. */
  metaKey: boolean;
  /** Shift held. */
  shiftKey: boolean;
  /** Alt / Option held. */
  altKey: boolean;
  /** True while the key is held down and repeating. */
  repeat: boolean;
  /** Where the key was pressed (checked for text boxes). */
  target: EventTarget | null;
  /**
   * The key's place on the keyboard ('Equal', 'ArrowLeft', 'KeyK'), when known. ADR-0110: on a Mac,
   * Option changes the character (⌥= types "≠"), so the Mac keys are matched by place.
   */
  code?: string;
  /**
   * ADR-0180 (amended 8 Dec 2026): whether a modifier is in effect (a KeyboardEvent has it). Read for 'AltGraph' only: where Ctrl+Alt
   * is AltGr and types a letter, that typing in a text box is not taken as the Compass key.
   */
  getModifierState?: (key: string) => boolean;
}

/**
 * Whether a key press happened in a place where the user types text.
 *
 * @param target The event target.
 * @returns True for inputs, text areas, selects and editable content.
 * Called from: hotkeyFor()
 */
function isTyping(target: EventTarget | null): boolean {
  const element = target as Partial<HTMLElement> | null;
  if (!element || typeof element.tagName !== 'string') return false;
  return (
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT' ||
    element.isContentEditable === true
  );
}

/** ADR-0161: the punctuation the Mac reads from a key's place while Option is held. */
const MAC_MARKS: Readonly<Record<string, string>> = {
  Semicolon: ';',
  BracketLeft: '[',
  BracketRight: ']',
};

/**
 * ADR-0139 (Mac 1.8.3): on a Mac the keys are the Windows keys with Command (⌘) for Ctrl, so a press is read as
 * Windows reads it with ⌘ in Ctrl's place (and Control in the Windows key's, so ⌃ with ⌘ is not a shortcut), except
 * that Option changes the character (⌥K types "˚", ⌥= types "≠"): with Option held, a letter, digit or punctuation
 * mark is read from the key's place (e.code).
 *
 * @param press The key press.
 * @returns The same press as Windows would see it: ⌘ as Ctrl, the key read from its place when Option is held.
 * Called from: hotkeyFor(); isTranscriptKey()
 */
function macPress(press: KeyPress): KeyPress {
  const place = press.code ?? '';
  const fromPlace =
    /^Key([A-Z])$/.exec(place)?.[1]?.toLowerCase() ??
    /^Digit([0-9])$/.exec(place)?.[1] ??
    (place === 'Equal' ? '=' : place === 'Minus' ? '-' : MAC_MARKS[place]);
  // Copied field by field: a KeyboardEvent's fields are getters, which a spread would not copy.
  return {
    key: press.altKey && fromPlace !== undefined ? fromPlace : press.key,
    // ADR-0139: ⌘ is the Mac's Ctrl here; Control held with it makes the press no shortcut (as Ctrl+Win on Windows).
    ctrlKey: press.metaKey,
    metaKey: press.ctrlKey,
    shiftKey: press.shiftKey,
    altKey: press.altKey,
    repeat: press.repeat,
    target: press.target,
    ...(press.code !== undefined ? { code: press.code } : {}),
  };
}

/** The shortcuts the page handles itself, in the order they are checked. */
const PAGE_KEYS = [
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
] as const satisfies readonly (HotkeyAction & KeycapHotkey)[];

/** The place (e.code) of each punctuation key the table uses, and the character Shift types on a US keyboard. */
const PUNCTUATION: Readonly<Record<string, { code: string; shifted: string }>> = {
  '=': { code: 'Equal', shifted: '+' },
  '-': { code: 'Minus', shifted: '_' },
  ';': { code: 'Semicolon', shifted: ':' },
  '[': { code: 'BracketLeft', shifted: '{' },
  ']': { code: 'BracketRight', shifted: '}' },
};

/** ADR-0174: how the browser names the arrow keys an accelerator writes as Left and Right (previous / next). */
const ARROWS: Readonly<Record<string, string>> = { Left: 'ArrowLeft', Right: 'ArrowRight' };

/** Old Ctrl+Alt / Command+Option forms accepted silently during the migration. */
const LEGACY_FOCUSED: Readonly<Partial<Record<FocusedHotkey, string>>> = {
  clear: 'CommandOrControl+Alt+Backspace',
  'clear-transcript': 'CommandOrControl+Alt+Shift+Backspace',
  prev: 'CommandOrControl+Alt+Left',
  next: 'CommandOrControl+Alt+Right',
};

/** Ctrl+/Command zoom aliases retained alongside the desktop accelerator during migration. */
const ZOOM_ALIASES: Readonly<Partial<Record<HotkeyAction, string>>> = {
  'zoom-in': 'CommandOrControl+=',
  'zoom-out': 'CommandOrControl+-',
  'zoom-reset': 'CommandOrControl+0',
};

/**
 * Whether a key press is a combination of the table.
 *
 * @param press       The press, as Windows sees it (macPress() on a Mac).
 * @param accelerator The combination ("CommandOrControl+Alt+G").
 * @returns True when exactly its modifiers and its key are pressed.
 * Called from: hotkeyFor()
 */
function isCombination(press: KeyPress, accelerator: string): boolean {
  // Ctrl with the Windows key (⌘ with ⌃ on a Mac) is never a shortcut.
  if (!press.ctrlKey || press.metaKey) return false;
  const parts = accelerator.split('+');
  const key = parts.at(-1)!;
  const mark = PUNCTUATION[key];
  const shiftedPunctuation = Boolean(mark && press.shiftKey && press.key === mark.shifted);
  if (
    press.altKey !== parts.includes('Alt') ||
    (press.shiftKey !== parts.includes('Shift') && !shiftedPunctuation)
  ) {
    return false;
  }
  // Punctuation by its place, so Shift and other layouts change nothing; by character where the place is unknown.
  if (mark) return press.code ? press.code === mark.code : [key, mark.shifted].includes(press.key);
  // Where Ctrl+Alt is AltGr, e.key is the letter it types ("ś" on a Polish layout), so typing that letter in the
  // page is never taken as a shortcut.
  return press.key.toLowerCase() === (key === 'Space' ? ' ' : (ARROWS[key] ?? key).toLowerCase());
}

/**
 * The hotkey action for a key press, or null when it is not a Kite shortcut.
 *
 * @param pressed The key press.
 * @param mac     True on macOS (Command, with letters read by place while Option is held), false elsewhere.
 * @returns One of PAGE_KEYS, or null.
 * Called from: listenForHotkeys(); tests
 */
export function hotkeyFor(pressed: KeyPress, mac: boolean): HotkeyAction | null {
  if (pressed.repeat) return null;
  // ADR-0180 (amended 8 Dec 2026): Compass's key is matched by its place and works from text boxes too (its own question box above all).
  if (isCompassKey(pressed, mac)) return 'compass';
  // ADR-0139: the same keys on a Mac, with Command (⌘).
  const press = mac ? macPress(pressed) : pressed;
  const action =
    PAGE_KEYS.find(
      (one) =>
        isCombination(press, hotkeyAccelerator(one)) ||
        (one in LEGACY_FOCUSED &&
          isCombination(press, LEGACY_FOCUSED[one as FocusedHotkey] ?? '')) ||
        (one in ZOOM_ALIASES && isCombination(press, ZOOM_ALIASES[one] ?? '')),
    ) ?? null;
  if (!action || !isTyping(pressed.target)) return action;
  return action === 'chat' || action === 'screenshot-send' ? action : null;
}

/**
 * ADR-0180 (amended 8 Dec 2026): whether a key press is the Compass key: Ctrl+Alt+C on Windows, ⌘⌥C on a Mac (the table's
 * 'CommandOrControl+Alt+C'). The C is read from the key's place (e.code 'KeyC'), because Option on a Mac types "ç"
 * and AltGr layouts type other letters. Unlike the other page keys it also works while the user types in a box
 * (Compass's own question box, the answer box): Ctrl+Alt+C / ⌘⌥C types nothing there. The one exception: on Windows,
 * where Ctrl+Alt is AltGr and C types a letter ("ć" on a Polish layout), a press in a text box is that letter.
 *
 * @param press The key press.
 * @param mac   True on macOS.
 * @returns True for the Compass key with exactly its modifiers (no Shift, no Windows key / ⌃).
 * Called from: hotkeyFor(); tests
 */
export function isCompassKey(press: KeyPress, mac: boolean): boolean {
  if (press.repeat) return false;
  // On a Mac ⌘ is Ctrl and Control is the Windows key (macPress()); Option is Alt on both.
  const ctrl = mac ? press.metaKey : press.ctrlKey;
  const win = mac ? press.ctrlKey : press.metaKey;
  if (!ctrl || win || !press.altKey || press.shiftKey) return false;
  // By place when the browser gives it; by character otherwise (an event without a code).
  const isC = press.code ? press.code === 'KeyC' : press.key.toLowerCase() === 'c';
  if (!isC) return false;
  if (mac || !isTyping(press.target)) return true;
  // Windows: AltGr typing a letter other than c (a single character) belongs to the text box.
  const altGr = press.getModifierState?.('AltGraph') === true;
  return !(altGr && press.key.length === 1 && press.key.toLowerCase() !== 'c');
}

/**
 * ADR-0082: whether a key press is Escape with no modifier, which cancels a voice question while it
 * listens (the page's own key handling while a Kite window has focus; desktop 1.6.4 also holds it from
 * other apps for those few seconds).
 *
 * @param press The key press.
 * @returns True for a plain Escape.
 * Called from: src/features/live/LiveAnswers.tsx, src/features/live/CompactLive.tsx; tests
 */
export function isVoiceCancelKey(press: KeyPress): boolean {
  return (
    press.key === 'Escape' && !press.ctrlKey && !press.metaKey && !press.altKey && !press.shiftKey
  );
}

/**
 * Whether a key press is the overlay's Transcript key (v1.3.0, ADR-0056: Ctrl+Alt+T; ⌘⌥T on a Mac, ADR-0139),
 * handled only by the overlay's own page while it has focus. Never while typing in a box, and never where
 * Ctrl+Alt is AltGr and types a letter (e.key is then that letter, not "t").
 *
 * @param press The key press.
 * @param mac   True on macOS.
 * @returns True for the Transcript key.
 * Called from: src/features/live/CompactView.tsx; tests
 */
export function isTranscriptKey(press: KeyPress, mac: boolean): boolean {
  // On macOS ⌘ is Ctrl, and Option changes e.key ("†"), so the key's place (e.code) is read there (macPress()).
  const read = mac ? macPress(press) : press;
  if (read.repeat || !read.altKey || read.shiftKey) return false;
  const held = read.ctrlKey && !read.metaKey;
  if (!held || isTyping(read.target)) return false;
  return read.key.toLowerCase() === 't';
}

/**
 * Listens for the Ask Kite shortcut alone, on every signed-in page. Unlike listenForHotkeys(), it
 * leaves every other key to the page and the browser, because no call is going on there.
 *
 * @param target  The window to listen on.
 * @param mac     True on macOS.
 * @param handler Called each time it is pressed.
 * @returns A function that stops listening.
 * Called from: browserPlatform.onAskKiteHotkey(), desktop platform onAskKiteHotkey(); tests
 */
export function listenForAskKite(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  mac: boolean,
  handler: () => void,
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (hotkeyFor(event, mac) !== 'ask-kite') return;
    event.preventDefault();
    handler();
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}

/**
 * Listens for the in-page shortcuts on a window.
 *
 * @param target  The window (or any event target) to listen on.
 * @param mac     True on macOS.
 * @param handler Called with each action.
 * @returns A function that stops listening.
 * Called from: browserPlatform.onHotkey(), desktop platform onHotkey(); tests
 */
export function listenForHotkeys(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  mac: boolean,
  handler: (action: HotkeyAction) => void,
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    const action = hotkeyFor(event, mac);
    if (!action) return;
    // The browser's own meaning of these keys (for example Ctrl+← = back in some browsers).
    event.preventDefault();
    handler(action);
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
