# ADR-0197: A dropped overlay goes to the position under the pointer, and stays there

- **Status:** Accepted (16 Dec 2026). The owner reported that dragging the overlay onto one of its six positions did
  not work: it moved back to where it was picked up.
- **Date:** 2026-12-16
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5, §7.3 (version 4.110.0)
- **Supersedes / superseded by:** refines ADR-0056 decision 3 (which position a drop goes to) and how a Mac knows that
  a drag has ended (ADR-0111). The six positions, the shortcuts, the ⋮ grid, what is remembered per display, Private
  and the taskbar and Dock behaviour are unchanged.

## Context

"The six" are the overlay's six positions (ADR-0056): top or bottom; left, centre or right. During a drag they are drawn
as six zones, and a drop puts the overlay at one of them. Four faults made a drop go back or go elsewhere:

1. **Both systems: the drop was judged by the overlay's centre, not by the pointer.** The overlay (696 to 960 wide) is
   much wider than a zone (a third of the screen). Held near its left end and dropped on the left zone, its centre is
   still nearest to the middle, so it went back to the middle. It has been so since desktop 1.3.0.
2. **Mac: a pause counted as the drop.** macOS does not say when a drag ends, so 250 ms without a move was taken as the
   end. Holding still to line the overlay up snapped it back while the button was still down.
3. **Windows: a drag begun near a bar's edge could be cancelled.** Before Windows started moving the window, the
   pointer could reach the see-through gap beside the bar; the page then let clicks through in the middle of the press.
4. **The overlay grew by about a pixel per drag** at 150 % display scaling, because each drop read the size back.

## Decision

1. **The zone under the pointer wins.** `droppedOn()` (`apps/desktop/src/snapZones.ts`) decides both the highlighted
   zone and the drop, so they always agree. Between zones, or off them, the position nearest to the overlay's centre is
   taken, as before.
2. **The zone a drag starts on counts only once the overlay has been pulled at least 48 DIPs towards it.** The overlay
   covers neighbouring zones, so the pointer often starts on one; a small move must not send the overlay there.
3. **On a Mac the button itself is watched.** `src/mouseRelease.ts` starts macOS's own `osascript` for the length of one
   drag and reads whether a mouse button is down (`NSEvent.pressedMouseButtons`; no permission is needed). The drop is
   when it comes up. If that cannot run, the 250 ms rule applies as before.
4. **The page never switches click-through while a button is held** (`useClickThrough.ts`).
5. **A drop keeps the size the drag started with.** A press that moves nothing is no drop.

## Consequences

- Dropping on a highlighted zone puts the overlay there, wherever it is held.
- A small drag that stays on the zone it started on puts the overlay back, on purpose. The highlight shows which
  position a drop would give.
- Dragging the window's own edge still resizes it, as before.
- A drag on a Mac runs one small helper process, ended at the drop or after two minutes.

## Alternatives considered

- **A longer pause on a Mac:** a person lining the overlay up can always rest longer.
- **A native module for mouse events:** a new dependency to build and sign for one event.
- **The nearest zone to the pointer everywhere:** a small nudge would jump the overlay to the zone under the pointer.

## Validation

- Unit: `snapZones.test.ts`, `mouseRelease.test.ts` (with macOS's real helper on a Mac), `windows.test.ts`,
  `useClickThroughDrag.test.tsx`.
- Real mouse, real shell (`apps/desktop/tests/visual/overlay-drag.ts`): from the top centre, bar 1 is held at its left
  end, middle and right end, rested, and dropped on each other position. On GitHub's
  runners (16 Dec 2026, 1024 × 768): Windows 15 of 15 drops stayed where they were dropped, at the same size (the
  released code: 10 of 15); macOS 15 13 of 15 (the released code: 2 of 15). The other two Mac drags began on their
  target's zone and moved less than 48 DIPs; the check now pulls further there.
