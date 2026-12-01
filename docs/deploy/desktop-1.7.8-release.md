# Release: Windows shows the app as Paramount AI again, not Electron (Windows 1.7.8; 1 Dec 2026)

ADR-0150; architecture 4.81.0. Windows only: the Mac stays on 1.8.4 and the web app is unchanged.

## The problem and its cause

After the update to Windows 1.7.7, the developer's PC showed the running app as **"Electron" with Electron's default icon** in the taskbar.

- **The 1.7.7 program itself was correct.**
  - Version information: FileDescription and ProductName "Paramount AI", our icon.
  - The installed copy matches the published installer.
  - Nothing that names the app changed from 1.7.6: `electron-builder.yml` (appId, productName, `win.icon`) and the start order (`setAppUserModelId` before any window).
- **A second Start-menu shortcut had the app's ID.**
  - `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Electron.lnk` was created 25 Nov 2026 19:35.
  - It opens plain `electron.exe` from another checkout's `node_modules` and has a toast activator.
  - It carries the AppUserModelID `co.paramountintelligence.kite`, the same as the installer's `Paramount AI.lnk`.
- **Windows' app list named the ID "Electron"** (`Get-StartApps`). Windows takes the taskbar, Start, Alt+Tab, jump-list and notification name and icon from that entry.
- **How the shortcut got there:**
  - Electron 44 writes such a shortcut by itself the first time an app shows a notification.
  - A development run (`electron .`) showed one: the Drive "saved" notification, before ADR-0131.
  - At that time every Windows run, development included, used the installed app's ID.
- **Why it showed only after 1.7.7 is not proven.** The likely reason: Windows re-reads the mapping when an install changes, which the update did.

## The fix (ADR-0150)

- **A development or test run now uses its own ID**, `co.paramountintelligence.kite.dev` (`apps/desktop/src/appUserModel.ts`).
- **The installed app repairs a shortcut a development run left.**
  - At each start, before any window, it gives the development ID to any shortcut directly in the user's Start-menu Programs folder that has its ID but opens `electron.exe`.
  - Only the ID changes; the file stays.
  - The installed app's own shortcut and other apps' shortcuts are never touched.
  - The shell log records `start-menu-dev-shortcuts-relabelled`.
- The installed app's own ID is unchanged, so pins, shortcuts and notification settings keep working across updates.

## Checks before publishing

- Lint, typecheck, unit tests (web 3,152; desktop 359, with `appUserModel.test.ts`) passed.
- **Windows 1.7.8** built from `desktop-1.7.8` @ `ca50d08` (`pnpm --filter @kite/desktop dist:win`; unsigned, like every earlier release).
  - Version information: "Paramount AI", 1.7.8.
- **Taskbar check on this PC.**
  - Method: the program extracted from the installer with 7za, started with a temporary profile. The app's own window was flashed to find its taskbar button, and only that button was captured.

    | Build | Taskbar button | Windows' name for `co.paramountintelligence.kite` |
    |---|---|---|
    | 1.7.7 (published) | ![1.7.7](../testing/v1.7.8-screenshots/taskbar-before-1.7.7.png) Electron's atom icon | **Electron** |
    | 1.7.8 | ![1.7.8](../testing/v1.7.8-screenshots/taskbar-after-1.7.8.png) our icon | **Paramount AI** |

  - After the 1.7.8 start, `Electron.lnk` has `co.paramountintelligence.kite.dev` and `Paramount AI.lnk` keeps `co.paramountintelligence.kite`. Windows lists them as two apps, "Electron" and "Paramount AI".
  - Task Manager shows the process description "Paramount AI" (as in 1.7.7).
- **Local install check** (`apps/desktop/tests/update-check.ts`; the 1.7.7 program extracted, a temporary profile, the 1.7.7 installer as the block source, the new release served on this computer): **PASS**, "1.7.7 found and downloaded 1.7.8, and verified it".
- **Not checked by a script:**
  - **Installing itself.** No installer is run on this PC, because it holds the developer's real app.
  - **The jump list.** A synthetic right-click did not open it.
  - **The tray tooltip and Alt+Tab.** Both use the same app entry and the unchanged icon and name. The team steps below cover them.

## Published

- **Windows 1.7.8:** https://github.com/Zainpak123/kite-releases/releases/tag/v1.7.8 (**Latest**).
  - `/download/windows` → `…/releases/latest/download/Paramount-AI-Setup-1.7.8.exe`.
  - **After publishing, the real feed:** `update-check.ts` with the 1.7.7 program and no folder: **PASS**, "1.7.7 found and downloaded 1.7.8, and verified it".
  - SHA-256 (GitHub's digests):
    - `Paramount-AI-Setup-1.7.8.exe` `f1d297547f38348e674c961c7273f9a16ef129da590a01a9eb2b00469eb26ae8`
    - `Paramount-AI-Setup-1.7.8.exe.blockmap` `37f94ede8a5b23fe059992f3ac1df493411033b273f55394b808956ceffe644a`
    - `latest.yml` `d91e0a7272211c75dd99483679dac624779d9376c5a201909563ba3b29015279`
- **Mac 1.8.4: not affected, not rebuilt.**
  - The published zip's `Info.plist`, read through range requests on 1 Dec 2026: CFBundleName and CFBundleDisplayName "Paramount AI", CFBundleIdentifier `co.paramountintelligence.kite`, CFBundleIconFile `icon.icns` (our icon). The helpers are "Paramount AI Helper …".
  - A development run on a Mac is a different bundle (`com.github.Electron`), so it cannot take the installed app's Dock name or icon.

## Rollback

| What broke | Do this |
|---|---|
| **Windows 1.7.8** (before many have it) | `gh release edit v1.7.7 -R Zainpak123/kite-releases --latest`. New checks find 1.7.7 again and download nothing; PCs already on 1.7.8 keep it. Fix forward as 1.7.9. Do not delete v1.7.8's files while PCs may be downloading them. |
| A relabelled development shortcut should get the old ID back | `Electron.lnk` from the developer's PC was backed up before the test. Copy it back over `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Electron.lnk`. Not recommended: Windows would show the installed app as "Electron" again. |

## For the team (about 2 minutes, Windows)

1. Let Paramount AI update to 1.7.8 (it updates itself when closed), or install `Paramount-AI-Setup-1.7.8.exe` from the release page.
2. Start it. Expected: the taskbar button shows the green parrot icon. Hovering shows "Paramount AI", Alt+Tab shows our icon, and the tray icon is the parrot.
3. Right-click the taskbar button. Expected: the jump list names **Paramount AI**. If the app is pinned, the pin still opens it.
4. Start menu → type "Paramount". Expected: **Paramount AI** with the parrot icon.
