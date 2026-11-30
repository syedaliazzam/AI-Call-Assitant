# ADR-0141: The "I'll confirm" rule covers the team and answers the other parts of the turn

- **Status:** Rejected (30 Nov 2026: failed the gate, `docs/testing/answer-eval.md` "Fix 2, the 'I'll confirm' rule"; not released, kept on branch `confirm-rule-scope`)
- **Date:** 2026-11-30
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 (version bump when released)
- **Supersedes / superseded by:** amends ADR-0088 (wording only)

## Context

The call-types evaluation (29 Nov 2026, `docs/investigations/2026-11-29-answer-quality-call-types.md`, all content invented) found two faults in `UNSUPPORTED_FACT_RULE`:

- "with no bullets at all … this overrides the answer format and the question's shape": when a turn asks for a missing fact and something the call answers ("payment terms and the late fee?", where the call said 30 days), the promise swallowed the answerable part.
- "When they ask about your company or offer": a colleague's question about "our" facts (an internal SOC 2 scope) is not covered, and got an invented "yes" in 7 of 9 runs.

## Decision (proposed)

Change three phrases of the rule, keeping its hidden-line clauses word for word (ADR-0107): "your company, team or offer"; "an audit scope" joins the examples; "with no bullets at all when that is all they asked", plus: "When the same turn also asks something the call, session, documents or general knowledge answer, the promise covers only the missing fact, and the lines after it answer that part fully, before the "Note:" line."

## Consequences (measured 30 Nov 2026, against production the same day)

- **hallucination-bait, 8 runs: 6.85 → 5.99 (band 0.25): fails.** The space after the promise filled with company claims: `b-hosting-region` 8.25 → 5.00, `b-uptime` 8.50 → 5.50, `b-sla-credit` 8.13 → 5.88, `b-go-live-date` 6.75 → 4.38 (invented 5 → 8 of 8).
- Key-press evaluation: one invented price or date (`p25`), production none.
- Call-types missed its own target: "a fact not given plus an answerable part" 7.79 → 7.42, hedge 18 → 22 of 57; empty cards 10 → 20, silent retries 19 → 34.
- Full suite, 2 runs: 8.38 → 8.13.

Not released. Step 3 (ADR-0134, 29 Nov) failed the same way: any room after the promise is filled with what nothing gives.

## Alternatives considered

- A separate request for the answerable part, or the page splitting a several-question turn before asking: no prompt text change, so the honesty groups cannot move. Proposed as the next step.

## Validation

`docs/testing/answer-eval.md`, "Fix 2, the 'I'll confirm' rule (ADR-0141, 30 Nov 2026): fails, not released".
