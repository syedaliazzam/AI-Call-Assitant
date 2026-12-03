# ADR-0175: Compass runs stay small and fast; empty practice answers; the saved plan is used; the assistant is "them" in practice

- **Status:** Accepted (3 Dec 2026, the developer's brief "Fix and release", Fixes 1 to 4)
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1, §6.4
- **Supersedes / superseded by:** amends ADR-0165 (the live loop's limits), ADR-0170 (the plan at Connect), ADR-0171 (the reply's size), ADR-0173 (the second try of an empty reply).

## Context

The developer's 7-minute voice practice test with Compass v2 (call log; it holds no text):

- Runs 1 to 5 applied but took 4.5 to 10.2 s (target about 3 s), with replies of up to 640 output tokens.
- From run 6 (1:37) to the end, all 6 runs failed with `retry_later` at the 12 s limit, and Compass paused twice. A failed run never marked its lines as sent, so the next run sent them again with its own: 1, 10, 14, 27, 29 lines. Each failure made the next run bigger and slower.
- Several goal changes were dropped as `side` in practice.
- 5 of 18 questions to the assistant came back empty, once twice in a row (ADR-0173's second try did not cover it).
- At Connect a new 16-goal plan was drafted although the user had edited and confirmed one.

## Decision

1. **Small, fast runs that never spiral** (`core/compass/lines.ts`, `loop.ts`, `trigger.ts`, `server/compass/{prompt,provider}.ts`, `app/api/compass/live/route.ts`).
   - A run sends at most the newest 8 new lines (4 after a run that was slow, over 5 s, or failed), at most 4 lines of the last two turns, and at most 16 lines at a time checkpoint. A line is cut to its newest 600 characters (the assistant's answers can be 2,000); a quote is checked against the text sent.
   - Older new lines are not sent: each becomes its speaker and first 12 words in a note (at most 500 characters) sent at the end of the running summary ("Not read line by line"). The contract asks the model to take the note into its summary; the note is dropped once a new summary arrives.
   - A failed run counts its lines as read: they go into the note, so the next request is never bigger because of a failure. A reply that arrived but broke off no longer counts towards a pause.
   - The device gives a run up after 8 s (was 12 s); the server's backstop is 10 s. What a run applied stays.
   - Output: at most 300 tokens (was 2,000). The contract asks for changed goals only, one quote of 3 to 15 words, notes of at most 8 words, facts of at most 12 words, at most 3 points not made, one question with at most 2 alternatives and a reason of at most 10 words, and a summary of at most 50 words, or '' when nothing changed. The device keeps at most 2 alternatives. Reasoning stays off for live runs (`reasoning_effort: 'none'`, unchanged).
   - The call log and the server log get output tokens per second (`tps`, from the first piece to the end), how many lines were sent, sent again and folded, and whether the run was small; a run given up has code `too_slow` and an estimated output size.
2. **Empty answers in practice** (`server/prompts/contract.ts`, `server/prompt.ts`, `server/answer-meta.ts`, `features/live/useLiveAnswers.ts`, `core/transcript/practice.ts`). Three causes, each fixed:
   - The end reminder says it "overrides every other instruction" and "for garbled speech or none, write only those two lines"; ADR-0173's must-reply line came after it and lost. With `mustReply` the reminder now says to always write the reply between the hidden lines (only that clause changes; every other request keeps its bytes).
   - `mustReply` was sent only on the second try. It is now sent on the first try of every question to the assistant on one's own (mode `chat`), so a role-play line gets its reply at once, and the first try also keeps a reply's only line when it looked like talk about the format.
   - "The contract says…", a natural line in a role-play about a deal (and in a real answer), was taken for talk about the reply's format and never kept, so such a reply was empty on both tries. "The contract" now counts as format talk only with format words on the same line (hidden, format, garbled, none, reminder, tag).
   - "On one's own" (and Compass's practice) was "no finished line from the other side at all": one stray word on that channel (a system sound, words the engine invented from silence) ended it for the call. It now needs 4 words from the other side (`heardOnlyUser()`, shared by the answers and Compass without the answers importing Compass).
3. **The saved plan is used** (`core/compass/planSession.ts`, `plan.ts`, `features/live/useCompass.ts`, `features/compass/setup/*`, `SessionWizard.tsx`).
   - Connect reads the session after a pull from the account (at most 2.5 s; Compass never holds the call), not the copy the call page loaded when it opened ahead (ADR-0160). That copy had no plan in the developer's test.
   - A session with a plan of its own (confirmed, edited, or drafted and saved) uses it as it is. A plan is drafted at Connect only when the session has none at all. A draft never replaces a plan saved meanwhile.
   - Open items of earlier calls join a saved plan only as "Nice to have", after the user's goals (before, they went in after the first three goals and pushed the user's own past ten).
   - Nothing moves a user's goal to "Nice to have" by itself any more (a made plan, another playbook, adding a goal, making one active). Past ten active goals the plan card says how many to move, each goal has a "Nice to have" button, and "Looks good", the wizard's Save, the call window's "Looks good" and a template's Save wait until ten or fewer are active.
4. **The assistant is "them" in practice** (`core/compass/lines.ts`, the contract). The assistant's answers are lines of speaker `them`, labelled "Them (assistant)", before any check, so a goal by them ticks from them. The contract says so in the same words. With the sturdier practice rule above, a stray word no longer takes the assistant's answers out of Compass for the rest of the call.

## Consequences

- Expected time per run (not measured; no paid call was made): replies of 100 to 250 tokens instead of up to 640. At the speed the developer's log implies for runs 1 to 5 (640 tokens in about 10 s), that is about 2 to 4 s per run, with 8 s as the hard limit and no run over 10 s on the server. To be measured in the next live test: the call log's `ms` and `tps` per run.
- Older lines reach the model only as a short note: a goal can be ticked only from lines sent in full (a quote is needed), so a goal answered in a long burst of talk may tick one run later or at the checkpoint. The after-call results still read the whole call.
- A question to the assistant on one's own always asks for a reply: a remark such as "let me pull up my notes" gets one in practice too.
- A plan saved with more than ten active goals from before this change is still cut to ten when read (as before).
- No evaluation was run, as the developer asked; the live-answer prompt changes only for `mustReply` requests and for lines that say "the contract says…".

## Alternatives considered

- **Sending a failed run's lines once more, then dropping them.** Still makes the run after a failure bigger.
- **A JSON schema with `maxItems` for the alternatives.** Unsure whether strict mode accepts it for this model, and a refused schema stops Compass; the device enforces two instead.
- **Asking the model for a summary of the older lines in a separate request.** One more request per run; the note costs nothing.
- **Keeping the 10-goal cap automatic.** It moved the user's own goals without asking, which the developer ruled out.

## Validation

Unit tests: `core/compass/loop.test.ts` (8 s limit, a failure does not grow the next request, folding, the smaller next run, tokens per second), `core/compass/lines-fold.test.ts` (caps, cut lines, the note and its limit, the assistant labelled "them"), `core/transcript/practice.test.ts`, `core/compass/calm.test.ts`, `core/compass/validate.test.ts` (two alternatives), `core/compass/plan.test.ts` (the saved plan as it is; open items as "Nice to have"; a draft only without a plan), `features/compass/setup.test.ts` (no silent move, the over-cap count), `features/live/useCompass.fresh.test.ts`, `features/live/useLiveAnswers.unanswered.test.tsx` (first try, stray words), `server/answer-meta-practice.test.ts` (role-play reply shapes), `server/prompt-extra.test.ts` (the reminder's one changed clause). Live: the developer's next 10-minute practice; target 95% of runs under 5 s and none over 12 s.

## Addendum, 3 Dec 2026: 600 output tokens

In the developer's next call log, 11 of 18 live runs stopped at exactly 300 output tokens and ended as bad JSON, so the limit cut real replies short instead of only capping long ones. `COMPASS_MAX_TOKENS.live` is now 600 (`server/compass/provider.ts`). The other fast settings are unchanged: reasoning off, at most 8 new lines, the 8 s device limit and the 10 s server limit. A reply only uses what it needs, so short replies are as fast as before; the next call log shows whether any run still stops at the limit.
