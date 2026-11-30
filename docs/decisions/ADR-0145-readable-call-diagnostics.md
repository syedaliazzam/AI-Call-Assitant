# ADR-0145: Readable call diagnostics (the light trace on every call, saved every 30 s, downloaded from the call)

- **Status:** Accepted (1 Dec 2026, the developer's brief: "F1 – readable diagnostics (always-on events, codes and times only; saved every 30 s; 'Download call log' in the overlay's ⋮ menu)")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §11 (version 4.76.0)
- **Supersedes / superseded by:** extends ADR-0069 (the call timing log) and ADR-0076 (the timing trace)

## Context

The live-reliability investigation (`docs/investigations/2026-11-30-live-call-reliability.md` §4) found that a bad desktop call could not be read afterwards:

- The "Timing trace" switch and the "Call timing log" download are in Settings. In the desktop app, Settings opens in the system browser (`desktopKeepsPage()`), which has its own storage. So a desktop user could neither turn the trace on nor download the log.
- The log was written only at End. A crash, a reload or a force-quit lost the whole call.
- Without the switch (the default), no press, press decision, socket close, failover or gap was recorded.
- Nothing recorded that a hotkey reached the call, which keys another app held, device changes, or the page being hidden.
- The backlog's once-a-second entries filled their 2,000-entry cap after 33 minutes.

## Decision

1. **The light trace on every call** (`core/live/callTimings.ts`). Every trace event is recorded, except the heavy kinds that come every second or every few words (`HEAVY_TRACE_KINDS`):
   - kept only with "Timing trace" on: `buffered`, `clock`, `speech-started`, `onset`, `turn`, `flux-start`, `rec-frames`;
   - everything else is recorded on every call: presses and their decisions, press updates, empty answers, sockets and failovers, gaps, notices, memory, screenshots…

   `traceLevel` says which ('light' or 'full'); `tracing()` is true only for 'full'.
2. **New events**, ids, codes, counts and times only:
   - `hotkey` (action; `via` `global` or `page`), from `LiveAnswers.tsx`. The platform's `onHotkey` handler gets where a press came from (desktop: the shell's shortcut or the page's listener; browser: the page).
   - `hotkeys-taken` (count, action codes), when the desktop app reports keys another app holds.
   - `minute`: each channel's seconds with sound (meter above the silent level) and final lines, once per minute. A minute with sound and no lines is a transcript gap.
   - `device-change` (`micReopened`, `outputChanged`), after each settled device change.
   - `page` (`visible` / `hidden`).
3. **Saved while the call runs.** `callTimings.checkpoint()` writes the running call (`endedAt` null) every 30 s (`CHECKPOINT_MS`), when the page is hidden, and at `pagehide`. End replaces it with the ended call. The backlog keeps the worst wait per 5 s (`BACKLOG_EVERY_S`), so a three-hour call fits the cap.
4. **Download from the call.** The overlay's ⋮ menu has **Download call log** (after Open call window), with an info line saying what is in it. It and Settings use one builder (`core/live/callLogDownload.ts`, file version 3): this device's last five calls, newest first, the running one included. Its newest copy comes from the page itself where it can (the browser overlay), else its last 30-second save (the desktop overlay window shares the call window's storage).

## Consequences

- A user can send us one file right after a bad call, on desktop or in a browser, with no setting to turn on first.
- Measured size: run 2 of the investigation (33 minutes, 77 presses) had 5,137 full-trace events. Without the heavy kinds it would have had 433, plus 33 `minute` and a few hundred `hotkey` events. The stored log stays well under 200 KB per call (five calls kept).
- Still no words, questions, answers, audio, device names or ids beyond the app's own (answer and line ids).
- The full trace stays in Settings (browser) for deep latency work; desktop users don't need it.
- Desktop-shell events (sleep, lock, window crashes) need the shell; they come with F7 (a desktop release).

## Alternatives considered

- **Move the "Timing trace" switch into the overlay.** Rejected: the full trace is for latency work, and one more switch is one more thing to ask a user to turn on before a call that might go wrong.
- **Upload the log to the server automatically.** Rejected: the accounts database holds accounts and counts only (CLAUDE.md); a user-sent file keeps it that way.

## Validation

- **Unit:**
  - `callDiagnostics.test.ts`: heavy kinds only with the switch; backlog per 5 s with the worst value; the per-minute summary; checkpoint then End; the running call in the file;
  - `callTrace.test.ts`: the light trace with the switch off;
  - `callTimings.test.ts`: backlog;
  - `platform/desktop.test.ts`, `platform/browser.test.ts`: the `via` argument;
  - `LiveMenuCallLog.test.tsx`: the menu row.
- **Production end-to-end** (`tests/e2e-prod/call-log.spec.ts`, disposable account):
  - a browser call with a press, a device-free 2-minute run, then Download call log from the overlay's menu: the file has the `hotkey`, `press`, `press-decision`, `socket-open` and `minute` events, and the running call (before End);
  - a reload mid-call keeps the events saved before it.
