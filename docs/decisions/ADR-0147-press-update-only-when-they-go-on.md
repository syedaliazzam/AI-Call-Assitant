# ADR-0147: A press is updated only when the other person really went on

- **Status:** Accepted (1 Dec 2026, the developer's brief: "F2 – the in-place update (A1) only when they really kept talking (no more double answers ~3 s later)")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 (version 4.78.0)
- **Supersedes / superseded by:** amends ADR-0132 (one in-place update of a press made while they spoke)

## Context

ADR-0132 answers a press at once and asks its card once more, in place, when the other person went on. It counts as going on when their words after the ones sent start within 2 s of the press and their turn is then over.

The live-reliability investigation (`docs/investigations/2026-11-30-live-call-reliability.md` §3) measured this on production: 33 minutes, 62 presses. **30 of the 62 were asked again**, most of them presses made *after* the question had ended (0.4–1.2 s later):
- The speech engine is about a second behind. At a press right after a question, the last word or two are still missing.
- When the final line brings them, the rule reads them as "they went on". The first answer is cancelled mid-stream (20 of 42) and replaced about 3.1 s after the press (p50).
- That is about 48% more answer requests, each counting toward the daily limit.

The words were said before the press; they were only transcribed after it.

## Decision

`pressUpdateDue()` (`core/answer/newestQuestion.ts`) asks again only when the other person's newest words end at least `PRESS_WENT_ON_MS` (600 ms) after the press. It is checked once their turn is over (every word known). Otherwise the watch stops with reason `finished` (in the light trace as `press-update` `finished`).

Unchanged:
- a press made while they are still speaking (words go on well past it), which is still updated once, in place;
- no update once the user speaks, nor after 8 s, nor when new words start more than 2 s after the press.

## Consequences

- A press made right after a question gets one answer: no second answer about 3 s later, and fewer requests.
- Its question may miss the last word or two when the transcript had not caught up; the card's question line shows what was asked. The key-press evaluation's cut-off cases still pass (below).
- Web only: no desktop release, no prompt or server change.

## Alternatives considered

- **Count words** (update only when 3 or more words came after the ones sent). Rejected: a press made early in a long question needs its update even when the rest is two words, and a word count says nothing about *when* they were said.
- **Wait for the transcript to catch up before the first request** (ADR-0076's catch-up). Rejected by ADR-0132: every press would wait.

## Validation

- **Unit** (`pressWindow.test.ts`): a final that only finished the question pressed on stops with `finished`; words going on past the press still update; words ending just past the press (under 600 ms) do not.
- **Simulated calls** (`sim-calls.spec.ts`, 20 of 20):
  - "f) Batch D" failed on `main` since ADR-0132: a finished press was asked again with the next question. It now passes.
  - Its grey-press step says the rest after the press (1 s), as a person would.
- **Key-press evaluation** (`eval-press.ts`, 25 scenarios, fast model; the first answer, which this change does not touch): all checks passed in 14 of 25 before and 16 of 25 after, within the run-to-run noise of about two. Cut-off cases ("a question still being said") 2 of 3 before, 3 of 3 after.
- **Production** (`long-call.spec.ts`, its first 12 minutes): presses made during a question are still updated; presses made after one are not.
