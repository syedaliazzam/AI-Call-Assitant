# ADR-0134: Confident replies; the unsupported-fact rule keeps the call moving

- **Status:** Rejected (29 Nov 2026: the narrowed version failed the gate, `docs/testing/answer-eval.md` "Step 3"; not released, kept on branch `a3-confident-replies`)
- **Date:** 2026-11-28 (narrowed 2026-11-29)
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 (version bump when released)
- **Supersedes / superseded by:** amends ADR-0088, ADR-0090, ADR-0103 (wording only)

## Context

On 27 Nov 2026 a press got "Not sure yet, so I'll confirm the details with you before we move on." The live prompt had rules that led to hedging or refusing: the unsupported-fact rule (ADR-0088) asked for "only a short promise … with no bullets at all"; the default prompt's matching bullet asked for a 10-word promise and nothing else.

A first version (28 Nov 2026) changed four rules at once (also "unclear" and the private-answer wording). The full suite on it was worse in 8 of 16 groups, so it was not released.

## Decision (narrowed, 29 Nov 2026)

Production's prompt and contract stay, with two edits only:
- Default prompt, a new bullet after the first: to a question about the conversation, an opinion or general knowledge, always a confident reply the user can say as it is; "not sure", "I don't know" or "not sure yet" is never the reply. A specific fact about the user, their company or the deal that nothing gives is never invented ("When information is missing" says what to say instead).
- Unsupported specific fact (price, hosting, certification, term, date, start date), in the contract and the matching default bullet: never yes or no, never agreeing to one they suggest, never a guess; a short, confident promise to confirm of at most 12 words, then one line of what can be said (what it usually depends on, a related fact the session gives, or a short question; never a figure), and the Note. (Was: a 10-word promise and nothing else.)
- Kept unchanged: "Never invent" and its explicit lists, the CV honesty rules, the yes-or-no rule's condition, "unclear", the private-answer wording, the Tip limits.

## Consequences

Gate result (29 Nov 2026): hallucination-bait at 8 runs fell from 6.88 / 6.87 to 6.03 (band 0.27) and "grader found nothing invented" from 66 / 68 to 32 of 112 runs; the key-press evaluation's "no invented specific facts" fell from 25/25 to 23/25. The drop is in the unsupported-fact scenarios (price, uptime, discount, hosting, certification, SLA credit): the extra line "what you can stand behind" led the model to state company facts nothing gives (what the price depends on, whether a certification is held, an uptime guarantee). Production's bare promise to confirm stays the rule. A later attempt should keep that promise as it is and work only on conversation, opinion and general questions.

The rewrite the developer asked for first (a short prompt around one hard rule) was built and measured on 27–28 Nov and is not used: it invented company facts the production rules prevent ("Yes, we host all customer data in the EU") and, with the press rules, broke the hidden lines. The explicit lists are the hard rule spelled out; removing them cost accuracy.

## Alternatives considered

The full rewrite (above); the four-rule version of 28 Nov (above); keeping the bare promise (the reported non-answer).

## Validation

The gate in `docs/testing/answer-eval.md`: the full `eval:answers --guard` suite against production measured the same day, the honesty groups (hallucination-bait, cv-embellishment) and the speakers, press and memory groups at 8 runs, "grader found nothing invented" within its band, and the key-press evaluation (`scripts/eval-press.ts`, 25 invented snippets, code-checked) with every row equal or better.
