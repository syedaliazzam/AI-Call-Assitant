/**
 * File: apps/desktop/src/windowsMenu.ts
 * Purpose: The application menu on Windows (and Linux). It is Electron's default menu without its zoom items (ADR-0198):
 *          until Windows 1.7.25 the app kept Electron's default, whose View menu zooms the page on Ctrl+0, Ctrl++ and
 *          Ctrl+−. Every other item, and so every other shortcut (reload, close, copy and paste, full screen), is the
 *          same as before.
 * Used by: src/main.ts (start()); tests/unit/windowsMenu.test.ts
 * Depends on: electron (MenuItemConstructorOptions type)
 * Architecture: docs/decisions/ADR-0198-no-zoom.md; the Mac's menu is src/macMenu.ts
 */
import type { MenuItemConstructorOptions } from 'electron';

/**
 * The application menu for Windows and Linux.
 *
 * @returns The menu's template.
 * Called from: start() in main.ts (Menu.setApplicationMenu, not on macOS); tests
 */
export function windowsMenuTemplate(): MenuItemConstructorOptions[] {
  return [
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      // Electron's viewMenu role always brings resetZoom, zoomIn and zoomOut, so its other items are listed here.
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    // Spelled out for the same reason: the windowMenu role has a "Zoom" item (a Mac's maximise).
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'close' }] },
    { role: 'help', submenu: [] },
  ];
}
