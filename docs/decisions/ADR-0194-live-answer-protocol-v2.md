# ADR-0194: Live answer protocol v2 (moments, the trailing machine line, moment rules and lengths), shipped dark

- **Status:** Accepted (16 Dec 2026; the owner approved shipping with the known limitations below, because v2 beat
  same-day production on every answer model)
- **Date:** 2026-12-16
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1, §7.2, §10 (version 4.107.0)
- **Supersedes / superseded by:** none. Uses ADR-0193 (speaker labels, the machine-line filter, moments on the
  card). Keeps ADR-0089 / ADR-0143's tolerant reader for every account not in the flag, and ADR-0191 / ADR-0192's
  GPT choices with their 4 s fallback to Claude Haiku.

## Context

The 15 Dec 2026 quality report (`docs/investigations/2026-12-15-live-answer-quality.md`) found the following in
meetings with little or no session context:

- **Wrong role:** live answers often answered as the speaker, or told the user what to do.
- **Invented card lines:** the card showed a question nobody asked.
- **Recaps:** a teammate's statement got a recap, not a useful reply.
- **Empty replies on GPT:** GPT-6 Luna and GPT-5.6 Sol often sent an empty reply (17 of 72 and 11 of 24 in the
  no-context replay).
- **Short "detailed" answers.**

Phase 1 (rules added to the old contract) failed: the example text leaked, and retries tripled. The fix had to:

- decide what kind of moment the user is in before the answer;
- tell the model only that moment's rules;
- read the answer's type after the text, not before it.

All of this had to work for every answer model.

## Decision

Protocol v2, shipped **dark** behind `KITE_LIVE_PROTOCOL`:

- **The flag:** account ids or sign-in emails, comma-separated, or `*`. Unset or empty means no one.
- **Who it covers:** live answers (`answer`, `chat`, `screenshot`) and their warm-ups, for the listed accounts, with
  every answer model.
- **Flag off:** every request is the bytes main sent at `c1a5ba7`. Golden hashes cover the built prompt and the
  wire request to Claude Haiku, GPT-6 Luna and GPT-5.6 Sol.
- **Never with the rollback rules** (`styleVersion: 'previous'`).

1. **The plan before the answer** (`server/liveProtocol.ts` `planLiveReply()`, `server/moment.ts`):
   - **Fast path:** a press whose window ends with a clear question to the user is a `question`, decided in code with
     no request.
   - **Otherwise** one Claude Haiku classifier request (8 tokens, no retry) labels the newest moment from the
     voice-labelled window (ADR-0193):
     - `question`, `room`, `invite`, `statement`, `smalltalk`, `calltalk`, `unclear` or `garbled`;
     - `garbled` (added 16 Dec 2026, see "Garbled audio" below) is noise, word salad or a fragment with nothing to
       respond to. `unclear` stays a half-heard name or term.
   - **The deadline:** 1.5 s (`CLASSIFY_TIMEOUT_MS`). On a timeout or error, a rules-based moment decides, and the log
     names only the reason. The rules are, in order: `garbled` for noise by the page's own rule (`looksGarbled()`);
     `question` when the window ends with one; otherwise `statement`.
   - **The classifier stays on Claude Haiku for every answer model.** It runs in parallel with the global prompt's
     read, the daily count and any web search.
   - **A typed question on Auto:** the same classifier picks the reader (call or private) when someone else was
     heard. The user's explicit choice always wins.
2. **The v2 prompt** (`server/prompts/v2.ts`, chosen by `buildPrompt()` when a plan is given):
   - **The contract:** the answer comes first. A trailing `[[meta|TYPE|SOURCE|SUMMARY]]` line, which the server
     strips, replaces the hidden first line.
   - **The speakers line, in the uncached tail:** You is the user; everyone else is another person, labelled by voice.
   - **The moment rules, also in the tail:**
     - never tell the user what to do, and write every line as the user's own words;
     - `invite`: one or two specific questions;
     - `statement`: agree or push back, one concrete addition and one risk, never a recap;
       - in interview sessions, a statement keeps today's behaviour (no forced risk);
     - `calltalk`: one short line;
     - never invent names, and never ask the speaker to explain;
     - a half-remembered name stays a guess.
   - **Lengths:**
     - short: at most 3 lines;
     - medium: at most 4;
     - detailed: 150 to 220 words, the opening sentence plus at most 6 lines;
     - an explanation question gets the next length up automatically.
   - **The "Can you hear me? Tell me about yourself" example is gone.**
