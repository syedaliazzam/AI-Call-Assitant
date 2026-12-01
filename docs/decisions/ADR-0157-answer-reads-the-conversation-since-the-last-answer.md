# ADR-0157: A key press sends the conversation since the last answer; the model chooses what to answer

- **Status:** Accepted (2 Dec 2026, the developer's brief "Fix 3"; released without an evaluation run, at the developer's request)
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 (Trigger), §7.2 (prompt structure) (version 4.83.0)
- **Supersedes / superseded by:** takes up ADR-0133's window (rejected 29 Nov 2026) in a new shape; amends ADR-0076 rule 3 (what a press sends) and ADR-0037 (the hidden question line)

## Context

A key press picked one question from the other side's newest words and sent it as "Question to answer: …". Two live mock interviews showed what that loses:
- **Parts of the turn were lost.** With "Can you hear me? … Tell me about yourself", the first part was treated as the question.
- **Small talk was answered** instead of the real question.
- **Short follow-ups were tied to an older topic.** "The top ones" or "why?" were linked to an earlier subject.

ADR-0133 tried several questions in one answer by adding a bullet to the contract. That pulled the model's hidden lines out of order: empty cards in 4 of 25 presses. Since then, ADR-0143's tolerant reader handles hidden lines written out of order.

## Decision

- **What a press sends:**
  - The window that `pressWindow()` already computed is now sent as `press.recent`: everything both sides said since the last answer, oldest first, with speaker labels and times.
  - Limits: at most `PRESS_WINDOW_MS` back (now 120 s, was 180 s), at most `MAX_PRESS_WINDOW_WORDS` words (now 320, was 450) and at most `MAX_PRESS_WINDOW_ITEMS` (40) lines.
  - A line longer than the line limit keeps its newest words.
  - Validation allows `press.recent` only with mode `answer`.
- **The prompt tail** (`recentLines()` in `server/prompt.ts`). With a window, the tail has:
  - a heading;
  - the lines in `<since_last_answer>`;
  - an instruction: work out what the other person is really asking now and write one answer. That means a short "yes" then the real answer, several questions covered in one natural answer, and a short follow-up read from the newest topic.

  The "Question to answer: …" line is left out. Nothing in the tail mentions the hidden lines (ADR-0107, ADR-0133).
- **Unchanged:** auto-answers, typed and spoken questions, screenshots and the cached conversation.
- **The card's question.**
  - The contract's hidden last line is now "your own one-line summary of what your answer covers", naming every question it covers, in at most 15 words.
  - The card shows it once it arrives (`cleanQuestion`). Until then the card shows the other side's newest words, as before.
- The contract's `none` type also says that "Can you hear me? Tell me about yourself" is the real question's type, never `none`.
- **No empty card:**
  - The tolerant reader also drops reasoning the window can bring before the answer: a visible "Question: …" line, "They're really asking…", an echo of the window's tag or of "since your last answer", "They asked several things, so…".
  - A reply with no answer text is asked again once (ADR-0112). That retry sends no window (`noWindow`), so it uses the request shape measured before this change. A second empty reply removes the card with a notice.
- **Speed:** the window adds at most about 320 words of uncached input (about 450 tokens). The extracted question it replaces was up to 200 words, and the cached parts are unchanged, so the time to the first word should stay about the same.

## Consequences

- One card answers the whole turn: the real question behind small talk, and several questions together.
- The card's "Question" is the model's own summary.
- Risk: ADR-0133 measured that wording about several questions can push the hidden lines out of order. The contract only gained a few words, the tail never mentions the hidden lines, the reader is tolerant, and the retry falls back to the old request. Not measured with the evaluation suite, at the developer's request.

## Alternatives considered

- **ADR-0133's contract bullet and "Also asked:" line:** these broke the hidden lines (rejected 29 Nov 2026).
- **A second request for the other questions:** this doubles the cost and the wait.
- **A longer window (180 s):** the developer asked for about 2 minutes, to keep the first word fast.

## Validation

- Unit tests:
  - `tests/unit/core/answer/conversationWindow.test.ts`: the window, its limits, the tail, validation.
  - `tests/unit/server/answer-meta-combined.test.ts`: combined answers through the tolerant reader; the hidden lines, the summary as the question, chatter dropped, no empty card.
  - `tests/unit/core/answer/pressWindow.test.ts` (unchanged).
- The developer's live test.
