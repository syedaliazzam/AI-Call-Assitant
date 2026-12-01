/**
 * File: apps/desktop/src/appUserModel.ts
 * Purpose: The Windows AppUserModelID the app runs under, and the start-time repair of Start-menu shortcuts that
 *          a development run of Electron left with the installed app's ID (Windows 1.7.8, ADR-0150).
 *          Windows names a running app, and picks its taskbar, Start, Alt+Tab and notification icon, from the
 *          Start-menu shortcut that carries the same AppUserModelID. Electron writes such a shortcut by itself the
 *          first time an app shows a notification (with a toast activator). Before 1.7.8 a development run (plain
 *          electron.exe from node_modules) used the installed app's ID, so it left "Electron.lnk" with that ID, and
 *          Windows then showed the installed app as "Electron" with Electron's icon.
 * Used by: src/main.ts (ensureSingleInstance: the ID; start: the repair, packaged Windows app only)
 * Depends on: node:path
 * Architecture: docs/decisions/ADR-0150-windows-app-id-for-development-runs.md (ADR-0069: the ID itself)
 */
import path from 'node:path';

/**
 * The installed app's AppUserModelID: electron-builder.yml's appId, which the installer gives the Start-menu
 * shortcut (1.5.1, ADR-0069). Never changes: Windows knows the installed app, its pins and its notifications by it.
 */
export const APP_USER_MODEL_ID = 'co.paramountintelligence.kite';

/**
 * ADR-0150: the ID of a development or test run (an unpackaged app: plain electron.exe). Different from the
 * installed app's, so any shortcut Electron makes for such a run can never stand in for the installed app.
 */
export const DEV_APP_USER_MODEL_ID = 'co.paramountintelligence.kite.dev';

/**
 * The AppUserModelID this run uses.
 *
 * @param isPackaged app.isPackaged: true for the installed app, false for a run of plain electron.exe.
 * @returns APP_USER_MODEL_ID for the installed app, DEV_APP_USER_MODEL_ID otherwise.
 * Called from: ensureSingleInstance() in main.ts; tests
 */
export function appUserModelId(isPackaged: boolean): string {
  return isPackaged ? APP_USER_MODEL_ID : DEV_APP_USER_MODEL_ID;
}

/** What a shortcut says, as far as the repair needs it. */
export interface ShortcutInfo {
  /** The program the shortcut opens. */
  target: string;
  /** The shortcut's AppUserModelID, if it has one. */
  appUserModelId?: string;
}

/** What relabelDevShortcuts() needs (node:fs and Electron's shell in the app; fakes in tests). */
export interface ShortcutRepairDeps {
  /** The file names in a folder (not its subfolders); none when the folder cannot be read. */
  list: (dir: string) => string[];
  /** A shortcut's details, or null when it cannot be read. */
  read: (file: string) => ShortcutInfo | null;
  /** Changes only a shortcut's AppUserModelID (the rest stays). True when it was written. */
  setId: (file: string, info: ShortcutInfo, id: string) => boolean;
}

/**
 * Whether a shortcut is one a development run left with the installed app's ID: it carries APP_USER_MODEL_ID but
 * opens plain electron.exe (the installed app is "Paramount AI.exe"; electron-builder renames the program).
 *
 * @param info The shortcut's details.
 * @returns True for such a shortcut.
 * Called from: relabelDevShortcuts(); tests
 */
export function isDevShortcutWithOurId(info: ShortcutInfo): boolean {
  return (
    info.appUserModelId === APP_USER_MODEL_ID &&
    path.win32.basename(info.target).toLowerCase() === 'electron.exe'
  );
}

/**
 * ADR-0150: gives every Start-menu shortcut that a development run left with the installed app's ID the
 * development ID instead, so Windows names the installed app from its own shortcut ("Paramount AI", our icon)
 * again. The shortcut itself stays (only its ID changes); shortcuts of other programs are never touched. Never
 * throws: a shortcut that cannot be read or written is left as it is.
 *
 * @param startMenuDir The user's Start-menu Programs folder (%APPDATA%\Microsoft\Windows\Start Menu\Programs),
 *                     where Electron writes its shortcut.
 * @param deps         The file system and shortcut access.
 * @returns How many shortcuts were relabelled (0 on almost every start).
 * Called from: start() in main.ts (packaged Windows app, not the Store build); tests
 */
export function relabelDevShortcuts(startMenuDir: string, deps: ShortcutRepairDeps): number {
  let relabelled = 0;
  for (const name of deps.list(startMenuDir)) {
    if (!name.toLowerCase().endsWith('.lnk')) continue;
    const file = path.win32.join(startMenuDir, name);
    try {
      const info = deps.read(file);
      if (info && isDevShortcutWithOurId(info) && deps.setId(file, info, DEV_APP_USER_MODEL_ID)) {
        relabelled += 1;
      }
    } catch {
      // A locked or broken shortcut: leave it; the app starts normally.
    }
  }
  return relabelled;
}
