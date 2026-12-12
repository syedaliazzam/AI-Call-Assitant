# ADR-0188: Live answers know today's date and can look up recent news

- **Status:** Accepted
- **Date:** 2026-12-12
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` (version 4.100.0) §7.2
- **Supersedes / superseded by:** none (extends ADR-0089 and ADR-0158)
- **Releases:** web only. The Windows and Mac apps load the deployed site (`PRODUCTION_URL` in
  `apps/desktop/src/config.ts`), so no desktop release is needed.

## Context

In a real test call, asked "what is the latest model OpenAI has released in 2026", the live answer said it
could not say for certain and named GPT-4o, o1/o3 and GPT-4.1. Asked for the latest Claude model, it said
"Claude Opus 4, released in 2025".

The investigation of 12 Dec 2026 found three causes:

- **No search.** The answer path has no web search or retrieval of any kind.
- **No date.** The prompt never says what day it is. The model cannot tell how old its knowledge is, so it cannot date
  what it says.
- **No rule for time-sensitive questions.** The contract says to answer general knowledge confidently and hedge only
  when unsure. For "the newest X" the model is honestly unsure, and nothing told it what a useful answer looks like.

Anthropic lists Claude Haiku 5.5 and Sonnet 5.5 with a reliable knowledge cutoff of June 2026. Even a perfect model
cannot know December 2026 news.

## Decision

The work ships in two steps, each with its own pull request and production deploy.

### Step 0: today's date and a recency rule (every live answer)

1. **Today's date in the tail.** The uncached tail of every `answer`, `chat` and `screenshot` request gets
   `Today's date: <D Month YYYY>`.
   - It uses the server clock in UTC and names the day only (`todayLine()` in `server/prompt.ts`).
   - Screen-only screenshots get it too. A warm-up has no tail, so it never does.
   - The line sits after `<latest>` and before the earlier answer, document parts and question.
   - The rules, session and conversation blocks keep their bytes, so the date never touches the prompt cache.
2. **A locked rule.** `CURRENT_INFO_RULE` is the last line of `LIVE_CONTRACT` (`server/prompts/contract.ts`), so the
   admin's global prompt cannot remove it. For the latest, newest, current or recent things:
   - with a `<web_results>` block, use it and say "as of" its date;
   - without one, give the newest it knows with its month and year ("As of mid-2026, …") and one short clause that
     it may have changed;
   - never claim to be certain what is newest, and never refuse.
3. **The input budget counts the date line.** `server/budget.ts` measures the built prompt, which includes the line.
   `server/aiBudget.ts` adds `TODAY_LINE_MAX_CHARS`.

The rules block changes once. Each call writes one new cache entry after the deploy, and then shares it as before.

### Step 1: live web search for time-sensitive questions

Added by the second pull request. See the section "Step 1" below once it lands.

## Consequences

- An answer about the latest things is dated: "as of" with results, or "as of mid-2026, … it may have changed"
  without them, instead of "I can't say for certain" or a confidently stale name.
- Every answer's tail grows by about 30 characters (about 10 tokens, uncached).
- Gemini and Groq answers get the same prompt, so they get the date and the rule too.
- Released without an evaluation run, at the developer's request: the rubric in `scripts/eval-answers.ts` is out of
  date. The pinned rules-block hash (`prompt-lessons.test.ts`) records this.

## Alternatives considered

- **The date in the cached system block.** Rejected: it would rewrite every call's cache once a day for no benefit.
- **A date and time.** Rejected: the time adds nothing to "latest" questions, and a day is enough.
- **The rule in the end reminder instead of the contract.** Rejected: the contract is where the locked rules live, and
  it is sent once per call (cached) instead of on every request.

## Validation

- `tests/unit/server/prompt-today.test.ts`:
  - the date's words, UTC day boundaries and maximum length;
  - the line is in the uncached tail only, for `answer`, `chat`, `screenshot` and screen-only;
  - it is never in a warm-up;
  - a new day changes the tail only;
  - `CURRENT_INFO_RULE` is the contract's last line and keeps its key phrases;
  - `server/budget.ts` counts the line.
- `tests/unit/server/aiBudget.test.ts`: the budget facts count `TODAY_LINE_MAX_CHARS`.
- `tests/unit/server/prompt-lessons.test.ts`: the pinned rules-block SHA-256 is updated.
