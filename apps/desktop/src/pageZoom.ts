/**
 * File: apps/desktop/src/pageZoom.ts
 * Purpose: Holds every window of the app at 100 % zoom (ADR-0198). Chromium's own page zoom is off everywhere, on
 *          Windows and on a Mac: the keys (Ctrl or ⌘ with +, =, −, _ or 0, the number pad's too), Ctrl with the mouse
 *          wheel, and pinching. Chromium keeps a zoom level per website on this computer and gives it to every window
 *          of that site, so one press on the launch card used to resize the overlay too, and still did after a restart;
 *          a level left from an earlier version is put back to 100 % whenever a window opens a page.
 *          Keys with Alt (Option) are left alone: Paramount AI's own shortcuts use them, and AltGr types characters.
 * Used by: src/main.ts (start(), once, before the first window, so it covers every window the app ever makes);
 *          tests/unit/pageZoom.test.ts
 * Depends on: electron (types only)
 * Architecture: docs/decisions/ADR-0198-no-zoom.md (replaces ADR-0120's reset, which ran on a Mac only)
 */
import type { App, Input, WebContents } from 'electron';

/** The characters Chromium zooms on, with Ctrl or ⌘. */
const ZOOM_CHARACTERS: ReadonlySet<string> = new Set(['+', '=', '-', '_', '0']);

/**
 * The same keys by their place on the keyboard: on a layout where the 0 key types another character (French: "à")
 * Chromium still resets the zoom on it, and the number pad's keys are named here whatever Num Lock says.
 */
const ZOOM_PLACES: ReadonlySet<string> = new Set([
  'Equal',
  'Minus',
  'Digit0',
  'NumpadAdd',
  'NumpadSubtract',
  'Numpad0',
]);

/**
 * Whether a key press is one of the zoom shortcuts: Ctrl or ⌘ (with or without Shift, never with Alt) and a zoom key.
 *
 * @param input The key press, as Electron gives it before the page sees it.
 * @returns True for a zoom shortcut.
 * Called from: lockZoom(); tests
 */
export function isZoomKey(
  input: Pick<Input, 'key' | 'code' | 'control' | 'meta' | 'alt'>,
): boolean {
  if (!(input.control || input.meta) || input.alt) return false;
  return ZOOM_CHARACTERS.has(input.key) || ZOOM_PLACES.has(input.code);
}

/** The part of a window's web contents lockZoom() uses. */
export type ZoomContents = Pick<
  WebContents,
  'on' | 'getZoomLevel' | 'setZoomLevel' | 'setVisualZoomLevelLimits' | 'isDestroyed'
>;

/**
 * Locks one window's page at 100 %: the zoom keys never reach the page or the menu, Ctrl with the wheel and pinching
 * change nothing, and a stored zoom level is undone each time a page opens.
 *
 * @param contents The window's web contents.
 * Called from: lockZoomEverywhere(); tests
 */
export function lockZoom(contents: ZoomContents): void {
  /** Puts the page at 100 % (level 0), which also removes the level Chromium stored for the site. */
  const reset = () => {
    if (!contents.isDestroyed() && contents.getZoomLevel() !== 0) contents.setZoomLevel(0);
  };
  contents.on('before-input-event', (event, input) => {
    // Stops the page's key events and the menu's shortcuts for this press.
    if (isZoomKey(input)) event.preventDefault();
  });
  // Ctrl with the wheel: Chromium only asks for a zoom here; nothing in the app answers it, and the level stays 0.
  contents.on('zoom-changed', reset);
  // The stored level is applied when the site's page is opened, so it is undone before the page is drawn.
  contents.on('did-navigate', reset);
  contents.on('dom-ready', () => {
    reset();
    if (contents.isDestroyed()) return;
    // Pinching. The limits belong to the loaded page, so they are set on every load; a page that goes away
    // meanwhile rejects the call, and its successor sets them again.
    contents.setVisualZoomLevelLimits(1, 1).catch(() => undefined);
  });
  contents.on('did-finish-load', reset);
}

/**
 * Locks the page zoom of every window the app makes from now on: the launch card and sign-in, the call window, the
 * overlay (Compass is a panel in it), Settings and the other page windows, the snap zones and the recording player.
 *
 * @param app The Electron app (only its 'web-contents-created' event).
 * Called from: start() in main.ts, before any window exists; tests
 */
export function lockZoomEverywhere(app: Pick<App, 'on'>): void {
  app.on('web-contents-created', (_event, contents) => lockZoom(contents));
}
