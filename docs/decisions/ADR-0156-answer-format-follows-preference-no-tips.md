# ADR-0156: The answer format follows the user's preference; no Tip lines

- **Status:** Accepted (2 Dec 2026, the developer's brief "Fix 1" and "Fix 2"; released without an evaluation run, at the developer's request)
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 step 6, §7.2 (version 4.83.0)
- **Supersedes / superseded by:** amends ADR-0029 (the Tip line), ADR-0043 and ADR-0135 (the answer line cut), ADR-0089 (format meanings)

## Context

Two live mock interviews (late Nov 2026) showed two problems:

1. **Answers always looked like bullets**, even with the "Read it out" format (stored as `paragraph`). Three things forced it:
   - The card's `splitAnswer()` showed every line after the first as a bullet, whatever format was chosen. It also cut a long first line into a headline and a bullet.
   - The locked contract called the first line "the answer line, which the app shows first as the headline".
   - The default prompt and the end reminder asked for "one short answer line" of at most 12 words in every format.
2. **"Tip:" lines were read aloud** on calls. The contract, the default prompt and the screenshot rules all asked for them, and the card showed them.

## Decision

**Format (Fix 1).** The format chosen in AI preferences is the only thing that decides the layout.
- **Prompt:**
  - `FORMAT_MEANINGS` (`server/prompts/preferences.ts`): `paragraph` means spoken paragraphs with no bullets, lists, labels or headline. The bullet formats say each bullet starts with "- ".
  - Contract: "The answer starts on the line after the hidden line, in plain words laid out in the user's answer format".
  - End reminder: the format is "the only guide to the layout".
  - Default prompt: the 12-word headline applies only to the headline-and-bullets format.
  - The STAR line and the learned-preferences heading no longer force bullets or a short answer line.
- **Card:**
  - The live card stores the session's format with each answer (`AnswerEntry.format`, and `CompactAnswer.format` for the overlay).
  - `splitAnswer(text, finished, format)` returns `layout: 'paragraphs'` for `paragraph`. `AnswerBody` then shows plain paragraphs: no `<ul>`, bullet marks dropped, and the first paragraph at body size and never cut.
  - A coding answer (steps, code) keeps its own shape in every format.
  - Saved answers with no stored format keep the earlier layout.

**Tips (Fix 2).**
- The contract no longer lists a "Tip:" label. It says "There is no tip line". The default prompt and the screenshot rules no longer ask for one.
- If the model still writes one, the app drops it:
  - `core/answer/cleanAnswer.ts` `stripTipLines()` runs on the live answer's text as it streams. A last line that could still become "Tip:" is held back, so a Tip never flashes on screen.
  - `splitAnswer()` drops Tip lines (and "if they want more depth…" lines, which used to show as the Tip) on every card, saved answers included.
  - `answerText()` (Copy) and the TXT/PDF download no longer include a Tip.
- An answer that was only a Tip has no text left, so the page asks again once (ADR-0112).

## Consequences

- "Read it out" sessions get spoken paragraphs on the card and in the overlay. Bullet sessions are unchanged.
- No Tip is shown, copied or downloaded, including on older saved answers.
- The rules block's bytes changed, so the first answer of each session after the deploy writes a new cache entry (one-off).
- Not measured with the evaluation suite, at the developer's request: the developer tests live.

## Alternatives considered

- Telling the model to avoid bullets but leaving the card as it was: the card would still turn lines into bullets.
- Guessing the layout from the text (no bullet marks means paragraphs): this changes how older bullet answers without marks look. The stored format is exact.

## Validation

- Unit tests: `tests/unit/core/answer/format.test.ts` (paragraph layout, bullets kept for the bullet formats, the coding shape, every form of Tip dropped) and `tests/unit/core/answer/cleanAnswer.test.ts` (Tip lines never shown while streaming).
- The developer's live test (checklist in the release summary).
