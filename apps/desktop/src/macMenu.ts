/**
 * File: apps/desktop/src/macMenu.ts
 * Purpose: The macOS menu bar's application menu (desktop 1.8.0, ADR-0111). On a Mac the app menu's
 *          shortcuts work in every window, including the frameless overlay, which on Windows has no menu.
 *          Electron's default menu would let ⌘R reload a call's page (ending the call), ⌘W close the overlay
 *          mid-call, ⌘M minimise it, and ⌥⌘I open the developer tools. This menu keeps what a Mac app needs:
 *          About, Hide, Hide Others, Show All and Quit (⌘Q goes through the usual exit, so Drive uploads
 *          finish first, ADR-0106); Edit (⌘C / ⌘V / ⌘X / ⌘A / ⌘Z only work in text boxes on a Mac when
 *          the menu has them); full screen; and the Window menu's Zoom and Bring All to Front. Windows and
 *          Linux have src/windowsMenu.ts. Mac 1.8.1: "Check for Updates…" under About.
 *
 *          ADR-0120: no page zoom (⌘0 / ⌘+ / ⌘−). Those roles were Chromium's own zoom: ⌘+ on the overlay shrank its
 *          page in CSS pixels, so the transcript and the answer stacked. ADR-0198: no window zooms any more
 *          (src/pageZoom.ts); the Window menu's Zoom item is macOS's own "fit the window", not a page zoom.
 *          The menu holds no ⌘ key the call uses (its keys: ⌘Q, ⌘H, ⌥⌘H, ⌘Z / ⇧⌘Z / ⌘X / ⌘C / ⌘V / ⌘A, ⌃⌘F).
 * Used by: src/main.ts (start(), on macOS); tests/unit/macMenu.test.ts
 * Depends on: electron (MenuItemConstructorOptions type)
 * Architecture: docs/decisions/ADR-0111-mac-parity.md, ADR-0120
 */
import type { MenuItemConstructorOptions } from 'electron';

/**
 * The application menu for macOS.
 *
 * @param appName The app's name ("Paramount AI"), the first menu's title.
 * @param onCheckForUpdates Mac 1.8.1: "Check for Updates…", under About (the Mac convention). Absent: no item.
 * @returns The menu's template.
 * Called from: start() in main.ts (Menu.setApplicationMenu on macOS); tests
 */
export function macMenuTemplate(
  appName: string,
  onCheckForUpdates?: () => void,
): MenuItemConstructorOptions[] {
  return [
    {
      label: appName,
      submenu: [
        { role: 'about' },
        // Mac 1.8.1: no accelerator, so it takes no key from any window.
        ...(onCheckForUpdates
          ? [{ label: 'Check for Updates…', click: () => onCheckForUpdates() }]
          : []),
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      // ADR-0120: full screen only; no resetZoom / zoomIn / zoomOut (Chromium's page zoom, see the file header).
      submenu: [{ role: 'togglefullscreen' }],
    },
    {
      label: 'Window',
      role: 'window',
      submenu: [{ role: 'zoom' }, { type: 'separator' }, { role: 'front' }],
    },
  ];
}
