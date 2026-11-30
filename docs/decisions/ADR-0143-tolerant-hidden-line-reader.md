# ADR-0143: Read the hidden lines tolerantly; retry only a reply with no answer text

- **Status:** Accepted (30 Nov 2026; released under the cheap gate, `docs/testing/answer-eval.md` "Hidden lines, 30 Nov 2026")
- **Date:** 2026-11-30
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.2 (version 4.74.0)
- **Supersedes / superseded by:** replaces ADR-0112's template stop for live answers (its silent retry stays); ADR-0142 (the server labels the answer) was measured instead and rejected

## Context

Each live reply must start with a hidden line, `[[type|for|source]]`, and end with `[[question|…]]`. On 30 Nov 2026, 49 of 270 call-types replies (18%) broke that order:
- the closing `[[question|…]]` line written first;
- a cross of the two (`[[question|When is it due?|call|docs]]`);
- a copied template (`[[question|for|source]]`);
- often reasoning aloud about the format before the real line ("Wait, the required format says start with hidden type line. Let me produce:").

ADR-0112 stopped any reply that opened with a template, and the page asked again. That left 18 empty cards and 31 silent retries in those 270. Taking the first line away from the model (ADR-0142) stopped the errors, but the model then invented more facts. The type line seems to make it decide what kind of question it is answering before it answers.

## Decision

The prompt is unchanged, byte for byte. The live route's reader (`withAnswerMeta()` with `tolerant`, `server/answer-meta.ts`) reads the reply's start tolerantly instead of stopping:

- A question tag written first is taken out, whether alone, crossed with other values, or followed by chatter on the same line. Its question is kept, and so is its label when the tag names a reader or a source (`mergedQuestionLine()`).
- A copied template is taken out. The real hidden line, wherever it comes in the reply's start, gives the label.
- Lines of reasoning about the format before the answer are taken out (`FORMAT_TALK`). After the label, only a line that opens like reasoning ("—", "line:", "Actually", "Hmm", "Wait", "Per the"…) is held to its end; any other first line goes out at once, as before.
- At most 1,200 characters are taken out. Then the answer is shown. Only a reply with no answer text left ends empty, and the page asks again once (ADR-0112, unchanged).

The Ask AI page keeps ADR-0103's reader; the browser is unchanged.

## Consequences

- Call-types, 270 replies, same day (production → this change):
  - empty cards 18 → **3**;
  - silent retries 31 → **8**;
  - question line arrived 232 → 248;
  - first word p50 803 → 849 ms, p90 1,429 → 1,363 ms (no added wait for a well-formed reply);
  - format chatter visible on a card: 3 → 1.
- The model's own output is unchanged: the hidden line came first in 221 of 270 replies on production and 222 on this change.
- Replayed offline on the saved well-formed replies, the card's text and label were identical in 221 of 221 (30 Nov) and 232 of 233 (28 Nov). The one exception already showed reasoning on production; it now also loses its question tag.
- Chatter that comes after the answer's first line is not caught (2 of 49 replies on 30 Nov). Catching it would mean holding every line of every answer.
- The release gate is in `docs/testing/answer-eval.md`: every group was within noise, and the honesty groups were unchanged.

## Alternatives considered

- **ADR-0142, the server labels the answer and the reply starts with the answer itself.** No hidden-line errors and no empty cards (0 of 270), but the honesty groups fell: hallucination-bait 7.31 → 6.13, with nothing invented in 88 → 81 of 112. In the interview without a CV, it invented a notice period and Kafka experience. Rejected.
- **Keep ADR-0112's stop and retry.** 18 empty cards in 270, and each retry costs another answer's wait.

## Validation

- Unit tests: `tests/unit/server/answer-meta-tolerant.test.ts` (the measured reply shapes), `tests/unit/scripts/guard-view.test.ts`.
- `docs/testing/answer-eval.md` "Hidden lines, 30 Nov 2026"; the release note `docs/deploy/hidden-line-tolerant-release.md` (production check with a disposable account).
