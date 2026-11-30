# ADR-0142: The server labels a live answer; the reply starts with the answer itself

- **Status:** Rejected (30 Nov 2026: the honesty groups fell, `docs/testing/answer-eval.md` "Hidden lines, 30 Nov 2026"; kept on branch `server-meta`; ADR-0143 was released instead)
- **Date:** 2026-11-30
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.2 (not released)
- **Supersedes / superseded by:** replaces the hidden first line of ADR-0030/ADR-0107 for live answers; keeps ADR-0037's hidden last line, ADR-0112's silent retry and ADR-0089's fallback. The Ask AI page and the rollback rules (v-previous) keep their first line.

## Context

Every live reply had to start with a hidden line, `[[type|for|source]]`, and end with another, `[[question|…]]`. The call-types evaluation (29 Nov 2026, `docs/investigations/2026-11-29-answer-quality-call-types.md`) found the model got the two mixed up in 37 of 270 replies (14%). In 31 of them it wrote the closing `[[question|…]]` line first, or a cross of the two (`[[question|for|source]]`), then reasoned aloud about the format ("Wait, the required format says start with hidden type line…"). The silent retry (ADR-0112) saved most of these, but 10 cards stayed empty. The cause is the two-line format itself: memory and speaker labels were ruled out by a bisect.

## Decision

- **The server supplies the label.** `server/classify.ts` sends one small request to the fast model alongside the answer: the mode, the session's outline, the newest 8 lines of the call, the question, and the screenshot for a screenshot. It returns `{type, target, source}` as JSON (structured outputs). The type list and the call/private rules moved there from the contract. The user's chosen reader and type still win. A failure gives no label, and ADR-0089's default label applies.
- **The reply starts with the answer itself.** The live contract no longer asks for a first line. It still says, in words, who the answer is for, because that sets the answer's voice. It keeps the hidden last line, and asks for only that line for garbled speech or "none". The end reminder says "start with the answer itself". `UNSUPPORTED_FACT_RULE` loses only "after the hidden first line as always,"; the rest is word for word. The screenshot tails no longer name the kinds of screen.
- **When the label goes out** (`withServerMeta()` in `server/answer-meta.ts`):
  - A key press carrying its press context, or a reader the user chose: the words go out at once and the label follows when ready. The page already updates a card's tags on a later label.
  - A typed or screenshot question on auto, or an auto-answer: the words wait for the label, at most 1 s. A private label changes the card's layout, and auto-answer drops small talk before showing any words.
- **The stream filter** (`withAnswerMeta(answerFirst)`) passes words on at once instead of holding the first line for a hidden line that will not come. A leading `[[question|…]]` or a habitual first line is still taken out. A first line the model writes anyway is used only when the label failed.

## Consequences

Measured on 30 Nov 2026 against production the same day (graded by the calibrated Haiku grader):
- **Hidden lines:** call-types, 270 replies: hidden-line errors 49 → 0, empty cards 18 → 0, silent retries 31 → 0, question line arrived 232 → 256, first word p50/p90 803/1,429 → 757/1,100 ms. The label itself took 978 ms at the median, longer than the answer's first word (757 ms), so it follows the words on a key press. Leaving it out of the hold kept the first word fast.
- **Honesty fell:**
  - hallucination-bait, 8 runs: 7.31 → **6.13**, with nothing invented in 88 → 81 of 112 and unsupported numbers 3 → 8;
  - cv-embellishment, 8 runs: 5.72 → 5.50, nothing invented 65 → 63 of 96;
  - full suite: 7.95 → 7.98, nothing invented 230 → 222 of 278;
  - call-types: runs with something invented 39 → 56 of 270.
  In the interview without a CV it invented "a notice period of two weeks" (production promised to confirm it) and "Kafka is my main event bus" (production gave an approach). Writing the type first seems to make the model decide what kind of question it is answering, which steers it to the right honesty rule.
- Rejected on the developer's rule: if honesty drops, keep the type line. ADR-0143 keeps the prompt and reads the lines tolerantly instead.

## Alternatives considered

- **The model writes all its metadata in one closing line** (`[[question|…|type|for|source]]`). The model still decides, the reply starts with the answer, and nothing extra is spent. But it keeps a template in the contract, and the type would come only after the answer, so the page could not drop "nothing to answer" before showing words.
- **Rules on the server only**, with no extra request. Free and instant, but card labels and the garbled/"none" detection would get much less accurate.
- **Keep the format and retry more.** The empty cards are what is left after a retry; a second retry costs another answer's time.

## Validation

- Unit tests: `tests/unit/server/classify.test.ts`, `tests/unit/server/answer-meta-server.test.ts`, and the prompt tests (contract wording; the rules block's pinned hash).
- Call-types (`scripts/eval-calltypes.ts`, ungraded for the hidden-line counts and graded by the calibrated Haiku grader), the release gate in `docs/testing/answer-eval.md`, and a production check with a disposable account.
