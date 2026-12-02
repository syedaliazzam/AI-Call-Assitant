# ADR-0172: Compass v2, the follow-up draft and carry-over into the next call

- **Status:** Accepted (3 Dec 2026, the developer's brief "Compass v2", Part F)
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5 (Session review), §6.4 (Compass)
- **Supersedes / superseded by:** amends ADR-0168 (results). Builds on ADR-0169 and ADR-0170.

## Context

The results told what happened; the user still had to write the follow-up and remember what stayed open for the next call.

## Decision

1. **Results** (as ADR-0168: one try before the Drive upload, the results model) judge every goal again against the whole conversation, the goals found in the call included, with the plan the call really ran with (kept with the running state). Quotes, sides and `notCount` are checked as in the call. New: the captured answer, and **actions** (what, owner, date) with checked quotes.
2. **Follow-up draft:** an email for sales, interviews, finance and general; a message for the team for syncs and projects. A line with a number nobody said is left out. It is a draft with a Copy button; nothing is sent.
3. **Carry-over:** the next plan of the same session, or of a session with the same company, gets the newest call's open goals and agreed actions as "Last call" goals (at most six), and its facts as known. Only checked results are used. A practice call is carried only inside its own session.
4. **Where:** the results' section on both review pages and the last part of the notes PDF, saved before the Drive upload, as before.
5. **Save transcript off:** no quote is kept, the actions' included; "Clear transcript" empties them too.

## Consequences

- One longer results reply (at most 8,000 output tokens on Terra).
- A carried item is dropped when the plan already has one like it.

## Alternatives considered

- **Sending the follow-up.** Outside what Compass does: the user decides.
- **Keeping a separate list of open items.** The results already hold them, checked.

## Validation

Unit tests: `core/compass/afterCall.test.ts`, `validate.test.ts` (actions, follow-up), `plan.test.ts` (carry-over, practice), `resultsText.test.ts`, `CompassResultsSection.test.tsx`, `core/storage/compass.test.ts`. Not checked: a real results run.
