# ADR-0185: Desktop crash recovery, logged updates, tray update controls, safer Mac publish

- **Status:** Accepted
- **Date:** 2026-12-08
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` (version 4.97.0)
- **Supersedes / superseded by:** none (amends ADR-0028, ADR-0109 §3, ADR-0131, ADR-0149)
- **Releases:** Mac 1.8.20, Windows 1.7.24

## Context

The production-readiness audit of `main` at 76bf5ae found four desktop problems.

- **P-05.** An uncaught main-process exception showed Electron's error dialog, which anyone watching a
  shared screen sees. A crashed or failed page stayed blank until the app was restarted.
- **P-06.** The updater wrote almost nothing to `shell.log`, so a Mac or PC that did not update could not
  be diagnosed afterwards.
- **P-02.** The app has no taskbar button or Dock icon. A downloaded update was installed only at quit,
  and on a Mac "Check for Updates…" sat in an app menu that is rarely on screen.
- **P-14.** `publish-mac.mjs` deleted the previous version's files right after uploading the new feed.
  A Mac part-way through a download lost its file, and without the previous blockmap there could be no
  differential update or rollback.

## Decision

1. **`src/crashGuard.ts`** (P-05):
   - Main-process `uncaughtException` and `unhandledRejection` are written to `shell.log` (error name and
     code only), with no dialog.
   - When a page's renderer process is gone (except `clean-exit`), or a Kite page fails to load (except
     frames and `ERR_ABORTED`), the page is loaded again after 1 s, 5 s, then 15 s. That is at most 3
     times in 10 minutes per window. Each step is a log line: `page-gone`, `page-load-failed`,
     `page-reload-scheduled`, `page-reload`, `page-reload-gave-up`.
   - If the crashed page was running a live call, the call has already dropped. The page is not reloaded
     behind the user's back. A `call-dropped` line is written, and the window is closed through the
     existing close path: Drive resumes, the keys are released, the overlay closes, and the panel comes
     back to reconnect.
2. **Updater** (P-06):
   - Every event is a log line:
     - `update-checking` with its trigger (`start`, `interval`, `resume`, `focus` or `manual`);
     - `update-available` and `update-not-available`, with versions;
     - `update-download-progress` at 25, 50, 75 and 100 %;
     - `update-downloaded`;
     - `update-error`, with name and code only;
     - `update-decision`: `install`, `wait` or `install-on-quit`, with what held it back;
     - `update-manual-check`, with the outcome.
   - The updater checks again when the computer wakes and when a window gets focus, at most once every
     30 minutes.
3. **Tray and menu bar item** (P-02), on both systems:
   - "Check for Updates…" (newly added on the Mac).
   - Once an update is downloaded, "Restart to update". While a call or a Drive upload is on, it shows
     disabled as "Update ready, finish your call first".
   - Quit is always there. The restart guard is unchanged: never during a call or uploads. Main's call
     state now feeds the guard, because a crashed call page never reports that its call ended.
   - Taskbar and Dock presence, hotkeys, overlay and content protection are unchanged.
4. **`publish-mac.mjs`** (P-14) publishes in this order:
   1. Upload the zip, blockmap and dmg.
   2. Upload `latest-mac.yml`.
   3. Safety check: the feed names the new zip; the zip is in the release, fully uploaded, and matches
      both the feed's size and the local size; its blockmap is there.
   4. Wait 10 minutes (`--grace-minutes`).
   5. Run the safety check again.
   6. Delete older files, keeping the previous version's zip and blockmap.

   If either check fails, nothing is deleted and the run fails. `--dry-run` prints these steps with the
   files it would keep and delete.

## Consequences

- The Mac publish run takes about 10 minutes longer.
- The `mac-latest` release keeps two zips: about 420 MB more storage.
- A page that keeps crashing stops being reloaded after 3 attempts. The log says so.

## Alternatives considered

- **Reloading the crashed call page.** Rejected: it would look like a call that is still running. Closing
  it brings the user back to Connect.
- **Showing a dialog when an update is ready.** Rejected by ADR-0131: shared screens.

## Validation

Unit tests: `tests/unit/crashGuard.test.ts`, `tray.test.ts` (menu states), `updater.test.ts` (log events,
Restart to update, rate limit) and `macScripts.test.ts` (`feedCheck`, `planCleanup`).

Release checks:

- `publish-mac.mjs --dry-run`;
- the install-check workflow;
- the Mac dry-run build;
- the live feeds and hashes;
- the packaged apps contain the new code.

Manual checks are in the release report.
