# ADR-0150: Development runs use their own Windows app ID; the installed app repairs a shortcut they left

- **Status:** Accepted (1 Dec 2026, the developer's brief: "after updating to Windows 1.7.7, the running app shows as 'Electron' with the default Electron icon in the Windows taskbar… Build Windows 1.7.8")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.3 (main.ts), §10 (installation), version 4.81.0
- **Supersedes / superseded by:** amends ADR-0069 (the AppUserModelID shared with the installer's Start-menu shortcut)

## Context

On the developer's PC, after the update to Windows 1.7.7, the taskbar, Start and the other Windows surfaces showed the app as **"Electron" with Electron's default icon**.

What we measured on 1 Dec 2026:
- **The 1.7.7 program is correct.** Its version information says "Paramount AI" (FileDescription, ProductName) and it carries our icon. The installed app and the build are byte-for-byte the published installer's content. `electron-builder.yml` (appId, productName, `win.icon`) and the start order (`setAppUserModelId` before any window) did not change between 1.7.6 and 1.7.7. Nothing in ADR-0149 (F5, F7) runs before the ID is set.
- **Two Start-menu shortcuts carried the app's AppUserModelID `co.paramountintelligence.kite`:**
  - `Paramount AI.lnk`, the installer's, which opens `%LOCALAPPDATA%\Programs\kite\Paramount AI.exe`;
  - `Electron.lnk`, created 25 Nov 2026 19:35. It opens plain `electron.exe` in another checkout's `node_modules`, has Electron's icon and a toast activator CLSID. That CLSID is registered under `HKCU\Software\Classes\CLSID` to the same `electron.exe`.
- **Windows resolved the ID to "Electron".** `Get-StartApps` listed `co.paramountintelligence.kite` as "Electron". The 1.7.7 program, started from a temporary folder with a temporary profile, showed Electron's icon on its taskbar button (captured 1 Dec 2026).

**Cause.**
- Electron 44 writes a Start-menu shortcut with a toast activator by itself the first time an app shows a Windows notification. Its docs for `app.setToastActivatorCLSID` say "baked into the registration/shortcut".
- `main.ts` set the installed app's ID on every Windows run, including development runs of plain `electron.exe`. So a development run that showed a notification wrote `Electron.lnk` with the installed app's ID. Before ADR-0131 removed them, the shell showed the Drive "saved" notification.
- Windows names an app, and picks its taskbar, Start, Alt+Tab, jump-list and notification icon, from the Start-menu shortcut with the same ID. With two such shortcuts it picked the development one.
- The shortcut existed from 25 Nov. Windows reads this mapping again when the shell is told about install changes, which the 1.7.7 update did. That is the likely reason it showed only after the 1.7.7 update; not proven.

Only a PC where a development or test run of plain Electron showed a notification is affected. A team member who only installs the app has no such shortcut. The Mac is not affected: a development run there is a different bundle (`com.github.Electron`), and the published Mac 1.8.4 bundle has the name "Paramount AI", ID `co.paramountintelligence.kite` and its own `icon.icns` (read from the published zip, 1 Dec 2026).

## Decision

1. **A development or test run uses its own ID.**
   - `apps/desktop/src/appUserModel.ts`: `appUserModelId(app.isPackaged)` returns `co.paramountintelligence.kite` for the installed app and `co.paramountintelligence.kite.dev` for plain `electron.exe`.
   - A shortcut Electron makes for a development run can then never stand in for the installed app. The installed app's ID does not change, so its pins, shortcuts and notification settings keep working.
2. **The installed Windows app repairs a shortcut a development run left.**
   - At each start, before any window, `relabelDevShortcuts()` reads the shortcuts directly in the user's Start-menu Programs folder.
   - A shortcut is matched only when it carries the installed app's ID **and** opens a program named `electron.exe`. A match is given the development ID; only its ID changes, and the file stays.
   - The installed app's own shortcut opens `Paramount AI.exe`, and other apps' shortcuts have other IDs, so neither is ever touched.
   - The Store build is excluded. The shell log records `start-menu-dev-shortcuts-relabelled` with the count (no paths).
3. **Windows 1.7.8.** The Mac stays on 1.8.4.

## Consequences

- An affected PC shows "Paramount AI" with our icon again at the first start of 1.7.8, with no manual step.
- Development runs show under their own entry ("Electron") and no longer share the installed app's taskbar group, pins or notification settings. This is what they should do.
- A start reads one folder of shortcuts, a few milliseconds.
- Rollback: Windows 1.7.7 brings back the old ID handling, and the already relabelled shortcut stays relabelled.

## Alternatives considered

- **Deleting the development shortcut.** That removes a file the app did not make. Relabelling is enough and keeps the developer's file.
- **Only fixing the developer's PC by hand.** Any teammate who ran the shell from source would hit the same problem, and the next development run would make the shortcut again.
- **Setting the development ID only in tests.** `pnpm dev` and `electron .` would still use the installed app's ID.

## Validation

- Unit tests: `apps/desktop/tests/unit/appUserModel.test.ts` (the IDs; only plain-electron shortcuts with our ID are relabelled; nothing throws).
- On the developer's PC (1 Dec 2026): 1.7.7 shows Electron's icon; 1.7.8, started from a temporary folder with a temporary profile, relabels `Electron.lnk`, and Windows resolves the ID to "Paramount AI" (`Get-StartApps`), with our icon on the taskbar button.
- Local install check: 1.7.7 updates to 1.7.8 (`apps/desktop/tests/update-check.ts`), before and after publishing.
