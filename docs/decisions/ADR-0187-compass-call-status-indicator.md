# ADR-0187: A private call status indicator for Compass

- **Status:** Accepted
- **Date:** 2026-12-12
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` (version 4.99.0) §7.2
- **Supersedes / superseded by:** none (extends ADR-0180 and ADR-0182)
- **Releases:** web only (no desktop release, no environment change)

## Context

Users of the manual Compass side chat (ADR-0180) asked for a glance answer to "is this call going well?" without
typing a question. Three forms were considered:

- **"3 of 5 goals covered".** The side chat has no fixed list of goals: Compass works them out again on every reply,
  so the total itself would change from reply to reply.
- **A percentage.** It would claim more precision than a speech-recognition transcript and an inferred set of goals
  can give.
- **A qualitative level with a short reason.** Recommended.

## Decision

1. **Where the status comes from.** Every Compass chat reply ends with one machine line:
   `[[status: on-track|attention|off-track|early; confidence: high|low; reason: <=12 words]]`.
   - A fixed suffix asks for it (`STATUS_SUFFIX` in `server/compass/status.ts`). `chatPrompt()` adds it right after
     the coach instruction in force, in the cached system part.
   - The suffix is code. It is never stored in `compass_coach_instruction`, so an admin who edits the instruction
     (ADR-0182) cannot remove it.
   - The per-turn part ends "Answer the user now and end with the status line."
2. **The route strips the line.** `/api/compass/chat` passes the stream through `StatusStripper`:
   - It holds back anything that could start the line (`[`, `[[st`, …) and the white space before it. Ordinary text
     streams on at once.
   - It removes the line from the text the user sees.
   - It parses the line strictly. An unknown value, a malformed line or no line at all gives no status, never a
     guess. A line that never closes (a reply cut at its token limit) is dropped.
   - When the reply had a valid line, the route sends a `status` event `{level, confidence, reason ≤ 90 chars}`
     before `done`.
   - A status-only reply (no words but a status) is not an empty failure.
   - It logs `compass: chat status` with the level (or `none`) only, never the reason.
3. **The browser keeps it in memory only.**
   - `core/compass/client.ts` checks the event (`toCompassStatus`).
   - `useCompassChat` keeps the latest status with `updatedAt`, plus two flags:
     - `early`: the other side has said under 60 words, or the call is under 2 minutes;
     - `practice`: nobody but the user was heard and the assistant's answers play the other side.
   - `refreshStatus()` asks the question `status only` without touching the chat. Its reply text is never shown, and a
     new question cancels it.
   - The overlay channel carries the state and a new `compass-chat` action, `status`.
4. **The pill.** `features/live/overlay/CompassStatusPill.tsx` sits right of the Compass button on the status row.
   - Shape: h-6, `text-xs`, an 8 px dot and a word, on `bg-ui-overlay-button`.
   - Dots: `bg-ui-dot-success` (On track), `bg-ui-dot-warning` (Needs attention), `bg-ui-danger` (Off track) and
     `bg-ui-muted` (everything else).
   - Words: "Likely …" at low confidence; "Too early", "Practice" (no judgement), "Ask Compass" before the first
     status, and "Updating…" during a refresh.
   - After 5 minutes it greys out with "Updated N min ago".
   - A click opens Compass. When the status is stale, it also asks for a new one.
   - It is hidden when Compass is off for the session.
   - The Compass panel header shows the dot, level and reason under its title, in the same 44 px header.
5. **Accessibility and calm.**
   - The word carries the meaning, not only the colour.
   - The button's label is "Call status: <level>. <reason>. Updated N min ago."
   - A polite live region holds only the level's word, so it is read out only when the level changes (not for a
     refresh, an age, a confidence or a reason change).
   - No animation, no sound, no percentage, no system notification (ADR-0131).
   - The status never appears in the Answer panel.

## Consequences

- One glance shows how the call is going, at no extra model call: each reply carries its status in about 20 output
  tokens. A refresh counts as one Compass run (1,500 a day per account).
- The status is as good as the model's judgement of a transcript. Confidence and the "Likely" wording say so. When the
  model omits the line, the pill keeps the last status and greys out with age.
- The answer path and Compass stay separate (`separation.test.ts` unchanged and passing).
- Unchanged: Private/content protection, taskbar and Dock, hotkeys, the overlay's layout (the pill takes room from the
  live words line only), and the logo.

## Alternatives considered

- **A separate status call on a timer.** Rejected: it breaks the reply-only design, costs a run each time and could
  change the screen with nobody asking.
- **Goals covered (n of m).** Rejected for now: there is no stable list of goals.
- **A percentage.** Rejected: false precision.
- **Putting the status line in the editable instruction.** Rejected: one admin edit could break the format.

## Validation

Unit tests:

- `server/compass/status.test.ts`: parser (valid, malformed, unknown values), stripping at every split point and one
  character at a time, never-closed and over-long lines, the last status counting, status-only replies.
- `api/compass.route.test.ts`: the `status` event before `done`, no machine line in the text, the level-only log,
  status-only replies.
- `core/compass/client.chat.test.ts`: status passed on, a malformed one dropped.
- `core/compass/callStatus.test.ts`: early, practice and stale rules, words, tokens, labels, the live region,
  `toCompassStatus`.
- `features/live/useCompassChat.test.tsx`: status kept, refresh, cancel, early and practice flags.
- `features/live/overlay/CompassStatusPill.test.tsx` (happy-dom): states and aria, plus the panel header.
- `core/live/liveChannel.test.ts`: the `status` command and the state check.
- `server/compass/chatPrompt.test.ts`: suffix order.
- `core/compass/separation.test.ts`: still passing.
