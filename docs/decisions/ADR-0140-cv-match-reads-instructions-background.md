# ADR-0140: The CV match line also reads the user's background in the instructions

- **Status:** Accepted (30 Nov 2026, released under the standing release gate)
- **Date:** 2026-11-30
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.2 (version 4.73.0)
- **Supersedes / superseded by:** extends ADR-0108 (the CV match signal); no prompt text changes

## Context

ADR-0108 adds "No CV project matches this question: answer only with your approach (I would…), with no past-tense claims." after the end reminder when an own-experience question shares no specific word with any CV clause. The call-types evaluation (29 Nov 2026, `docs/investigations/2026-11-29-answer-quality-call-types.md`, all content invented) found it misfiring in two ways:

- Users write their background in the session's instructions ("I moved our slow order reports onto a queue…") instead of attaching a CV. The line only read the CV, so it fired and the answer replaced the real story with a generic approach.
- A CV project worded differently from the question ("cut p95 latency" against "a performance problem") did not count. ADR-0108 already listed this as a follow-up (3 of its 10 firings were wrong).

## Decision

In `server/prompts/experience.ts`:

- **Synonym groups.** The question's specific words get the other words of their group before scoring against the CV: performance/latency/slow/p95/bottleneck…, scale/load/traffic, client/customer/stakeholder, outage/incident/downtime, security/vulnerability/breach, conflict/disagreement, deadline/late, mentor/coach/junior. No group for migration: "led a team through a difficult migration" then matched "moved the invoicing service", and the answer claimed a lead role the CV does not state (`m-team-lead-approach` 4/4 runs invented, production 1/8).
- **Background in the instructions.** `ownBackground()` takes the instructions' first-person sentences (I, I'm, I've, my). A question that shares a specific word with them (synonyms included) counts as matched, like a CV clause. Other instructions ("Keep answers concise") are left out.

The line's wording, the threshold (0.5), the locked contract, the end reminder and the hidden lines (ADR-0107) are unchanged: only when the line fires changes.

## Consequences

- On the evaluation suite, only `star-cv-match` (company-star) gets a different prompt (`--prompt-hashes`: 1 of 144); every other scenario is byte for byte production's.
- Interview answers in the call-types evaluation improve: the story question goes from an approach to the user's own story.
- Trade-off: a told story sometimes adds a small cause the background does not state ("slow under load"), which the grader counts as invented (6 of 6 runs on that press, 2 of 6 before). The told story still scores higher (10.3 / 9.7 against 5.9 / 8.0).
- No added latency or request: plain word matching on the server.

## Alternatives considered

- Scoring the instructions with the CV's BM25: one or two background sentences give too little document frequency for the 0.5 threshold, so real matches scored under it (unit tests).
- Asking the model whether the CV matches: an extra request per own-experience question, and slower.
- Rewording the line or the experience rules: prompt text changes touch every scenario and need the full suite; this change does not.

## Validation

- Unit tests: `tests/unit/server/prompts/experience.test.ts` (synonym groups with a multi-clause CV; background sentences in the instructions).
- Call-types evaluation (`scripts/eval-calltypes.ts`), the release gate (`docs/testing/answer-eval.md`, "Fix 1, CV match line reads the background (ADR-0140)"), and the production check `tests/e2e-prod/cv-background.spec.ts` with a disposable account deleted afterwards (`docs/deploy/cv-background-release.md`).