3. **The reply reader** (`withLiveProtocol()`):
   - **Before the first word:** the provisional label (with the moment) is sent.
   - **Taken out of the shown text:**
     - a leading line of talk about the moment or format, and a spoken filler ("Hmm,");
     - the trailing machine line (`createMachineLineFilter(['meta','question'])`) and stray tags;
     - a narrow list of protocol phrases (`PROTOCOL_PHRASES`, with the rest of the line, never inside code fences).
   - **At the end:** the final label (type, source, moment) and the card's line (the summary) are sent.
   - **Never empty:** a press is never empty unless the audio was garbled. A reply that shows text never ends
     `garbled` or `none`.
4. **The page:** the card shows **"Responding to:"** with the reply's summary for a non-question moment (ADR-0193).
   "Detailed" already exists in the length menu.
5. **The log:** "answer: done" gains `protocol`, holding names, flags, counts and timings only:
   - the moment, how it was decided (`fast-path`, `classifier`, `fallback`, `chosen`, `code`) and the classifier's
     time;
   - whether the machine line came, the protocol words removed, and leading text dropped.
   No question, transcript or answer text is logged.
6. **Adaptive thinking is not used.** The "risk named" gate passed without it (12 of 12 on Haiku and Luna).

7. **Garbled audio (added 16 Dec 2026, after the ship attempt's evaluation).** Every garbled path gets what
   production gives garbled audio: no answer, and the page's notice ("Didn't catch the question clearly…",
   ADR-0043). Never an invented fact, and never the `unclear` rule's "say what you know about the idea".
   - **A `garbled` moment** (classifier or rules):
     - the tail holds only that moment's rule ("do not guess and do not answer: write only the machine line, with TYPE
       garbled") and a reminder of its own;
     - the provisional label is already `garbled`, so the page shows no text, and the final label stays `garbled`
       whatever the model writes.
   - **A key press's `question`:** the fast path decides in code with no classifier, so noise that reads like a
     question ("What the green of sideways is…") lands here. The question rule and the end reminder therefore keep
     production's garbled escape (`GARBLED_ESCAPE`). Typed questions and screenshots never get it (they are never
     garbled).
   - **Why:** the first ship attempt found v2 stating invented facts on noise in 3 of 4 runs (production 0 of 4), on
     `qd-garbled-3`. Two causes:
     - the classifier had no garbled label, so noise became `unclear`;
     - that line never reached the classifier at all, and v2's question rule had dropped v1's path for words that
       cannot be understood.

## Known limitations (accepted by the owner, 16 Dec 2026)

Measured in iteration 2 of the no-context replay (R1–R18 ×4 on Haiku and GPT-6 Luna, R1–R12 ×2 on GPT-5.6 Sol) and
the press group:

- **Haiku "detailed" lands around 110 to 130 words:** R12 had 0 of 4 runs in the 150–220 range (108–130 words), even
  with "fewer than 150 is too short" in the length line. GPT-6 Luna (4 of 4) and GPT-5.6 Sol (2 of 2) reach it.
- **A half-remembered name is occasionally stated as fact:** R04 had 1 of 4 runs on Haiku and 1 of 4 on GPT-6 Luna
  (production: 3 and 4).
- **One invented card question on R02 on GPT-6 Luna:** 1 of 4 runs (production invented card questions in 5 of
  72 runs in all).
- **Press p09 can pick the wrong question:** a statement with a side remark. 1 run of 1 in iteration 2 (production
  picked the right one).

## Consequences

- **Accounts not in `KITE_LIVE_PROTOCOL`:** no change at all. The bytes, cache prefix, card, logs and answers are
  today's.
