# ADR-0203: the overlay no longer blinks when resized (the layout refit waits for the resize to end)

- **Status:** Accepted (22 Dec 2026), on the owner's report that the Compass and transcript windows blink and behave
  abnormally when made bigger or smaller by dragging an edge or corner.
- **Date:** 2026-12-22
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.3 (desktop shell; version 4.118.0)
- **Supersedes / superseded by:** amends ADR-0035 (the overlay resizable from its edges) and the page-reported layout
  refit (`applyLayout()` in `apps/desktop/src/windows.ts`). Content protection (Private), the taskbar and Dock, the
  hotkeys, the six snap positions, the remembered position and the move behaviour of ADR-0202 are unchanged.

## Context

The overlay can be resized two ways:

1. **The page's grips** (`PanelResizeGrips`): each pointer move sets the panel's size in the page and sends a resize
   step to the shell (`resizeOverlay`), which calls `setBounds` on the window.
2. **The window's own border** (ADR-0035, `resizable: true`): Electron's frameless window keeps a thin resize border
   (about 5 px). The bottom grip strip of the transcript or answer panel sits inside it, so a press on the panel's
   bottom edge is a system resize ('will-resize' and 'resize' events), not a page grip.

Independently, the page reports its layout (which panels are open, their content height) whenever it changes, and
the shell's `applyLayout()` refits the window to it: `setMinimumSize`, then `setBounds` to the stored height for
that layout (`overlayHeights`). During a resize the panel's content height changes with every step, so the page
reported a new layout on every step, and the shell refit the window back to the height it had stored before the
resize started. The resize and the refit fought on every frame.

Real-mouse traces on Windows (desktop shell from `main`, the overlay rig, 150 % display scaling, window bounds and
page frames sampled during each drag):

| Drag | Before | After |
|---|---|---|
| Transcript, bottom edge (system border) | 53 `will-resize`, 48 refits to 360 px; window and panel height changed direction 91 times each | 0 refits, 0 direction changes; panel 210 → 360 px, window 360 → 510 px, no `setBounds` |
| Transcript, bottom-right corner (page grip) | 207 `setBounds` alternating between the mouse height and 360 px; 192 direction changes | 62 `setBounds`, each larger than the last; 0 direction changes |
| Transcript, top edge (overlay in the bottom row, system border) | (as the bottom edge) | 0 direction changes, the panel follows |
| Transcript, shrink by the bottom edge | (as above) | 360 → 260 px, 0 direction changes |
| Answer, bottom and top edges (page grips) | (same refit fight) | 0 direction changes during the drag; one small settle at release where the window had grown past the panel's largest size (638 → 632 px) |
| Right edge (width, page only) | no shell calls; smooth | unchanged |

Content protection: `protection.ts` sets `setContentProtection(true)` again on every `resize` event while Private is
on (about 100 times in the bottom-edge drag). It only ever sets it on, it was not part of the back-and-forth, and it
is not changed by this decision.

## Decision

1. **No refit during a resize.** `applyLayout()` returns at once while a resize is in progress: a page-grip resize
   (between its `start` and `end` steps) or a system-border resize (from the first `will-resize` until `resized`, or
   `NATIVE_RESIZE_QUIET_MS` = 1.5 s without a `will-resize`, a safety net for a release the system does not report).
2. **At the end of a resize** the shell remembers the window's height for the current layout (`rememberHeight()`, as
   the page-grip end already did), saves, and runs `applyLayout()` once, which now refits to that height.
3. **The page follows a system-border resize.** The shell turns each `will-resize` that changes the height into a
   resize step (`start`, `move`, `end`; edge `n` for the top border, `s` for the bottom; `dy` from the start) and
   sends it to the overlay page on the new channel `kite:overlay-edge-drag`. The preload exposes it as
   `window.kiteDesktop.onOverlayEdgeDrag(handler)` (checked: phase, edge `n`/`s`, finite numbers only). The page
   (`CompactView`) resizes the open panel (the answer if open, otherwise the transcript or the Compass chat in its
   place) with the same code as its grips, but sends nothing back to the shell, because the system is already
   resizing the window. The panel's size is saved as before (`kite.overlayTranscriptWindowSizeV3`,
   `kite.overlayAnswerWindowSizeV3`).
4. Older shells (before Windows 1.7.28 and Mac 1.8.25) have no `onOverlayEdgeDrag`; the page feature-detects it
   (`platform/desktop.ts`) and the browser has none.

## Consequences

- Resizing the transcript, the Compass chat and the answer follows the mouse with no back-and-forth, from the page's
  grips and from the window's border; the smallest and largest panel sizes still apply; the size is remembered.
- The window is refit once when a resize ends, never during it.
- Nothing changes for moving the overlay (ADR-0202), the snap positions, content protection, the taskbar or Dock, or
  any hotkey.
- Tests: `apps/desktop/tests/unit/windows.test.ts` ("ADR-0203", 5 tests; 3 fail without the guard in step 1),
  `apps/desktop/tests/unit/preload.test.ts` (the step check), and
  `apps/web/tests/unit/features/live/CompactView.edgeDrag.test.tsx` (the page follows, saves, sends nothing back).

## Open

- Verified on Windows at 150 % display scaling only; 100 % was not tried on this PC.
- Not run on a Mac here (no Mac): the system-border events are the same in Electron, but the owner checks the
  resize on the Mac build.
- The Compass chat was not traced in the rig; it uses the transcript panel's code path (same slot, same resize
  function), which was traced.
