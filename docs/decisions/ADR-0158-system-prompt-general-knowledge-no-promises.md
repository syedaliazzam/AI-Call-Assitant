# ADR-0158: System prompt: two kinds of facts, no invented promises, answer what is clear

- **Status:** Accepted (2 Dec 2026, the developer's brief "Fix 4" to "Fix 7"; released without an evaluation run, at the developer's request)
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.2 (version 4.83.0)
- **Supersedes / superseded by:** replaces ADR-0088's unsupported-fact promise and ADR-0090's wording of it, and ADR-0103's general-knowledge sentence. Removes the restrictive rules flagged in `docs/investigations/2026-11-29-answer-quality-call-types.md` Part 1. Keeps ADR-0084's experience rules and ADR-0108's CV match line.

## Context

Live mock interviews showed four problems.

- **The "never invent" rule was read as covering all knowledge.** History, company and industry questions were refused ("I'm not sure what that refers to", "I can't name firms with confidence").
- **Clear questions were met with "do you mean…?".** Misheard words were not read for their likely meaning.
- **Pushback did not help.** When the other person said "why can't you answer?", the answer stayed evasive.
- **Promises were invented.** For example: "I'd check the current list and send it after the call."

ADR-0088 had asked for exactly such a promise whenever a company fact was missing.

The 29 Nov audit had flagged these restrictive rules:
- the promise rule and its "no bullets at all";
- "project detail";
- "never work out a new figure" (totals);
- "a stage" and "estimate";
- product facts limited to the documents only;
- a wide "unclear";
- "the promise is the confident answer";
- a 12-word answer line in every format.

An earlier loosening (ADR-0134, "A3") let the model state company facts that nothing gave, so the personal-facts boundary must stay strict.

## Decision

The locked contract's end reminder (`server/prompts/contract.ts`) ends with four rules. The default live prompt (`server/prompts/defaults.ts`) says the same at more length ("Two kinds of facts", "When a personal or company fact is missing", "Never invent").

1. **`PERSONAL_FACTS_RULE` (strict).**
   - Covers the user's employers, roles, projects, clients, numbers, results, salary, dates, prices, terms and commitments, and anything about their own company, product or offer.
   - These come only from the session details, documents, the user's instructions and the call. They are never invented, guessed, rounded or added to.
   - CV projects stay exactly as the CV states them. More depth is given only as the user's approach.
2. **`GENERAL_KNOWLEDGE_RULE`.**
   - Everything else is answered fully and confidently from the model's own knowledge, like a well-read person: history, science, technology, well-known companies and people, industries, markets, how things work, opinions and reasoning.
   - The user's instructions set the tone and who is speaking. They never limit general knowledge.
   - A light hedge ("off the top of my head", "I believe") only when the model is genuinely unsure.
   - Never refuse. Never say "not sure what that refers to".
3. **`NO_PROMISE_RULE`.**
   - Never commit the user to anything the documents or instructions do not state: no sending something later, follow-up call, meeting, deadline, price, discount, or "I'll confirm and get back to you".
   - When a personal or company fact is missing: no yes or no, no guess. One natural sentence ("I don't know that one off the top of my head."), no promise, then the rest of the answer.
4. **`CLEAR_MEANING_RULE`.**
   - When the meaning is reasonably clear, answer in full; never ask "do you mean…?".
   - Read misheard words as their likely meaning in the call ("grade three wars" → the world wars; "most compliant system" in a backend interview → most complex system). Ask back only when the words truly cannot be understood.
   - On pushback, answer the original question properly.
   - Mention the user's own projects only when they help, never in place of an answer.

The default prompt drops these rules:
- the "I'll confirm and follow up" promise and its Note;
- "the promise is the confident answer";
- "never work out a new figure" (adding up the figures the documents or call give is now fine);
- "never add a time, a deadline, a stage";
- "project detail" (a proposal offered as a proposal is not a fact about the user);
- product facts from the documents only (now from the documents and the call);
- the wide "unclear" (now only words that truly cannot be understood);
- the 12-word answer line outside the headline format;
- the Tip (ADR-0156).

**The app's guard.**
- `core/answer/cleanAnswer.ts` `stripPromises()` takes promise sentences out of a live answer's text as it streams and when it ends. These are sentences in the first person or "we" that send, share, confirm or follow up later, "get back to you", or "follow up with you".
- An unfinished sentence that opens like a promise is held back, so it never flashes on screen.
- Approach sentences are kept ("I'd follow up with the stakeholders weekly"), and so are product facts ("we can send alerts to you over Slack").
- The guard is off when the session's own instructions or documents speak of follow-ups (`promisesAllowed()`).
- It never removes the only text of an answer, so a card is never left empty.

The rollback rules (v-previous, ADR-0032) are unchanged.

## Consequences

- General questions get real answers. Personal and company facts stay strict.
- A missing fact gets one honest sentence and no invented follow-up.
- Risk: ADR-0134 measured that loosening honesty rules can let the model state company facts nothing gives. This rewrite keeps that boundary as its own explicit rule, first among the four and in the default prompt.
- Not measured with the evaluation suite, at the developer's request. Before the next prompt change, re-run the honesty groups (`hallucination-bait`, `cv-embellishment`).
- The rules block's bytes changed: a one-off cache write per session after the deploy.

## Alternatives considered

- **Narrowing ADR-0088's promise again (ADR-0141's approach):** the developer asked for no promise at all.
- **A short prompt around one hard rule (ADR-0134's first version):** it invented company facts. The explicit lists stay.
- **Removing promise sentences on the server:** this would hold every sentence back and slow the first word. The browser guard holds back only a sentence that opens like a promise.

## Validation

- Unit tests:
  - `tests/unit/server/prompt-facts-and-promises.test.ts`: the four rules, their order in the reminder, not in a rollback, no "send it after the call" anywhere the model reads.
  - `tests/unit/server/prompt.test.ts` and `prompt-global.test.ts`.
  - `tests/unit/core/answer/cleanAnswer.test.ts`: the promise guard on recorded sample outputs (invented), approaches and product facts kept, no empty card, off when the session allows follow-ups.
- The developer's live test.
