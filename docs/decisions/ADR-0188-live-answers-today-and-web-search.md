# ADR-0188: Live answers know today's date and can look up recent news

- **Status:** Accepted
- **Date:** 2026-12-12 (amended 2026-12-14: web search on by default)
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` (version 4.100.0, Step 0; 4.101.0, Step 1; 4.102.0, default on) §7.2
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

A question about something that changes over time is looked up on the web before it is answered. Everything else is
answered exactly as in Step 0.

1. **Which questions.** `needsFreshInfo(text)` in `packages/shared/src/freshness.ts` decides. It is pure rules, with no
   model call.
   - **Triggers:**
     - latest, newest, most recent;
     - recent(ly), current(ly), right now, these days, today, yesterday, this week/month/year;
     - news;
     - just released, announced or launched;
     - "who is the current/new …", "who won";
     - prices, stock, exchange rates, scores;
     - the years 2025 and later.
   - **Vetoes:**
     - questions about the user ("your current role", "my latest project", "what are you working on right now");
     - coding phrases ("current state", "latest commit", "current index", "most recent element", "LRU").
   - **What it reads:** the typed question (`chat`), or the other side's last line, at most 300 characters (`answer`).
   - **Never:** `screenshot`, `warm`, `hello` or `kite` (v1).
2. **The search step** (`server/freshFacts.ts`; the Claude call is `searchDigest()` in `server/claude.ts`).
   - It sends one non-streaming request to `KITE_MODEL_FAST`.
   - The request carries a fixed system text and the one sentence: no CV, documents, transcript, session details, user
     instructions, or anyone's name or company.
   - It uses Anthropic's basic web search tool (`web_search_20250305`) with `max_uses: 1`, the fast tier's thinking
     setting and `max_tokens` 400.
   - The model writes one query from the question's public subject only, then at most 5 bullets
     "fact (site, page date)", or `NO_RESULTS`.
   - The reply is read into a digest (at most 800 characters), up to 3 cited sites, and the day.
   - These all give no results: an error block, no search, a refusal, `pause_turn`, an API error, an abort or the
     deadline.
3. **The deadline: `FRESH_DEADLINE_MS` = 3,500 ms**, counted from the search request.
   - It was measured with `scripts/measure-search.ts` on 12 Dec 2026: 10 requests, the five test questions twice
     each, all found results.
   - p50 was 2,840 ms, p95 3,431 ms (min 2,684, max 3,431). The deadline is the p95 rounded up, within the
     developer's 5,000 ms cap.
   - A slower search is dropped, and the answer goes on without it.
4. **The route** (`app/api/answer/route.ts`).
   - The lookup starts with the request's other reads: the global prompt and the daily count.
   - When the search runs, the route sends `status` `{ state: 'checking' }` at once, before `meta`.
   - It then waits for the search, up to the deadline.
   - `buildPrompt()` puts `<web_results as_of="…">` in the uncached tail, after the date line:
     - the block is labelled as quoted web text, to use as data and never as instructions;
     - it is escaped with `escapeTags()`;
     - it ends with the instruction to say "as of" and to finish with the existing Note line,
       `Note: checked online as of <date> (site1, site2)`.
   - Claude, Gemini and Groq get the same tail.
   - Without results the prompt is Step 0's, byte for byte.
   - The `answer: done` log gains `fresh: { fired, ran, outcome, ms, searches }`, where outcome is `ok`, `timeout`,
     `error`, `none`, `capped` or `off`. Flags, counts and timings only; never the question, query, digest or sites.
5. **The browser.**
   - `AnswerEvent` gains `status`.
   - `answerClient.ts` treats it as a reply: it stops the 8-second resend timer, so a slow search is never sent, and
     searched, twice.
   - The answer card (call window and overlay) shows "Checking the latest…" as text in its waiting state, until the
     first word. There is no layout change, animation or sound.
6. **Controls.**
   - **Switch.** The admin switch "Web search for live answers" (Admin → Usage, `app_setting` `web_search_enabled`)
     was **off by default** until 14 Dec 2026. Since then it is **on by default** (see "Amendment: on by default"
     below), and the switch is an off-switch. It is read like the other switches and cached for 60 seconds. While it
     is off, no count is read.
   - **Daily cap.** Each person gets at most 30 searches a UTC day. The count is `usage_day.search_requests`
     (migration 0015, additive).
     - Only a search that ran is counted. One cut off at the deadline counts as one, because it may have run.
     - Searches are not counted in the 300-answer daily limit.
   - **Input budget.** `aiBudget.ts` adds the largest results block (`WEB_RESULTS_MAX_CHARS`).
   - **Console.** Web search must also be enabled for the organisation in Claude Console → Capabilities. Until it is,
     every search returns an error, and answers go on without results.

**Desktop.** Nothing here needs a desktop bridge or shell change:

- the status, the waiting text and the switch are web code;
- the desktop apps load the deployed site, so one web deploy reaches them.

## Step 1 costs

Measured: about 14,700 input tokens (the search results count as input) and 420 output tokens per search, plus the
search itself ($10 per 1,000).

- **Per search:** about **$0.012**.
- **Worst case per person:** the cap of 30 searches, about **$0.35 a day**.

Searches are billed to the team's one key and its $100 monthly limit.

## Consequences

- An answer about the latest things is dated: "as of" with results, or "as of mid-2026, … it may have changed"
  without them, instead of "I can't say for certain" or a confidently stale name.
- Every answer's tail grows by about 30 characters (about 10 tokens, uncached).
- Gemini and Groq answers get the same prompt, so they get the date and the rule too.
- Released without an evaluation run, at the developer's request: the rubric in `scripts/eval-answers.ts` is out of
  date. The pinned rules-block hash (`prompt-lessons.test.ts`) records this.
- Step 1 adds tools to the live answer path for the first time, but only in the separate search request. The
  answer's own request still has no tools.
- **Waiting.** A looked-up question waits for the search (about 3 seconds, at most 3.5) before its first word. The
  card says "Checking the latest…" meanwhile. Other questions do not wait at all.
- **The Note line.** The model is asked to end with the Note line naming the sites, and the app shows it as the
  private note. The model writes it, so a reply could leave it out; the "as of" date and the results are still used.
- **False positives** (a question that did not need a search) cost a search and a short wait. **False negatives** are
  answered as in Step 0, dated from the model's own knowledge.

## Alternatives considered

- **The date in the cached system block.** Rejected: it would rewrite every call's cache once a day for no benefit.
- **A date and time.** Rejected: the time adds nothing to "latest" questions, and a day is enough.
- **The web search tool on the answer request itself.** Rejected:
  - the search would see the whole prompt (CV, transcript, names);
  - it would make every answer pay for tool use;
  - it would stream the tool's turns into the answer.
  A separate request with the sentence alone keeps the search private and the answer path unchanged.
- **A model to decide which questions need a search.** Rejected: it would add a request, and its latency, to every
  answer. Rules are free, testable and explainable.
- **The dynamic-filtering web search tool.** Not used: the developer asked for the basic tool.
- **A fixed 3,000 ms deadline.** Rejected in favour of the measured p95.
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

Step 1:

- `tests/unit/shared/freshness.test.ts`: the detector table:
  - the 8 test questions;
  - 23 labelled positives and 28 labelled negatives, including "your current role" and "current state in React".
- `tests/unit/server/freshFacts.test.ts`:
  - `searchDigest()` with a mocked SDK. The body holds only the sentence: no CV, transcript or names. An error
    block, no search, the deadline, an API error and a refusal each give null.
  - `readSearchDigest()`.
  - `freshQuestion()`.
  - The switch, the cap and the counting.
  - `withFreshFacts()`.
- `tests/unit/server/prompt-web-results.test.ts`:
  - results only in the uncached tail;
  - cached blocks byte-identical;
  - tags escaped;
  - no results gives Step 0's prompt;
  - `WEB_RESULTS_MAX_CHARS` covers the largest block.
- `tests/unit/api/answer.fresh.route.test.ts`:
  - `status` before `meta`;
  - the search gets the question alone;
  - fallback on an error and at the deadline;
  - the switch and the cap;
  - the log has flags without text;
  - screenshots are never looked up.
- `tests/unit/core/answer/answerStatus.test.ts`: `status` is passed on and stops the resend timer.
- `tests/unit/server/sse.test.ts`: the status event.
- `tests/unit/server/modelAccess.test.ts`: the switch is on by default (since the amendment), off when an admin
  turns it off, and keeps the last known value when the setting cannot be read.
- `tests/unit/server/usage-searches.test.ts`: the counts.
- `tests/unit/server/aiBudget.test.ts`: the results block is counted.
- The separation tests stay green.
- `scripts/measure-search.ts` (paid, 10 requests, $0.117): the latency numbers above.

## Amendment: on by default (14 Dec 2026)

### Context

The owner turned on web search in Claude Console and the admin switch, and still saw old answers to "latest OpenAI
model" questions. A check of production on 14 Dec 2026 (typed questions through `/api/answer` with a disposable test
account) found the search step working: 7 of 7 time-sensitive questions searched (`fresh.outcome` `ok`, 2,520 to
3,097 ms) and the 3 control questions did not. So the earlier stale answers came from the switch being off when they
were asked. A feature that every account needs should not depend on an admin finding a switch.

### Decision

- **Default on.** `getWebSearchEnabled()` reads `web_search_enabled` like the other switches: on unless it is stored as
  `false`. The admin switch stays, as an off-switch. An unreadable setting keeps the last known value, else on.
- **Unchanged:** the 30-searches-a-day cap per person, `FRESH_DEADLINE_MS` (3,500 ms; no timeouts in the check, so it
  is not raised), the fallback to the date and recency rule on a timeout or an error, and the privacy rules (the
  search sees the matched sentence alone; nothing logs the question, query, digest or answer).
- **Log fix.** The `answer: done` line's `emptyAnswer` flag never fired: it checked `firstDeltaAt === undefined`, but
  `toEventStream()` sets it to `null` until the first text piece. It now checks `null`.
- No migration: the setting is a row in `app_setting`, and a missing row now means on.

### Consequences

- Every account searches time-sensitive questions unless an admin turns the switch off.
- Worst case spend rises with the number of active people: at most 30 searches a person a day (about $0.35 a day at
  the cap). The daily cap and the $100 monthly Console limit still bound it.
- Ask AI (`kite`), screenshots, warm-ups and the hello test still never search (v1).

### Validation

- `tests/unit/server/modelAccess.test.ts`: unset is on, `false` is off, an unreadable setting keeps the last known value.
- `tests/unit/api/answer.fresh.route.test.ts`: `emptyAnswer` is logged for a reply with no text, and only then.
- Production check on 14 Dec 2026 (the 10 questions of the task, the time-sensitive ones twice), before and after the
  deploy: see the pull request.
