# ADR-0189: Live answers drop self-talk before the first line, and ask again once after an empty searched reply

- **Status:** Accepted (released 14 Dec 2026, after a re-check of the extended rule against real replies)
- **Date:** 2026-12-14
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.2 (version 4.103.0)
- **Supersedes / superseded by:** none (extends ADR-0103, ADR-0143 and ADR-0188)
- **Releases:** web only. The Windows and Mac apps load the deployed site.

## Context

After web search went on by default (ADR-0188), some searched live answers started with the model's self-talk, which
the card shows as the bold first line, the sentence the user says aloud:

- "Hmm, I need to format per contract." / "Here's what I'd say." / "Hmm, I'll write it properly now." (after the
  hidden line);
- "Wait, that was wrong; here is the correct reply:" (no hidden line);
- "Hmm, I'll check the web results for you." / "Wait, let me correct that. The web search shows a clear answer, so
  here it is." (local check, 14 Dec 2026).

Measured on 14 Dec 2026: 2 of 24, then 0 of 35, then 1 of 35 searched replies; none in 22 replies without a search.
In every case the self-talk came before the answer's first line, never after a first answer that was then retracted.

**Why the guard missed them.** `withAnswerMeta()` (tolerant, ADR-0143) holds a leading line that opens like
reasoning ("Hmm", "Wait") to its end, but drops it only when it matches a fixed list of phrases about the hidden lines
and the format (`FORMAT_TALK`). Self-talk about writing or checking the reply was not on the list, so it was released
as the answer.

Separately, 2 of 35 searched replies (14 Dec 2026, production) held only the hidden lines (29 and 33 output tokens):
no answer text. The browser asks again (ADR-0112), which runs the web search a second time.

**No bold marker.** The contract makes the first line the opening sentence; the app shows it in bold. The model does
not write a bold marker, so the server cannot wait for one. A marker would need a contract (prompt) change and an
evaluation run.

## Decision

1. **Self-talk rule** (`isSelfTalk()` in `server/answer-meta.ts`, tolerant mode only, so live answers but not Ask
   AI). A complete leading line of at most 100 characters is dropped when either:
   - it opens like reasoning (`REASONING_OPENERS`, which gains "here's what i", "here is the correct", "scratch that",
     "correction", "oops", "i need to format", "i'll write it") and says something only a model writing its reply
     says (`SELF_TALK`: "format per contract", "I need to format", "I'll write it properly", an announcement such as
     "here is the correct reply" or "here's what I'd say" that ends the line, "scratch that" at the line's end, a bare
     "Correction:"); or
   - it opens with an interjection and its punctuation ("Hmm,", "Wait,", "Oops.") and speaks of the model's own work
     (`SELF_REFERENCE`: "I'll check", "let me correct", "web results", "here it is", "that was wrong").
   Curly apostrophes count as straight ones. Dropped self-talk is never kept as a last-resort answer (ADR-0173).
2. **No added wait for ordinary answers.** A first line that does not open like reasoning is passed on as it comes,
   as before. A line that might still become an opener ("Here a…") is held only until its first characters rule it
   out.
3. **One second try for an empty searched reply** (`withFreshFacts()` in `server/freshFacts.ts`). When the search
   ran and the reply ended with no answer text, it is asked again once with the same results (no second search). The
   first try's hidden-line items are held until its first word, so an empty first try sends nothing. The log's
   `fresh` gains `emptyRetry: true`. Replies whose search did not run are unchanged.
4. **Not changed:** the prompt files, the contract, `FRESH_DEADLINE_MS`, and every mode other than `answer` and
   `chat`.

## Consequences

- The measured self-talk shapes are dropped; a new wording can still get through (a phrase list cannot be complete).
  The robust fix is a first-line marker in the contract, which needs a prompt change and an evaluation run.
- An empty searched reply costs one more fast-model answer (no second search) and about half a second, instead of
  the browser's full second request.
- The log keeps the request's last try's usage only.

## Validation

- `tests/unit/server/answer-meta-self-talk.test.ts`: the measured sequences are dropped (with and without a label,
  curly apostrophes, small pieces); ordinary first lines pass at once; answers that only look like self-talk are kept
  whole.
- `tests/unit/server/freshFacts.test.ts`: the second try (same results, nothing of the empty try sent, `emptyRetry`),
  no second try when the first answers or the search did not run, the reply is stopped when the browser leaves.
- `tests/unit/api/answer.fresh.route.test.ts`: one meta event and one search when the second try answers.
- Real replies, 14 Dec 2026: before the change 2 of 24 and 0 of 35 searched replies leaked, and 2 of 35 were empty.
  With the first version of the rule (locally, same database and key), 1 of 35 leaked, with 0 empty and 5 searches at
  the deadline (local network; 0 of 59 on production). With the extended rule (locally, 14 Dec 2026): 0 of 35
  searched replies leaked, 0 were empty (no second try was needed), and 3 searches reached the deadline. Leading text
  was dropped in 3 replies; each still opened with a whole first line that answered the question, so no real first
  line was lost. The 9 replies without a search (3 questions, 3 times each) were unchanged.
