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

## Validation

Phase 1 uses changed-file lint, typecheck and focused endpoint/access/hotkey/slot tests. No evals, full suite or headless render is run.
