# ADR-0186: In-app desktop update notice, apply-on-close on the Mac, and a notice for older apps

- **Status:** Accepted
- **Date:** 2026-12-12
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` (version 4.98.0) §10
- **Supersedes / superseded by:** none (amends ADR-0028, ADR-0131, ADR-0185)
- **Releases:** web; Windows 1.7.25; Mac 1.8.22

## Context

A teammate still saw the old logo, although the new-logo releases were published and "updates apply
automatically". The code shows why a desktop user can stay on an old version without knowing it:

1. **Updates install only when the app really quits** (`autoInstallOnAppQuit`; Squirrel.Mac on quit).
   Since 5 Dec 2026 the windows have no taskbar button and the Mac app has no Dock icon
   (`skipTaskbar: true`, `app.dock.hide()`). Since Mac 1.8.21 the Mac has no menu bar item either.
   - **Windows:** closing the home panel with nothing else open quits (`window-all-closed` → `app.quit()`),
     which installs. But the panel has no taskbar button, so people leave it open behind other windows,
     and the app runs for days in the tray.
   - **Mac:** closing the last window never quits (`window-all-closed` does nothing on darwin). With no
     Dock icon and no menu bar item, the app keeps running unseen with no window. It quits only on ⌘Q
     (with a Paramount AI window in front), at logout or shutdown, or from Activity Monitor. A downloaded
     update can wait indefinitely.
2. **Opening the app again does not restart it.** The single-instance lock brings the running copy
   forward, so a downloaded update is still not installed.
3. **Nothing in the app shows an update.**
   - The only controls are in the tray (Windows) and the menu bar item, which Mac 1.8.21 removed.
   - The running version shows nowhere a desktop user looks. The sidebar label showed only "v1.7", and it
     is on pages that open in the browser.
   - Apps before Windows 1.7.24 / Mac 1.8.20 have no "Restart to update" at all.
4. **The old logo can outlive the update.**
   - The web logo changes with the web deploy.
   - The app, tray, Start menu and shortcut icons change only with a desktop release that has actually
     installed.
   - Explorer and Finder/Launchpad cache icons. Windows 1.7.23+ refreshes the cache at install (ADR-0183).

## Decision

1. **Updater state on the bridge (new apps).**
   - `updater.ts` keeps one state (`nextUpdateStatus()`): `idle`, `checking`, `up-to-date`,
     `downloading` (percent), `ready` (version), `error` (short code), `unavailable`. A ready update is
     never hidden by a later check.
   - `main.ts` adds `running` and `busy`: `call`, or `upload` (Drive uploads or the run-on after exit).
   - The state is pushed to the pages on every change (deduplicated). The bridge gains four optional,
     feature-detected methods: `getUpdateState`, `onUpdateState`, `checkForUpdates` (no message box) and
     `restartToUpdate` (the existing guard: never during a call or uploads).
   - New `shell.log` lines: `update-staged` (Mac), `update-decision` with `via: page` or
     `install-on-close`, and `update-manual-check` with `via: page`.
2. **The notice (web).**
   - The desktop home panel shows a small notice above "Your sessions":
     - "Downloading update X · N %";
     - "Update ready (version X)" with **Restart to update**, disabled with "Finish your call first" (or
       "Finish the Drive upload first");
     - the result of **Check for updates**: "You're up to date (version X)", an error, or "doesn't update
       itself".
   - The ⋮ menu shows the full version ("Paramount AI 1.7.25") and Check for updates.
   - The sidebar label shows the full version.
   - The tray and menu items are unchanged.
3. **Apply on close (Mac only).** Closing the home panel quits so the update installs, without reopening
   the app. This happens only when all of these hold:
   - nothing else is shown;
   - no call or upload is live;
   - Squirrel.Mac has staged the update;
   - the app is not already quitting.

   Windows needs no new rule: closing its last window already quits and installs, and its tray Quit does
   too.

   **No idle install.** A restart while the user is away could reopen a window during a shared screen or
   just before a call. On Windows the notice is in front of the user whenever they open the panel to start
   a call.
4. **Older apps.**
   - `GET /api/desktop/latest` (signed in) reads `version:` from `latest.yml` (newest release, Windows)
     and `latest-mac.yml` (`mac-latest`).
   - Each answer is cached 5 min (a failure 1 min), with a 5 s timeout; an unreadable feed answers null.
   - An app with no update methods compares `kiteDesktop.version` with that answer. When it is behind, the
     notice shows the system's steps and a download link (Windows `/download/windows`, Mac the
     `mac-latest` page):
     - Windows: right-click the tray icon, then Quit (or Restart to update on 1.7.24), and open again.
     - Mac: ⌘Q or Activity Monitor → Quit (or the menu bar item on 1.8.20), and open again from
       Applications.
   - "Later" hides the notice for that window. Never in the browser, never blocking, and not the old
     661 MB card.

## Consequences

- Users see a pending update and can install it outside a call, on both systems.
- A Mac whose panel is closed with an update staged quits and updates; the next open takes a few seconds
  longer.
- Older apps learn they are behind from the web alone; they still need one manual quit.
- No new system notification or unrequested dialog (ADR-0131). Taskbar/Dock presence, Private, hotkeys,
  overlay and icons are unchanged.

## Alternatives considered

- **Install when idle (no input for N minutes).** Rejected: a relaunch can show a window during a shared
  screen, and idle input is common while listening in a meeting.
- **Install at the next launch.** Rejected: it delays the call the user opened the app for.
- **Bringing back the Dock icon or menu bar item.** Out of scope: the developer's choice (5 and 10 Dec).
- **Using `relaunchApp` on older apps.** Rejected: an Electron relaunch racing the installer or ShipIt
  can start the old copy.

## Validation

Unit tests:

- desktop `updater.test.ts`: state machine, page check, close rule, Mac staging, refusal during a call;
- desktop `preload.test.ts`: bridge list and state validation;
- `smoke.spec.ts`: bridge list (CI);
- web `core/updates/notice.test.ts`: version compare, disabled-during-call, old-app steps;
- web `latest.test.ts` and `server/desktopLatest.test.ts`: feeds, cache, timeouts;
- web `features/updates/UpdateNotice.test.tsx` (happy-dom);
- web `platform/desktop.test.ts` and `ui/Sidebar.test.ts`.

Release checks: install-check workflow, Mac dry run, live feeds and hashes, and the packaged apps contain
the new code.
