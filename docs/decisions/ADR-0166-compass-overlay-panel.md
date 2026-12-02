# ADR-0166: The Compass panel in the overlay, and what the assistant knows of it

- **Status:** Accepted (2 Dec 2026, the developer's brief "Build and release Compass", Parts 4.1, 4.2 and 5)
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5 (compact view), §6.4 (Compass), §7.3 (hotkeys)
- **Supersedes / superseded by:** none. Extends ADR-0119 (side by side), ADR-0124 (one height), ADR-0056 (Ctrl+Alt+T).

## Context

Compass has to be where the user looks, covered by the same screen-share protection, and must not slow or move the answers.

## Decision

1. **The left side of the same overlay window**, with the tabs "Compass | Transcript". No new window, menu, notification, tooltip or box to type in. Under 1,500 CSS px of screen one tab at a time sits beside the answer; from there Compass, the transcript and the answer sit side by side. Compass is 300 px (260–380, a divider), the answer at least 420 px, the transcript at least 240 px, all as tall as the answer, scrolling inside. The row grows the window with `usePairWindow` and the shell is told the left side is its transcript panel, so every current shell sizes it.
2. **Collapsed** it is a 44 px strip ("3/6"); collapsed at first on a Mac, with the line "Share a window, not your whole screen". Width and collapse are remembered per device.
3. **Contents:** meeting goal and progress; "Ask next" on top (18 px; Used, Skip, More); goals (✓ ◐ ○; a tap shows the quote, Undo); "Info we have"; one warning line. Calm mode shows "Points not mentioned yet" instead while the user answers. With the Transcript tab open, a thin "Ask next" strip sits over the answers.
4. **Own message, own store:** the live page publishes the card as its own BroadcastChannel message at most every 200 ms; only the Compass pieces read it, so an update never re-renders the answer panel.
5. **⋮ → Compass** turns it on or off for the call; off, the overlay is as without it.
6. **Ctrl+Alt+T / ⌘⌥T** (no new hotkey) switches the tab. While Compass is on in a call the shell holds it (Windows 1.7.11, Mac 1.8.7: `setTranscriptHotkey`), so it works with click-through on and from any app; nothing is held in other calls, and older apps keep the key to the focused bars.
7. **The call window** shows the same card, larger, beside the transcript. A browser call says "Compass is available in the desktop app."
8. **The assistant knows:** a typed or spoken question to the assistant carries a plain-text snapshot (goals, facts, what is missing, time left; at most about 600 tokens) as `AnswerRequest.extraContext`, so "What haven't I asked yet?" works. The answer code knows nothing of Compass; without the field every prompt keeps its bytes. Answers to the other person never carry it.

## Consequences

- The overlay is wider while Compass and the answer are open; on a narrow screen it uses the whole work area.
- With the Transcript key held, Ctrl+Alt+T goes to Paramount AI in calls with Compass.

## Alternatives considered

- **A second window.** Another protected surface to keep in step; rejected.
- **A new hotkey for Compass.** The brief asks for none.

## Validation

Unit tests: `features/compass/CompassCard`, `features/live/overlay/CompassSide`, `features/live/CompactView.compass`, `core/live/liveChannel` (the Compass message and commands), `server/prompt` (extra context), desktop `hotkeys` and `preload`. Not checked by machine: the look on a real screen (the developer's live test).
