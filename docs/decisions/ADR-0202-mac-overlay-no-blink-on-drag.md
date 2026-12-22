# ADR-0202: the Mac overlay no longer blinks when dragged (the full-screen float runs once)

- **Status:** Accepted (22 Dec 2026), on the owner's report that the Compass and transcript windows blink when dragged.
- **Date:** 2026-12-22
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.3 (desktop shell; version 4.117.0)
- **Supersedes / superseded by:** amends ADR-0111 §3 (the overlay over full-screen meetings) and the topmost reassert
  added on 4 Dec 2026 (commit 315b639). Content protection (Private), the taskbar and Dock, the six snap positions,
  the remembered position and the overlay's fixed size are unchanged.

## Context

On a Mac, `floatOverFullScreen()` calls `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` so the
overlay floats over a meeting in full screen (ADR-0111). Electron's documentation for this call (Electron 44.9.3,
`VisibleOnAllWorkspacesOptions.skipTransformProcessType`): it switches the app's process type, and "this will hide the
window and dock for a short time every time it is called". ADR-0111 saw the Dock icon blink once as the bars opened,
and ADR-0120 made the snap zones window call it once per run for the same reason.

From 1.8.0 to 1.8.15 the overlay made this call once, when its window was made. Commit 315b639 (4 Dec 2026, desktop
1.8.16) replaced that with `assertOverlayTopmost()`, which makes the call each time it runs: on every `focus`, `blur`,
`show`, `hide` and `restore` of the overlay, on mode changes, and every 2 s while the overlay is open. A drag starts
with a click on a bar, which focuses the overlay (a real-mouse trace on Windows shows `focus` at the start of each
drag; a Mac sends the same event). So each drag hid the window for a moment at its start, and again every 2 s while
it went on: the blink. The Mac's Dock icon blinked with it.

On Windows the same trace (desktop shell from `main`, the overlay rig, 150 % display scaling, one real-mouse drag
from bottom centre to top left) found no work in Kite's main process during the drag: no `setBounds`, `setPosition`,
`setSize`, `setOpacity`, `hide`/`show` or content protection call, no `resize` event and no page `resize`. Only the
snap zones window appearing once at the start (shown, then the overlay moved back on top) and the 2 s
`setAlwaysOnTop` reassert. The blink reported on Windows is therefore not explained by this decision; see "Open".

## Decision

1. The process-type switch runs once per overlay window: `floatOverFullScreen()` is called when the window is made,
   as in 1.8.0 to 1.8.15.
2. `assertOverlayTopmost()` still reasserts the level (`floating` on a Mac, `screen-saver` on Windows) and, on a Mac,
   the Spaces flags (`visibleOnFullScreen`), but with `skipTransformProcessType: true`, which sets the window's flags
   without hiding it. It still runs on the same events and every 2 s.
3. Windows behaviour is unchanged (the call does nothing there, and `assertOverlayTopmost()` never makes it).

## Consequences

- On a Mac the overlay no longer disappears for a moment when it is clicked, dragged or every 2 s. The Dock icon
  blinks once when the bars open (ADR-0111), no longer on every reassert. The Dock icon and the windows are never
  hidden from the Dock, taskbar or window lists (CLAUDE.md).
- The overlay still floats over full-screen meetings: the switch that allows it runs once per window, as it did in
  the releases that first shipped it; the flags are reasserted as before.
- Tests: `apps/desktop/tests/unit/windows.test.ts` ("ADR-0202"): on a Mac the switch runs once per overlay and every
  reassert (focus, blur, show, the 2 s timer) skips it; on Windows the Mac-only call is never made.

## Open

- **Windows blink: not found with confidence.** No per-move work in Kite during a Windows drag (trace above). Two
  things happen around a drag that could show as a flash, neither proven: (a) at the start the snap zones window
  (the whole work area, transparent) is shown above the overlay, its page reloaded, and the overlay is then put back
  on top; (b) after the drop the 150 ms slide moves the window in steps, and at fractional scaling (150 %) each step
  changes its size by one pixel, which fires `resize`, re-applies content protection and re-lays out the page.
  (b) involves content protection, which this change must not touch. Needs a check on the owner's Windows PC (the
  display scaling there, and whether the blink is at the start, during, or at the drop).
- Not run on a Mac here (no Mac): the owner checks the drag on the Mac build.