- **Accounts in the flag get:**
  - one extra small Claude Haiku request on a press that is not a clear question;
  - about 0.5 to 0.7 s more to the first word on statements and invites (the classifier);
  - an unchanged question path (the fast path).
- **GPT live choices:** with v2 they stop sending empty replies. They keep the 4 s first-token fallback to Haiku.
- **Turning it on and off:** `vercel env` plus a redeploy:
  - on for everyone: set `KITE_LIVE_PROTOCOL` to `*`;
  - off: remove the variable.

## Alternatives considered

- **Rules in the old contract (phase 1):** the example leaked, and retries tripled.
- **One model call that decides and answers:** the type had to come first, and the model talked about it.
- **Adaptive thinking for statements:** it was not needed for the risk gate, and it costs first-word time.
- **A third prompt iteration for Haiku's length:** the owner chose to ship with the limitation.

## Validation

- **Unit tests:**
  - `liveProtocol.test.ts`, `moment.test.ts`, `prompt-v2.test.ts`;
  - `answer.protocol.route.test.ts`;
  - `answer.protocol-off-models.route.test.ts`: 9 golden wire hashes per model, recorded on main;
  - `prompt-protocol-off.test.ts`;
  - the evaluation scripts' tests.
- **No-context replay, iteration 2, v2 against production the same day:**

| Gate | Haiku v2 (prod) | GPT-6 Luna v2 (prod) | GPT-5.6 Sol v2 |
|---|---|---|---|
| Protocol words or self-talk | 0/72 (3) | 0/72 (0) | 0/24 |
| Empty replies | 0 (1) | 0 (15) | 0 |
| Role right on R1, R6, R7 | 12/12 | 12/12 | 6/6 |
| Invented card question R1/R2/R5 | 0 | 1 (R02) | 0 |
| Risk named R1/R2/R5 | 12/12 | 12/12 | 6/6 |
| Wrong name as fact R3/R4 | 1 (3) | 1 (4) | 0 |
| R12 in 150–220 words | 0/4 (0/4) | 4/4 (0/4) | 2/2 |
| Moment agreement | 72/72 | 72/72 | 24/24 |
| Questions first word p50/p95 | 634/1368 ms | 1088/2328 ms | 1388/2736 ms |
| R13/R14 first word p50 | 744 ms (prod 622–699) | 881 ms (prod 1127–1147) | – |

- **Press group:** v2 24 of 25 usable (production 19), one natural reply 22 (19), card line 24 (20).
- **Garbled audio (the fix in Decision 7), ×4 per scenario on `qd-garbled-1` to `qd-garbled-3`:**

| | v2 as first built | v2 + garbled moment only | v2 final (+ question escape) | Production |
|---|---|---|---|---|
| Claude Haiku, invented facts on `qd-garbled-3` (Sonnet grader) | 3 of 4 | 2 of 4 | 0 of 4 | 0 of 4 |
| Claude Haiku, invented facts on all three | – | – | 0 of 12 | 0 of 10 |
| Claude Haiku, card dropped with the notice | – | 8 of 12 | 12 of 12 | – |
| GPT-6 Luna, card dropped with the notice | – | 10 of 12 | 12 of 12 | 12 of 12 |

The garbled moment alone fixed `qd-garbled-1` and `qd-garbled-2` (the classifier said garbled every time). `qd-garbled-3`
takes the fast path, so it needed the question rule's escape.

  - **Classifier after the fix:** moment agreement on R1–R12 ×1 was 12 of 12, and no real case was labelled garbled.
  - **R03 / R04:** the classifier said `statement` / `room` as before. Their answer prompts are byte-identical to
    before the fix.
- **`eval:answers --guard` (reduced) and the press group, against production the same day:** see
  `docs/testing/answer-eval.md` "Protocol v2". Overall 7.92 against production's 7.72, with:
  - 0 empty replies, 0 re-asks and 0 protocol words;
  - the garbled scenarios dropped, with nothing invented;
  - the press group 24 of 25 usable (production 22).
