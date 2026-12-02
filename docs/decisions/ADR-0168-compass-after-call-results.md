# ADR-0168: Compass results after the call

- **Status:** Accepted (2 Dec 2026, the developer's brief "Build and release Compass", Part 6 and the outside-a-call half of Part 5)
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5 (Session review), §6.4 (Compass), §7.4 (storage)
- **Supersedes / superseded by:** none. Builds on ADR-0077 (a call's work after End), ADR-0080 (the two Drive PDFs), ADR-0096 (Meetings) and ADR-0164 (Compass's stores).

## Context

After a call, the user wants to see which goals were met, what was learned, what is missing and what to do next, with the words that show it. The notes are written by Claude after End and saved to Google Drive; the Drive document must hold the transcript, the notes and the Compass results together. Compass uses another provider and must never hold up or break any of that.

## Decision

1. **One more step in the after-call runner.** When Compass was on in a call (`StoredCall.compass = 'waiting'`, set at Connect), the runner writes the results after the notes are settled and before the call is queued for Drive: one try, 60 s at most, in its own error handling. Whatever happens, the call then goes on to Drive. A call without the field takes exactly the earlier steps.
2. **The request** (`core/compass/afterCall.ts`): the whole conversation with line ids and speaker labels, the final state and the suggestion log. The lines come from the call page's hand-over (which now carries the saved lines' ids) or the saved lines. In practice (nobody but the user and the assistant was heard) the assistant's answers are the other side.
3. **Checks:** quotes must be in the exact text of the line they name (`checkResults()`, as in the live loop). When the session or the call does not save its transcript, every quote is emptied before saving. "Clear transcript" empties the quotes already kept.
4. **Storage:** `compassResults` (IndexedDB version 14, synced as `compassResult`, one per call), separate from the notes, so rewriting or failing notes never touches them.
5. **Failure:** `compass = 'retry'`. The next time the app opens on the same device, one more try is made, after everything else, from the saved lines; three tries in all, then `'failed'`. An invalid request is not retried. A call that does not save its transcript and whose window closed has no lines left: `'failed'`.
6. **Where they show:** under the notes on `/sessions/[id]` and in Meetings' AI notes tab (one component). A quote is a button to its transcript line when that line is saved. In Drive they are the last part of the notes PDF (its own heading, with the suggestion log); a call with results and no notes still gets that file.
7. **Ask AI outside calls:** attaching a session with Compass on adds its meeting goals and its newest results, without quotes. Compass documents and their digest are never attached.

## Consequences

- The Drive upload can start up to a minute later when Compass was on.
- Results written by a retry are on the review pages, but not in a Drive document that was already uploaded (unless the call is renamed, which uploads its files again).
- One paid results request per call on the results model.

## Alternatives considered

- **Keep the results inside the call's notes.** They would be lost with every notes rewrite, and could not exist without notes.
- **Wait for a successful run before Drive.** A provider outage would hold the transcript and notes.
- **A third Drive file.** The brief asks for one document; the file list and the emails stay as they are.

## Validation

Unit tests, no API calls: `core/compass/afterCall.test.ts`, `core/compass/resultsText.test.ts`, `core/live/afterCall.test.ts` (failure leaves notes and Drive, retry on the next app open), `core/storage/compass.test.ts`, `core/drive/callFiles.test.ts`, `core/review/calls.test.ts`, `core/askKite/chat.test.ts`, `features/review/CompassResultsSection.test.tsx`. Not checked: a real results run (the developer's live test).
