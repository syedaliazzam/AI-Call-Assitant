# ADR-0178: Editable answers and Saved answers for presenting

- **Status:** Accepted (3 Dec 2026, the developer's brief)
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5 (overlay), §7.4 (data model) (version 4.92.0)
- **Supersedes / superseded by:** none

## Context

Users want to tidy an answer in their own words and show a few of them, in order, during a call, like slides. How
answers are generated, the hotkeys and Compass must not change.

## Decision

Web only. No desktop change, no new hotkey, no new request to Claude.

1. **Edit on every answer card** (live, own-question, voice and screenshot answers; call window and overlay), shown
   once the answer has finished and has words. It opens an editable box (`features/answers/AnswerEditor.tsx`):
   **Save** keeps the text, **Cancel** closes, **Restore original** (only on an edited card) brings back the generated
   text at once. An edited card shows its edited text (also what Copy copies) and "Edited".
   - Stored as `StoredAnswer.editedText` beside `text`, which stays the generated answer: the next answers are built
     from it exactly as before. Restore removes the field. A re-answer on the card writes a new row without it.
   - Saving text equal to the generated one keeps no edit.
2. **Saved answers.** Save in the editor also adds the answer to Saved answers (only then); saving it again updates
   its text, keeping its name and place. Stored on the session as `Session.savedAnswers` (answer id, name, text as
   saved, saved time), so it survives a reconnect and syncs with the session. Default name "Slide N" (never a number
   already used); at most 50, text at most 8,000 characters (a session syncs as one record of at most 1.5 MB). All
   writes go through `core/storage/savedAnswers.ts` in a transaction that reads the stored session first. A duplicated
   session starts with none (`DUPLICATE_FIELDS`: `drop`). Export and import keep both new fields.
3. **Present mode.** The overlay answer strip has a **Saved** toggle (screen-reader name "Saved answers"; a short word
   so the strip, the panel's smallest width under ADR-0113, grows little). When on, the panel shows only the saved
   answers, one at a time, in large text, with the name and Rename, Earlier, Later and Delete; Clear and Stop hide.
   ← / → and the existing previous / next keys (Ctrl+Alt+Left / Right, ⌘⌥← / →, ADR-0174) move between them; the
   live page decides, so the desktop app's held keys need no change. The call window shows "Presenting saved answers
   in the overlay" with Stop presenting. Only the slide shown travels on the live channel (the state is sent on every
   transcript change).
4. New overlay commands, checked in `isCommand()`: `edit-answer` (id, text or null), `present` (on), `saved-answer`
   (rename / earlier / later / delete).

## Consequences

- Present mode is managed in the overlay only; the call window has the cards' Edit and the "Saved as …" mark.
- Review and the downloads still show the generated text; the edit is stored for a later change there.
- An older overlay window (open across a web update) shows no Saved toggle until it reloads.

## Alternatives considered

- **A Save button on each card, separate from Edit.** The brief asks for Save in the editor; one place keeps cards small.
- **Saved answers as links to answer rows.** Earlier calls' answers are not loaded in a call; a copy of the text is
  self-contained and syncs with the session.
- **A visible "Saved answers" label.** About 100 px more on the strip, which sets the panel's smallest width.

## Validation

- Unit: `core/storage/savedAnswers.test.ts` (names, add/update, ceiling, rename, move, delete, session write keeps
  other changes, read back), `answers.test.ts` (`setEditedText`), `liveChannel.test.ts` (the three commands). The
  tests of the other changed files pass.
- Not checked here: the overlay and call window by hand (Edit, Save, Restore, present mode with the keys) in the
  desktop app and the browser.
