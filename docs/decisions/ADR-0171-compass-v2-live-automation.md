# ADR-0171: Compass v2, live automation

- **Status:** Accepted (3 Dec 2026, the developer's brief "Compass v2", Parts A1, A3 and E)
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5 (compact view), §6.4 (Compass)
- **Supersedes / superseded by:** amends ADR-0165 (loop, checks, calm mode) and ADR-0166 (panel). Builds on ADR-0169 and ADR-0170.

## Context

The developer's first practice test: 18 runs, 4 new questions shown, 7 suggestions dropped by checks (5 of them the question that had been skipped), so the card stood empty. Used, Skip and Refresh were work, suggestions gave no reason, and the goals were hard to read at the bottom.

## Decision

1. **Never an empty card.** Every run carries the questions shown, asked and skipped with their goals. When the main suggestion fails its checks, the first alternative that passes takes its place; otherwise what is on screen stays. When nothing is on screen and a goal is open (and calm mode does not hold), code picks the next question from the goals' ready questions (`ask.ts`): never a skipped one, another goal before a second wording of the same one, closing goals first near the end, an action's missing owner or date first in tracker mode. If every question of every open goal was skipped, one neutral question remains.
2. **Why line:** the model's, else code's ("Discovery: budget is still missing").
3. **Auto-used:** when the user's own line asks the question, compared by its key words with synonyms, or the model quotes the user's line for it (checked), it is marked used and the next one appears.
4. **Auto-move-on:** after two turns in a row about something else, the next best takes its place; the old one may come back later.
5. **Auto-tick:** a goal moves only with a quote in the exact line, said by the side `completedBy` allows, and (to be achieved) not one of its `notCount` examples. The captured answer is shown only when its numbers are in the quote. Manual tick and untick are always there; either locks the goal for two minutes.
6. **Say this:** a talking point of the plan, only for words the other side said (checked); 90 s, or until the user says it.
7. **Heads up** is decided in code (time, wrapping up, planned end); only "off track" is the model's. Wrap-up cues come from the playbook and do not count in the first three minutes.
8. **Stages** by the planned time; wrapping up is always the last one.
9. **Discovered goals:** at most one per run and four per call, only with the other side's own words, after the first three goals; over ten, the least important open goal moves to "Nice to have".
10. **Quiet while the user speaks:** in every mode the card does not change while a real line of theirs changed in the last 2.5 s. The state goes on underneath; the user's own actions show at once.
11. **Tracker mode:** a list per person (update, blocker, actions) with missing owners and dates flagged.
12. **Layout:** progress line, goals (one click), people, question with its why line, Say this, heads up. Used and Refresh are gone; Skip and Other remain.
13. **Practice:** the assistant's finished answers are the other side's lines, without their layout marks, so quotes are found. A finished answer wakes the loop, and the call log counts them (`assistant`, `them`). In the first version they were read only once the user spoke again.
14. **A fault found on the way:** a finished line that was not settled yet could be forgotten until the transcript changed again, which delayed the last turn before a silence. The loop now looks again until it has settled.
15. **The assistant's context** (voice and Ask AI) holds the stage, the goals with what counts as done, answers, the suggested question, actions and facts, in the same 600 tokens.

## Consequences

- Suggestions exist even when the provider does not answer; they are then the playbook's own.
- Two questions about one subject in very different words may not be recognised as the same.
- The fixed prompt layers grew (contract 2,200, brief 3,400 tokens at most, read from the prompt cache).

## Alternatives considered

- **Asking the model again when a suggestion fails.** A second request for what code can decide.
- **Judging "asked" by the model alone.** It answers seconds later; the code does it on the line.

## Validation

Unit tests: `core/compass/loop.test.ts`, `ask.test.ts`, `state.test.ts`, `validate.test.ts`, `calm.test.ts`, `CompactView.compass.test.tsx`. Not run, as asked: replay tests, paid calls.
