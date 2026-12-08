# ADR-0180: Manual Compass side chat

- **Status:** Proposed (7 Dec 2026, Phase 1)
- **Date:** 2026-12-07
- **Architecture reference:** ADR-0174 and ADR-0179

## Context

The current Compass loop is an automatic planner and question-card system. The new Compass is a private, manual coach: it answers the user's questions about the live call and what to ask next, while the existing Answer assistant remains the voice for the other side.

## Decision

Compass is available only when the existing `KITE_COMPASS_ENABLED` / `KITE_COMPASS_USERS` access rule and the session's Compass toggle both allow it. The server rejects disabled requests before a provider call. The first phase adds a streamed chat endpoint and an admin-editable instruction (with the exact built-in default and reset support), plus the overlay slot plumbing for Transcript/Compass mode selection. No goal model, goal storage, extraction pipeline, setup form or new session field is introduced.

Each chat request carries the instruction, existing session call details, the live transcript and prior Compass chat messages. Older transcript compaction is deferred until the panel is open; the stable instruction and call details are placed before changing transcript/chat context for provider prompt caching. Replies are short, streamed, and private to the protected overlay. Compass never writes into the Answer panel.

The Compass hotkey is held only while the enabled live overlay is active. Windows uses Ctrl+Alt+C and macOS uses Cmd+Opt+C. When disabled, no toggle or hotkey is exposed or registered. The side slot is shared with Transcript; swapping does not change its remembered size or position. Click-through remains unchanged; typing requires turning click-through off through the existing control before focus can enter the Compass input.

## Consequences

The old automatic Compass components remain in the repository for the later migration phase but are not part of the new manual side-chat surface. Desktop native hotkey registration is required before the new shortcut can work in packaged Windows and macOS builds.

## Fixes (8 Dec 2026)

A live call's first message was refused (400) by the chat's own body check before any provider call: the chat
limits were tighter than what a session holds. No design change; the fixes keep this ADR's shape:

- The browser builds the body within one set of limits (`COMPASS_LIMITS.chat*`, shared with the server's schema):
  the documents summary is cut to 1,500 characters (as the old Compass brief), instructions are accepted up to the
  session's 5,000, each line keeps its newest 2,000 characters, the newest 2,000 lines are sent (within 3.5 MB), the
  meeting type is normalised, and the history is the newest 38 non-empty messages starting with a question.
- Retry replaces the failed question and reply; every action reads the chat's current state.
- Each failure has its own message and code; Retry only where asking again can help. A reply with no words is a
  failure; one cut at its 300-token limit is marked.
- The server's 10 s limit is an idle limit (time between pieces), the browser gives up after 20 s with no data.
- Every refused Compass request is logged with its route, code, field paths and sizes, never text.
- The draft stays in the overlay panel while typing and is copied to the call window after a pause or on close.

ADR-0182 (8 Dec 2026) moves the coach instruction to its own table and adds the CV, practice lines, the slot rule on
close, accessibility and the admin box's counter.

## Amended 8 Dec 2026: the Compass key (Ctrl+Alt+C, ⌘⌥C)

The key did nothing. The desktop app held it globally but sent each press to the call window only, whose key handler
had no Compass branch; the overlay, which holds the side slot, never saw the press (the OS hotkey takes the
keystroke). The page also refused it in text boxes and matched the letter by character. The bindings are unchanged.

- The call window counts each press (`compassKeyCount`, only while Compass is allowed and on) and the overlay opens,
  swaps or closes Compass from it; a press seen by both windows counts once. Closing still puts back what the slot
  held (ADR-0182).
- The page matches the key by its place (`code === 'KeyC'`), with exactly Ctrl+Alt (⌘⌥ on a Mac), so Option's "ç" and
  other layouts work, and also inside text boxes (the Compass box, the answer box). On Windows, AltGr typing another
  letter in a text box ("ć") stays typing.
- The page asks for the key only after the call's keys are on. The desktop app returns whether it holds it and logs
  `compass-hotkey` (held / taken / no-call) to the shell log; a key another app holds is named in the Compass
  button's tooltip.
- In a browser there are no global keys: the key works while the Kite tab or its picture-in-picture overlay has focus.

## Validation

Phase 1 uses changed-file lint, typecheck and focused endpoint/access/hotkey/slot tests. No evals, full suite or headless render is run.
