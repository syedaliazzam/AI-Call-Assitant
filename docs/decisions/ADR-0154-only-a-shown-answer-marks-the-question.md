# ADR-0154: Only an answer that was shown marks the question as answered

- **Status:** Accepted (1 Dec 2026, the developer's brief: "Fix 5: a failed or empty answer blocks asking again")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 (Trigger) (version 4.82.0)
- **Supersedes / superseded by:** amends ADR-0065 (a "nothing to answer" reply left the lines answered) and ADR-0076 (E3 rule 3, what a press counts as answered); keeps ADR-0147

## Context

When a press asks the other person's question, `useLiveAnswers.ts` `ask()` marks that speech as answered before the reply comes (`ownEndRef`, the speech a press answered on a card of its own; `speechCardRef`, the card a press shows again; `lastAnsweredRef`; the answered lines; the repeat guard). Nothing undid those marks when no answer was shown:

- an error (the card shows the error; the hint tells the user to press again);
- no answer text, after its silent retry (the card goes, "No answer came back");
- a "nothing to answer" reply (the card goes, "Nothing to answer").

The next press then found nothing new and re-showed the failed card ("Showing the earlier answer — nothing new was asked since.") or said "Nothing new to answer", so pressing again never asked again. Failures are likelier in the first minutes of a call (a cold server, the first prompt-cache write). Start-of-session investigation, 1 Dec 2026.

## Decision

Web only (`features/live/useLiveAnswers.ts`). No change to prompts, models, wording or the server.

1. **A snapshot before marking.** `ask()` keeps the press's marks as they were (`ownEnd`, `speechCard`, `lastAnswered`, the answered lines) before it marks the speech.
2. **Undone when no answer was shown** (`unmark()`), on an error (`onError`), on no answer text (`onDone`, before the silent retry and again if no retry went out), and on a "nothing to answer" label (`onMeta`, type `none`; ADR-0065's remark-only lines included). The marks go back unless a later answer has marked since (`markGenRef`), the repeat guard forgets the card, and the answered spans drop it. The user's own lines a failed card took (ADR-0123, `ownAnsweredRef`, `ownAnsweredUntilRef`) are given back too (`ownUndoRef`), except while a silent retry on the same card is on its way.
3. **What stays the same.**
   - A real answer marks the question as before: a later press with nothing new re-shows it (ADR-0147, no double answers).
   - An in-place update of a card that already showed a real answer never undoes that card's marks.
   - Auto-answer's own mark (`answeredEndRef`) stays, so auto-answer never asks a failing question again by itself (no loop on an outage); a press still can.
   - Garbled words ("Claude could not make sense of them") stay noise, as before.
4. **The call log** gets `unanswered` (answer id, why: `error`, `empty`, `none`).

## Consequences

- After "Claude is slow to start. Press Answer again." or "No answer came back", pressing Answer again asks the same question again.
- After "Nothing to answer", pressing again asks again (usually with the same result: the notice again). A press costs one more request in that case.

## Alternatives considered

- **Mark only when the answer finishes.** A press during an answer that is still streaming must see that card (ADR-0132, "Already answering"); marking at the start and undoing on failure keeps that.
- **Keep "nothing to answer" answered (ADR-0065).** The brief asks that only a real, shown answer marks the question.

## Validation

- Unit (happy-dom, the hook rendered for real, a fake answer runner): `useLiveAnswers.unanswered.test.tsx` — after an error and after "nothing to answer" a press asks again; after no answer text (and its silent retry) a press asks again; a real answer stays answered (a press re-shows it, no new request) and a new question after it still gets its own answer. The two failure tests fail on the code before this ADR; the real-answer test passes on both.
