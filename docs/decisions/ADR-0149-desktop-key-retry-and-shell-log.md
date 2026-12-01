# ADR-0149: Taken keys tried again during a call, Mac key apps named, and a log file for the desktop app

- **Status:** Accepted (1 Dec 2026, the developer's brief: "Desktop: F5 (retry taken keys; warn about apps holding ⌘↵ on Mac) and F7 (a log file for the desktop app). Build Windows 1.7.7 and Mac 1.8.4")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.3 (hotkeys.ts, main.ts), §11 (version 4.80.0)
- **Supersedes / superseded by:** extends ADR-0029 / ADR-0082 (the call's global keys) and ADR-0145 (call diagnostics)

## Context

Measured on the real Windows 1.7.6 app, 1 Dec 2026 (`docs/investigations/2026-11-30-live-call-reliability.md` §1):
- **A key another app held when a call started stayed lost for the whole call.** After the other app let go, the press still went nowhere: the shell never tried again. The overlay's "in use by another app" warning also stayed.
- **On a Mac, two apps can hold the same global key** (Carbon hot keys are not exclusive). `register()` succeeds, and the press may go to the other app, with no warning. Teams use other assistants, such as ParakeetAI, whose keys match ours (ADR-0139).
- **The shell writes no log file.** Its `console.info` lines are lost in an installed app. Sleep, wake, a crashed or hung page and a reloaded call window leave no trace. The call log (ADR-0145) is the page's view only.

## Decision

1. **F5: taken keys tried again (shell).**
   - `HotkeyController.retryTaken()` registers again any of the call's keys another app held.
   - `installHotkeys()` runs it every `RETRY_TAKEN_MS` (10 s) during a call; the timer never keeps the app running.
   - **On the page** (`platform/desktop.ts`), while any call key is taken, `checkHotkeys()` is asked every `TAKEN_RECHECK_MS` (15 s). The page reports the new state to the call, so the warning goes once the key is held, and the re-check stops.
   - This works with older shells too (their state just never changes).
2. **F5: Mac key apps (shell and page).**
   - At call start a Mac shell lists running processes (`ps -A -o comm=`, names only) and names those in `MAC_KEY_APPS` (`@kite/shared` `keyAppsAmong()`: ParakeetAI, Cluely, Raycast, Alfred, BetterTouchTool, Karabiner, Final Round AI, Interview Coder, LockedIn AI) on the Answer key's status (`HotkeyStatus.sharedWith`).
   - The overlay's warning line says "ParakeetAI is open and may take ⌘ ↵", with the reason in its detail and a Hotkeys button. It ranks after "<key> is used by another app".
   - Windows reports nothing: registering there fails instead, and the warning above covers it.
3. **F7: a log file for the shell** (`apps/desktop/src/shellLog.ts`).
   - One line per event in `<logs>/shell.log` (Windows `%APPDATA%\Paramount AI\logs`, Mac `~/Library/Logs/Paramount AI`): the time, the event and JSON fields. It is turned over to `shell.1.log` at 1 MB.
   - Events:
     - `start` (version, system);
     - `hotkeys-on` (held count, taken actions), `hotkeys-regained`, `hotkeys-off`, `key-apps`;
     - `call-window-navigated`;
     - `page-gone` (page kind, reason, exit code), `page-unresponsive` / `page-responsive`;
     - `suspend` / `resume` / `lock-screen` / `unlock-screen`;
     - `quit`.
   - Codes, counts, accelerators and page kinds (the path's first part) only: never words, addresses, names or ids.
   - The tray's **Show log file** opens its folder with the file selected.
4. **Versions:** Mac 1.8.4 (`version`), Windows 1.7.7 (`windowsVersion`, ADR-0127). The web part (the re-check and the key-app line) is released first and works with every shell.

## Consequences

- On Windows, a key another app gave up during a call works within about 10 s, and its warning goes within about 15 s.
- A Mac user learns why ⌘↵ may not reach Paramount AI when another assistant runs.
- After a bad call the user can send two files: the call log (ADR-0145) and the shell log.
- One `ps` call per call start on a Mac (about 20 ms); one key retry every 10 s during a call, only while a key is taken (cheap: no system call otherwise).

## Alternatives considered

- **Re-register every key every few seconds.** Rejected: it would release and take keys during a press, and the retry of failed keys alone is enough.
- **Detect which app holds a key on a Mac.** Not possible: macOS does not say who registered a hot key, so the list names known apps that are running instead.
- **Send the shell's log through the page into the call log download.** Rejected for now: it needs a new bridge method, which means a release on both systems at once. A later step can add it.

## Validation

- **Unit:**
  - `shellLog.test.ts`: lines, folder, turn-over, never throws;
  - `hotkeys.test.ts`: a taken key taken back only during a call; the timer and the log; the Mac key apps on the Answer key;
  - `tray.test.ts`: Show log file;
  - web `platform/desktop.test.ts`: the re-check clears the warning; key apps passed on;
  - `shared/hotkeys.test.ts`: `keyAppsAmong()`;
  - `statusLine.test.ts`: the key-app line.
- **Windows 1.7.7:**
  - the real-key test (`desktop-hotkeys.spec.ts`) on the built program;
  - the local install check from the published 1.7.6 (`apps/desktop/tests/update-check.ts`);
  - the log file written.
- **Mac 1.8.4:** the cloud build's checks (`mac-build.yml`), a dry run, then publish.
