# ADR-0198: No zoom in any window

- **Status:** Accepted (16 Dec 2026), on the owner's request to remove the zoom shortcuts and the zoom completely.
- **Date:** 2026-12-16
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5, §7.3 (version 4.111.0)
- **Supersedes / superseded by:** removes the zoom keys of ADR-0082 and ADR-0162, the Zoom rows of ADR-0041 and the
  window scaling of ADR-0085; replaces ADR-0120's reset, which ran on a Mac only. An explicit exception, for the zoom
  keys alone, to the rule that existing hotkeys do not change.

## Context

The app had two zooms, which did not know about each other:

1. **Chromium's page zoom, on Windows.** The app kept Electron's default menu there, whose View menu zooms on Ctrl+0,
   Ctrl++ and Ctrl+−. It worked in every window, the launch card included. Chromium stores the level per website, and
   all of the app's windows show the same website, so zooming the launch card also resized the overlay, and the level
   was still there after a restart. A Mac lost those menu items in 1.8.0 (ADR-0120), but did not block the keys.
2. **The app's own zoom (80 to 130 %).** The call held Ctrl+Alt+] / [ / ; from every app, the page also took Ctrl+= / −
   / 0, and the ⋮ menus of the launch card and the overlay had a Zoom row. The overlay window was resized with it.

## Decision

1. **Every window is held at 100 %** (`apps/desktop/src/pageZoom.ts`, for every web contents the app makes, on Windows
   and on a Mac): Ctrl or ⌘ with +, =, −, _ or 0, the number pad's too, is stopped before the page and the menu see it;
   Ctrl with the wheel changes nothing; pinching is limited to 100 %. A level stored by an earlier version is set back
   when a page opens. Keys with Alt are left alone (the app's own shortcuts, and AltGr, which types characters).
2. **The Windows menu is Electron's default without its zoom items** (`windowsMenu.ts`). Every other item and shortcut
   stays.
3. **The app's own zoom is gone:** the three shortcuts, their Settings row, both Zoom rows, the stored setting
   (`kite.uiZoom`, deleted when a window opens), the CSS zoom and the overlay window's scaling.
4. **Answer text size stays** (⋮ → Display). It changes the size of the answer and transcript text only.

## Consequences

- A person who had zoomed sees every window at 100 % after the update.
- An app that has not updated (Windows 1.7.25, Mac 1.8.22) still holds Ctrl+Alt+] / [ / ; during a call; the page
  ignores them. Chromium's own zoom on Windows stops with 1.7.26.
- In a plain browser tab the browser's own zoom still works. It belongs to the browser.
- Ctrl+Alt+] / [ / ; are free for other apps during a call.

## Alternatives considered

- **Only dropping the menu items:** a level already stored would stay, and the wheel and pinching were not covered.
- **Blocking the keys but keeping the Zoom rows:** the owner asked for the zoom itself to go.

## Validation

- Unit: `pageZoom.test.ts` (the keys in each window, the stored level, the wheel and pinch limits, and that no shortcut
  of the app is caught), `windowsMenu.test.ts`, `keymap.test.ts`, `hotkeys.test.ts`, `appearancePrefs.test.ts`.
- Real shell, real key events (`smoke.spec.ts`): the launch panel, the main window and the overlay stay at 100 %, and a
  stored level goes back to 100 %. Against the released code the same test fails: the overlay went to 110 %.
