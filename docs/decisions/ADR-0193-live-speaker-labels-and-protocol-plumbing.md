# ADR-0193: Speaker labels on a key press, and the plumbing for protocol v2

- **Status:** Accepted (16 Dec 2026, the owner's task after the 15 Dec live-answer quality report)
- **Date:** 2026-12-16
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1, §7.2 (version 4.107.0)
- **Supersedes / superseded by:** none. Builds on ADR-0133 and ADR-0157 (the press window, `press.recent`), ADR-0138 (voice labels) and ADR-0037 (the hidden question line). ADR-0194 uses it.

## Context

On 15 Dec 2026 live answers in meetings with no session context often answered **as** the speaker. For example, they presented a teammate's status update as the user's own. Both lessons come from the quality report and phase 1 (`docs/investigations/2026-12-15-live-answer-quality.md`):

- **Speaker labels alone fixed the role:** 6 of 6 runs were right once each line of the window said who spoke.
- **Rule text and examples added to the old contract broke the reply format:** the example "Can you hear me? Tell me about yourself" leaked into answers.

The page's press window (`press.recent`, ADR-0157) joins neighbouring lines of the other side into one stretch, even when two different people spoke. So the model reads two voices as one turn, and that window carries no voice labels.

The answer reply also needs a second machine line (ADR-0194's trailing `[[meta|…]]`). The card also needs to show what a non-question moment is responding to, without a raw transcript fragment.

## Decision

1. **A voice-split window on every press:**
   - `pressWindow()` (`core/answer/newestQuestion.ts`) builds the old stretches unchanged, plus `byVoice`: neighbours are joined only when the speaker **and** the voice match, and each stretch keeps its voice and first line.
   - `toPressContext()` (`core/answer/context.ts`) sends both lists:
     - `press.recent`, byte for byte as before;
     - `press.recentByVoice`, where each line from the other side carries its voice label (`who`, from `whoOf()`, ADR-0138).
   - Voices are never merged.
2. **The server validates `press.recentByVoice`** (`validate.ts`, at most `MAX_PRESS_WINDOW_ITEMS` lines) and does not read it unless protocol v2 is on for the account (ADR-0194). With the flag off, every prompt is the same bytes as before.
3. **Machine lines, generalised.** The streaming question-line filter becomes `createMachineLineFilter(names)` (`@kite/shared`):
   - it takes any named `[[name|…]]` line out of a streaming answer wherever it is;
   - text is held only from a `[` that could start one;
   - a line that never closes is dropped.

   `createQuestionLineFilter()` is that filter with the one name `question` and behaves exactly as before. Compass's `StatusStripper` is left untouched: the task keeps Compass's files as they are.
4. **Moments on the card** (`@kite/shared` `moment.ts`):
   - **The moments:** `question`, `room`, `invite`, `statement`, `smalltalk`, `calltalk`, `unclear`. The answer's meta may carry one.
   - **The card's label:** a reply whose moment is not a question shows **"Responding to:"** instead of "Question:", in the panel and the overlay (`questionLabel()`).
   - **The card's line** (`cardQuestion()`) is the reply's own summary once it arrives, the moment's name until then, and never raw transcript words.
   - **The type tag:** a reply of type "other" with a moment names the moment ("Statement", "Invitation to comment").
   - **The page** (`useLiveAnswers.ts`) accepts a first meta with a moment before the first word, then the final one. A v1 reply has no moment, so everything above is dormant until ADR-0194's flag is on.
5. **Proof that the flag-off bytes are unchanged:**
   - **Golden hashes:** `tests/unit/server/fixtures/protocol-prompts.ts` holds 12 live requests (every mode, session type, format and length the prompt reacts to, the warm-up, and the previous rules). Their SHA-256 prompt hashes were recorded on main at `c1a5ba7`.
   - **The test:** `prompt-protocol-off.test.ts` checks every hash, with and without `press.recentByVoice` added.

## Consequences

- **Request size:** every press request carries a second copy of its window, at most `MAX_PRESS_WINDOW_ITEMS` lines and usually a few hundred bytes. Nothing reads it until ADR-0194 is on for the account.
- **No change for anyone today:** with the flag off, the prompt bytes, the cache prefix, the card, the logs and the answers are all unchanged.
- **Inherited by the question-line filter:** the machine-line filter is shared code, so its tests now cover that filter too (unchanged behaviour, same tests).
- Nothing is stored or logged that was not before: voice labels are names the user gave, already sent in the tail (ADR-0138).

## Alternatives considered

- **Labelling voices in `press.recent` itself:** this changes production's prompt bytes for everyone, and phase 1 changed several things at once and failed.
- **Splitting voices on the server:** the server never sees voice boundaries inside a joined stretch.
- **Changing Compass's `StatusStripper` to the shared filter:** this was the report's suggestion, but the task keeps Compass's files untouched.

## Validation

- Unit tests:
  - `prompt-protocol-off.test.ts`: 12 golden hashes, with and without `recentByVoice`;
  - `pressWindow.test.ts`: two voices stay apart, and `press.recent` is unchanged;
  - `tests/unit/shared/moment.test.ts`: the machine-line filter and moment labels;
  - `format.test.ts`: the card's line for a non-question moment;
  - `AnswerTags.test.tsx`;
  - the existing question-line tests, unchanged and passing.
- The role results (speaker labels in the v2 tail) are measured with ADR-0194's evaluation.
