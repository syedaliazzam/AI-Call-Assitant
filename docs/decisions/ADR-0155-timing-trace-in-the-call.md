# ADR-0155: Timing trace from the call's ⋮ menu, and Settings says which calls its log covers

- **Status:** Accepted (1 Dec 2026, the developer's brief: "Fix 6: Settings timing log for desktop calls")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §11 (testing, diagnostics) (version 4.82.0)
- **Supersedes / superseded by:** extends ADR-0145 (Download call log in the overlay) and ADR-0076 (the Timing trace switch)

## Context

In the desktop apps, Settings opens in the system browser (`desktopKeepsPage()`), which keeps its own storage. So for calls made in the desktop app:

- Settings' **Download call timing log** button was always disabled (no calls in the browser's storage), with no explanation;
- the **Timing trace** switch had no effect (it set the browser's storage, not the desktop app's).

A teammate hit both on the affected call (start-of-session investigation, 1 Dec 2026). ADR-0145 already put Download call log in the overlay's ⋮ menu, which runs in the desktop app; the switch had no such place.

## Decision

Web only.

1. **Timing trace in the overlay's ⋮ menu** (`features/live/overlay/LiveMenu.tsx`), after Download call log, wherever that row shows. The desktop app's overlay window shares the call window's storage, so it is the switch the desktop app's calls read.
2. **It also applies to the call running now.** `setTraceEnabled()` moves this page's running call between the light and the full trace (`callTimings.setTraceLevel()`), and the call page follows a change made in another window (the overlay) through the browser's `storage` event (`followTraceSwitch()`, from `LivePage`). The change is in the trace (`trace-level`).
3. **Settings says what it covers** (`features/settings/CallTimingLog.tsx`): the log and the switch there are for calls in this browser; for calls in the desktop app, the overlay's ⋮ menu has Download call log and Timing trace. With no call in this browser it says "No calls in this browser yet." instead of showing a disabled button with no reason.

## Consequences

- A desktop user can turn on the detailed trace for the call that is going wrong, and download the log from the same menu.
- Settings no longer suggests the log is broken when it simply belongs to the other app.

## Alternatives considered

- **Only a note in Settings.** The brief prefers a switch inside the desktop app; the overlay menu already holds the log's download.
- **Keep the desktop app's Settings page in the desktop window.** A larger change against ADR-0055 (one dashboard, in the browser).

## Validation

- Unit: `LiveMenuCallLog.test.tsx` (the switch shows after Download call log, and only where the log can be downloaded); `traceSwitch.test.ts` (the running call moves to the full trace and back; another window's change reaches it; other keys change nothing); `CallTimingLog.test.tsx` (no calls: "No calls in this browser yet.", the desktop note, no disabled button).
