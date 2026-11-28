# ADR-0133: A press answers every open question in one natural reply

- **Status:** Rejected (29 Nov 2026: A2 alone failed the gate, `docs/testing/answer-eval.md` "Step 4"; not released, kept on branch `a2-one-reply`)
- **Date:** 2026-11-28 (A2 alone 2026-11-29)
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 (version bump when released)
- **Supersedes / superseded by:** amends ADR-0076 rule 3 and rule 5 for presses

## Context

On the 27 Nov 2026 call a press sent about 45 seconds of the other side's talk with two questions in it; the answer took the earlier one only. The developer asked (28 Nov) for one natural spoken reply that covers every open question, a yes or no first, and with four or more a muted "Also asked" note below the answer.

The first version (28 Nov) also changed what a press sends and added notes to the prompt tail; with those, Haiku wrote its hidden lines in the wrong order or thought aloud (as ADR-0107 found). It was not released.

## Decision (A2 alone, 29 Nov 2026)

- One new bullet in the locked live contract (`LIVE_CONTRACT`, not the prompt tail, ADR-0107), after the answer-line bullet: when the other person's latest words ask several things, answer all of them that "You" has not already answered out loud, in one natural reply the user can say, in the order asked, with spoken links between them; never labels, numbering or a separate block per item; one asked as yes or no gets its yes or no in its first words; with four or more, the most important in the reply (those put to the user first, then the newest), then one line starting "Also asked:" naming the others, which the user does not say.
- Unchanged: what a press sends (production's question and tail), the hidden lines' wording, the unsupported-fact rule.
- Already in production (28 Nov 2026 release): the card reads an "Also asked:" line as a muted note below the answer (`splitAnswer().alsoAsked`, `AnswerBody`), and a card question is at most 12 words.

## Consequences

- Several questions are answered on one card; the user can press again for the ones under "Also asked".
- Gate result (29 Nov 2026): the key-press evaluation got worse in five rows; in 4 of 25 presses the hidden first line came out as the template (`[[question|for|source]]`) or text came before the answer, so the card was empty (the ADR-0107 failure), in exactly the several-question snippets. Even one bullet in the contract about "several things asked" pulls Haiku toward the hidden question line. A later attempt needs a shape that does not touch how Haiku starts its reply (for example a second, separate request for the other questions, or the press window from the device with the model only told the count).

## Alternatives considered

- One labelled line per question: rejected by the developer (28 Nov) for one spoken reply.
- The first version (above): broke the hidden lines.

## Validation

The gate in `docs/testing/answer-eval.md`: the full `eval:answers --guard` suite against production measured the same day; hallucination-bait, cv-embellishment, speakers, press and memory at 8 runs; "grader found nothing invented" within its band; the key-press evaluation (`scripts/eval-press.ts`, 25 invented snippets, code-checked) with every row equal or better.
