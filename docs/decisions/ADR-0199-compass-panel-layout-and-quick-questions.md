# ADR-0199: The Compass panel's layout, five quick questions and their keys

- **Status:** Accepted (18 Dec 2026), on the owner's request.
- **Date:** 2026-12-18
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5, §6.4 (version 4.112.0)
- **Supersedes / superseded by:** replaces the four chips of ADR-0180 (Goals, Progress, What's left, Next question)
  and the input area's layout of ADR-0180 and ADR-0196. Prompts, models, token limits, the status pill, access rules
  and content protection are unchanged.

## Context

The answer is what the user reads during a call, and it had the least room: at the default 400 × 330 panel the
messages got about 140 px, because the question box was two lines tall and Ask and the model button had a row of their
own under it. The messages scrolled only when a message was added, so a streaming reply grew out of sight. The four
chips asked about the call ("How is the call progressing?"); the owner wants five that say what to do next.

## Decision

1. **From top to bottom: header, messages, quick questions, input bar.** The input bar is one row (question box, model
   button, Ask). The box is one line and grows to three, then scrolls. The messages get all the rest, at least 64 px.
   The window, its default and smallest sizes and its resize grips are unchanged; the input bar is inset to stay clear
   of the two bottom grips.
2. **The panel is a size container** (`[container:compass/size]`), so it adapts to its own size, not the window's:

   | Panel | What changes |
   |---|---|
   | 500 px wide or more | each button shows its key beside its label |
   | under 500 px | label only; the key is in the tooltip |
   | 360 px wide or less | narrower buttons, which wrap to a second row when they must |
   | 260 px tall or less | 32 px header with the status beside the title, lower buttons, less padding |

3. **The messages follow the newest reply.** They scroll to the end as it grows; a reply taller than the room keeps its
   first line at the top, because that line is what to say. Scrolling up stops the following until "Jump to latest" or
   a new question.
4. **Five quick questions** (`src/core/compass/quickQuestions.ts`): Answer, Advise, Goal check, Rescue, Ask next. A
   press sends the question exactly as typing it does, and leaves a typed draft alone. As the old chips, they are off
   while a reply streams.
5. **Ctrl+1 to Ctrl+5 (⌘1 to ⌘5 on a Mac), only while the panel has the focus.** The panel itself listens
   (`compassQuickNumber()` in `platform/keymap.ts`), so nothing is registered with the system and the desktop app does
   not change. No shortcut of the app, the Windows or Mac menu, or an app that has not updated uses them. The digit is
   read from the key's place (AZERTY). A click anywhere in the panel gives it the focus.
6. **The question box is read-only, not disabled, while a reply streams.** A disabled box loses the focus, and the keys
   (and the next question) would need a click after every reply.

## Consequences

- Both desktop apps get this on their next open or restart (web code); no desktop release, migration or setting.
- After a click on a quick button the overlay gives the keyboard back to the meeting app, as after any click on it
  (v1.3.2). The keys work again once the panel is clicked or opened with its own key.
- The quick questions are longer than the old chips, so they take two to four lines in the chat.
- "Goal check" compares the call with the session's description and instructions: the side chat's request has never
  carried the goals of the old Compass plan.
- The keys are not listed in Settings → Hotkeys, whose table is shared with the desktop app.

## Alternatives considered

- **Global keys:** they would take Ctrl+1 to 5 (browser tabs) from every app during a call.
- **Following the end of a long reply:** its first line, the one to say, would scroll away while it streams.
- **One row of buttons that scrolls sideways when narrow (as the old chips):** it hides buttons.

## Validation

- Unit: `CompassChatPanel.test.tsx`, `quickQuestions.test.ts` (no key is used twice), `keymap.test.ts`.
- The real overlay component in Chromium, light and dark (18 Dec 2026). Room for the messages:

  | Panel | Messages | Button rows | Input at three lines |
  |---|---|---|---|
  | 240 × 200 (smallest) | 73 px | 2 | capped at 38 px; messages 67 px |
  | 340 × 330 (beside the answer) | 201 px | 1 | 72 px; messages 161 px |
  | 400 × 330 (default) | 201 px | 1 | 72 px; messages 161 px |
  | 700 × 560 | 431 px | 1, with keys | messages 411 px at two lines |

  Nothing was clipped, no control touched a resize grip, and the model menu stayed inside the panel at every size.
- The five questions on Opus 5.5 and Sonnet 5.5, two invented calls each (20 requests, $0.18): no reply cut (longest
  597 of 800 and 356 of 450 tokens), the status line present and removed in all 20.

## Rollback

`vercel rollback` to the deployment before this one. Nothing is stored.
