# ADR-0177: Compass live card you can read at a glance

- **Status:** Accepted
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` (Compass, ADR-0166, ADR-0171, ADR-0176)
- **Supersedes / superseded by:** none (changes only the layout of ADR-0171's card and ADR-0176's "Still missing" line)

## Context

During a call the Compass card showed too much at once: the progress line with the stage, the "Still missing" line,
the goal checklist, the suggested question with its reason and "Other" questions, "Say this", and a heads-up line.
Users have only a second or two to look away from the other person, so they need one thing to ask, one thing to
react to, and how far along they are.

## Decision

UI only. No planner, prompt, model or loop-timing change; the card uses data Compass already produces.

The live card (`apps/web/src/features/compass/CompassCard.tsx`, overlay and call window), top to bottom:

1. **Ask next:** one question in large type, with a short "why" of at most five words (cut in the UI). No "Other"
   questions; **Skip** stays. In calm mode, **Make this point** shows the first point not made yet instead.
2. **Moment:** when the loop shows a "Ready if it comes up" talking point (`state.say`, already in place), a ⚡ line
   names what they said (the point's `when` from the plan) with the point under it. It hides after 30 s or on a click.
3. **Progress strip:** one dot per must-have, "5/8", the top two open must-haves (ADR-0176's order), minutes left (or
   minutes used without a planned length). Amber when time is short (ADR-0176's rule). When a goal completes, the
   strip shows "✓ goal" for 2 s and then updates.
4. **What they told us (n):** folded; one line per completed Learn goal with its answer.

The full checklist (goals with tick/untick, Nice to have, Also learned, People in tracker mode, the heads-up line,
Edit plan) moves behind **See plan**. With nothing to show, only the strip remains. Tabs, the collapsed strip, the
"Ask next" strip over the answers and Ctrl+Alt+T / ⌘⌥T are unchanged.

**Smallest wiring added:** the panel's `say` now also carries the talking point's `id`, `when` and `shownAt`
(`apps/web/src/core/compass/panel.ts`), so the card can name the moment and treat a later re-trigger of the same
point as a new moment. All three are optional, so an older window still works ("It came up").

**Plan card:** while the session has no documents (session or Compass) and no "What do you want from this call?"
text, a note at the top reads "Generic plan — add documents or a call goal for specific goals."

## Consequences

- One glance gives the question, the moment and progress; the detail is one click away.
- The stage label, the reason sentence, "Other", and the "Still missing" notes (what is unclear, nice-to-have count)
  are no longer in the live view. The heads-up line (drift, wrapping up) is only under See plan; time pressure still
  shows as the amber strip.
- The question's length still comes from the planner (no prompt change); long questions wrap.

## Alternatives considered

- Shortening questions and reasons in the prompt: out of scope (UI only; would need a full evaluation run).
- Keeping the checklist open by default: it is what made the card hard to read.

## Validation

Unit tests: `tests/unit/features/live/CompactView.compass.test.tsx` (layout, moment timing and click, flash, amber,
quiet state, See plan), `tests/unit/core/compass/panel-missing.test.ts` (strip text),
`tests/unit/core/compass/loop.test.ts` (moment fields), `tests/unit/features/compass/PlanCard.overCap.test.tsx`
(generic note). Visual check on the real overlay by the developer.
