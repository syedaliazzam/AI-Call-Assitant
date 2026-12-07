# ADR-0181: Answers open with the sentence to say; questions nothing covers are answered in the user's voice

- **Status:** Accepted
- **Date:** 2026-12-08
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 (live answers), §5 (answer card)
- **Supersedes / superseded by:** amends ADR-0156 (format decides the layout) and ADR-0158 (two kinds of facts)

## Context

On live calls the answer card's first line sometimes read like a title ("Kafka partitioning") instead of words to say,
and it was drawn in a larger heading size, so it looked like a label. A "Note:" line could arrive first and take the
answer line's place. Questions the CV, notes and documents did not cover sometimes got replies that pointed at the
gap ("that is not in your CV"), which the user cannot say on a call. Long question text in the answer window had to
stay readable at every window size.

## Decision

1. **Opening sentence.** The locked live contract (`server/prompts/contract.ts`), its end reminder, the format meanings
   (`server/prompts/preferences.ts`) and the default live prompt (`server/prompts/defaults.ts`) say: the first line of
   an answer for the call is always the opening sentence the user says aloud, answer-first, never a title, heading or
   label; then 2 to 4 short lines or bullets to continue with; a "Note:" only when a quick note helps, always last.
   A coding answer keeps its own shape.
2. **Card.** `AnswerBody` shows the answer line as a bold sentence at the body size (no heading size). It stays an
   `h2` for screen readers. The private note is labelled "Note:" in smaller muted text after the words to say.
   `splitAnswer()` moves a Note written first to the note, and in the "Read it out" format takes the first paragraph's
   opening sentence as the answer line.
3. **Uncovered questions.** `UNCOVERED_QUESTION_RULE` (in the end reminder) and the default prompt: a question nothing
   covers is answered in the user's first-person voice from general knowledge, never saying it is not in the
   CV/notes/documents/context. A personal-history question nothing covers gets a general answer the user can adapt,
   with no invented employer, date, number, project or result. The "I don't know that one off the top of my head"
   sentence (ADR-0158) is kept only for a specific fact such as a price, term, date or figure.
4. **Long questions.** The question line in the overlay answer panel and the call window's answer card wraps
   explicitly (normal white space, `overflow-wrap: anywhere`, never wider than its box). No window size, docking or
   resize behaviour changes.

## Consequences

- The rules block's pinned SHA-256 changes (one new prompt-cache entry for every session after deploy).
- Answer-eval baselines are not comparable until the `answers` group (and the full suite at the next release) is
  re-run; this change was released without an evaluation run, at the developer's request.
- No desktop release: the desktop app loads the web app.

## Alternatives considered

- Changing the answer line to a `<p>`: rejected; the `h2` keeps screen-reader navigation and the end-to-end tests'
  hook, and only its look needed to change.
- Removing the "don't know" sentence entirely: rejected; inventing a price or date is worse than one plain sentence.

## Validation

Unit tests: `tests/unit/core/answer/format.test.ts`, `tests/unit/features/answers/AnswerBody.test.tsx`,
`tests/unit/server/prompt-facts-and-promises.test.ts`, `tests/unit/server/prompt-documents.test.ts`,
`tests/unit/server/prompt-lessons.test.ts` (new pin). Later: `pnpm --filter web eval:all` against same-day production.
