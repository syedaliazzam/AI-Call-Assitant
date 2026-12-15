# ADR-0191: GPT models as live-answer choices for the rollout's accounts

- **Status:** Accepted (15 Dec 2026, on the owner's rollout decision: two of the five measured choices, GPT-6 Luna and GPT-5.6 Sol with reasoning `none`, for the accounts in `KITE_ANSWER_MODELS_USERS` only; the default model is unchanged)
- **Date:** 2026-12-15
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1, §7.2, §10.1 (version 4.105.0)
- **Supersedes / superseded by:** amends ADR-0163 point 3 ("No answer path can call OpenAI"): live answers may call OpenAI again, but only with their own key and only for the accounts in `KITE_ANSWER_MODELS_USERS`. Everything else in ADR-0163 stands: `gpt-luna` and `gpt-terra` stay retired, and Compass's key, code and model are untouched. Follows ADR-0099's pattern (Gemini rollout, Claude Haiku fallback). Point 2 amended by ADR-0192 (16 Dec 2026): the choices are offered to every account while `OPENAI_LIVE_API_KEY` is set.

## Context

The team asked to try OpenAI's current GPT models for live answers, next to Claude Haiku 5.5 (the default) and Claude Sonnet 5.5, and to measure rate limits, latency and answer quality before anyone decides on offering them. The owner created a separate OpenAI project with its own key (`OPENAI_LIVE_API_KEY`), so live answers share nothing with Compass (ADR-0163): not the key, not the limits, not the spend.

On 15 Dec 2026 the key could use, among others, `gpt-5.6-luna/sol/terra`, `gpt-6-luna`, `gpt-6.1-sol`, `gpt-6.2-sol` and `gpt-6.3-astra` (released 11 Dec 2026). GPT-6 Luna and GPT-5.6 Sol accept reasoning `none`, `low`, `medium`, `high`, `xhigh`. GPT-6.1 Sol, GPT-6.2 Sol and GPT-6.3 Astra start at `low` (`none` returns HTTP 400). None accepts `minimal`.

## Decision

1. **Two new stored choices** (`GptLiveModel` in `packages/shared/src/api.ts`), each one exact model and one reasoning setting (`GPT_LIVE_SETTINGS` in `apps/web/src/server/openaiLive.ts`):

   | Stored value | Shown as | Model | Reasoning |
   |---|---|---|---|
   | `gpt-6-luna` | GPT-6 Luna | `gpt-6-luna` | none (lowest) |
   | `gpt-5.6-sol` | GPT-5.6 Sol | `gpt-5.6-sol` | none (lowest) |

   Three more were integrated and measured, then left out on the owner's decision (15 Dec 2026): GPT-6 Luna with reasoning `low`, GPT-6.1 Sol (`low`) and GPT-6.3 Astra (`low`). They were slower to the first word (GPT-6.1 Sol and Astra often past 3 s) and their answers were no better; Astra also costs about 50 times Claude Haiku per answer. Their ids were never deployed, so no stored session holds them, and a request naming one is refused (HTTP 400).

   The model ids are fixed in code, not read from environment variables as the Claude and Gemini ids are. This is a deliberate exception to CLAUDE.md's "model names come from environment variables": each stored choice names one measured model and setting, so a stored answer or measurement always says what really answered. A different model gets a new choice.

2. **Who gets them:** only the accounts in `KITE_ANSWER_MODELS_USERS` (the same list as Gemini), and only while the server has `OPENAI_LIVE_API_KEY`. `getGptLiveEnabled()` (`server/modelAccess.ts`) reads no database setting, and there is no admin switch: taking an account off the list, or removing the key, turns them off. Everyone else's model list, `/api/models` response and answers are byte for byte what they were. `/api/models` adds `gptLive` only for the rollout's accounts. It uses a new field name, so a page from before ADR-0163 (which read `openai`) never shows the retired rows. A request for one of these choices from an account that may not use them is answered by Claude Haiku (`allowedModel()`), as for Gemini.

3. **The provider** (`server/openaiLive.ts`, plain `fetch` with the shared SSE reader, no new dependency) streams OpenAI's Chat Completions API. It sends the prompt `buildPrompt()` makes for Claude, turned into OpenAI messages with no word added, removed or reworded: the system blocks joined in order, each message's blocks joined, and screenshots as image parts. The web search step is unchanged: Claude (the fast model) looks the question up first in a separate request, and its results reach the GPT prompt exactly as they reach Claude's. The request settings are:
   - `store: false`;
   - streaming with usage on the last chunk;
   - `prompt_cache_key`: a SHA-256 of the account id (32 hex characters, never the id itself), the same for warm-ups and answers. Answers carry no call id, so the call cannot be the key.

   The same contract guards (`server/answer-meta.ts`: hidden line, tolerant start, empty-reply retry) apply to every provider. The hidden-line protocol is unchanged.

4. **Fallback:** when OpenAI fails or sends no text within `FIRST_TOKEN_MS` (4 s, as for Gemini and Groq), Claude Haiku answers the same request, and the fallback is recorded. The wait starts when the reply starts: for a looked-up question that is after the web search (`withFreshFacts()` builds the reply only once the search is done), so the 4 s measure OpenAI alone. The measurement ran with an 8 s wait for the `low` settings. Measured on the server from the reply's start, the two `none` choices sent their first text within 3.6 s on all 35 presses (table below), so 4 s would have moved none of them to Haiku. Vercel's servers are closer to OpenAI than the laptop that measured, so production should be faster.

5. **Warm-up:** a call's warm-up warms the GPT choice (16 output tokens, as ADR-0104 found OpenAI refuses 1) together with Claude Haiku.

6. **Logs and counts:** the `answer: done` line keeps ids, timings and token counts only. For a GPT answer it also has `reasoningTokens` (already inside `usage.output_tokens`), and cached tokens appear as `usage.cache_read_input_tokens`. A GPT answer counts towards the daily limit and in `usage_day.openai_requests`.

7. **Compass stays separate:** `openaiKey.test.ts` now checks that Compass's key is named only in `src/server/compass/`, that the live key is read only in `src/server/env.ts`, that OpenAI's address appears only in Compass and `openaiLive.ts`, and that neither imports the other. No Compass file changed.

## Measurements (15 Dec 2026)

Laptop: Intel Core i5-8350U, Windows 11 Pro, Node 24.21.0, in Pakistan. Requests went to a local production build (`next start`) of this branch on the production database, signed in as a disposable test account in the rollout. That account was deleted afterwards with `delete-test-accounts --prod`. Session: an invented interview, with the default style (headline and bullets, Balanced, simple). The questions:

1. Design a RAG system over 50,000 support tickets.
2. LLM evaluation and monitoring in production.
3. The trade-offs of self-hosting data ingestion.
4. Streaming, cancellation, errors and partial output in a Next.js chat UI.
5. The latest OpenAI model (runs the web search).

Each question was sent 3 times per model as a press from the other side, after a call-start warm-up. "First word" is the time from sending the request to the first shown text.

| Model (reasoning) | First word p50 / max | Without Q5 p50 / max | Q5 p50 | Total p50 / max | Words p50 | Cached tokens p50 | $ per answer |
|---|---|---|---|---|---|---|---|
| Claude Haiku 5.5 | 1,327 / 4,931 ms | 1,222 / 1,734 ms | 4,505 ms | 2,301 / 5,470 ms | 89 | 7,211 | 0.0003 |
| Claude Sonnet 5.5 | 1,749 / 4,916 ms | 1,583 / 2,741 ms | 4,518 ms | 3,573 / 5,725 ms | 109 | 7,211 | 0.0069 |
| GPT-6 Luna (none) | 1,702 / 6,587 ms | 1,647 / 2,095 ms | 5,885 ms | 2,774 / 6,907 ms | 92 | 6,288 | 0.0002 |
| GPT-6 Luna (low) | 2,535 / 7,343 ms | 2,224 / 3,440 ms | 6,275 ms | 4,200 / 8,178 ms | 86 | 6,274 | 0.0002 |
| GPT-5.6 Sol (none) | 1,974 / 5,771 ms | 1,910 / 2,504 ms | 5,597 ms | 3,734 / 6,477 ms | 79 | 6,274 | 0.0071 |
| GPT-6.1 Sol (low) | 4,006 / 7,681 ms | 3,900 / 5,318 ms | 7,389 ms | 7,911 / 10,165 ms | 94 | 6,274 | 0.0038 |
| GPT-6.3 Astra (low) | 3,198 / 7,875 ms | 2,802 / 5,745 ms | 7,291 ms | 5,100 / 9,109 ms | 80 | 6,274 | 0.0144 |

Time to the first text on the server, from the reply's start (after the web search when there was one; the `answer: done` line's `toFirstText` minus the search's `ms`), the presses above:

| Model (reasoning) | p50 | Max | Over 3 s | Over 4 s |
|---|---|---|---|---|
| Claude Haiku 5.5 | 1,323 ms | 1,827 ms | 0 / 15 | 0 / 15 |
| Claude Sonnet 5.5 | 1,546 ms | 2,737 ms | 0 / 15 | 0 / 15 |
| GPT-6 Luna (none) | 1,775 ms | 3,589 ms (a looked-up question) | 1 / 20 | 0 / 20 |
| GPT-6 Luna (low) | 2,530 ms | 4,134 ms | 4 / 15 | 1 / 15 |
| GPT-5.6 Sol (none) | 1,920 ms | 2,522 ms | 0 / 15 | 0 / 15 |
| GPT-6.1 Sol (low) | 3,958 ms | 5,313 ms | 14 / 15 | 7 / 15 |
| GPT-6.3 Astra (low) | 3,089 ms | 5,739 ms | 8 / 15 | 5 / 15 |

(GPT-6 Luna has 5 more presses: the first smoke check, same questions.)

Prices used ($ per million tokens: input / cached input / output): Haiku 0.10 / 0.01 / 0.50 and Sonnet 2 / 0.20 / 10 (`scripts/lib/spend.ts`); GPT-6 Luna 0.10 / 0.01 / 0.50, GPT-5.6 Sol 4 / 0.40 / 20, GPT-6.1 Sol 2 / 0.20 / 10 and GPT-6.3 Astra 8 / 0.80 / 40 (list prices published on 15 Dec 2026). The costs exclude the web search.

- **Fallbacks, retries, empty replies, errors:** 0 for every model (105 answers). The web search ran on all 21 Q5 presses.
- **Shown text:** no protocol words, hidden-line text or self-talk in any answer. The GPT models wrote no "Note:" tips. Claude Haiku ended 5 of its 15 answers with a tip "Note:" line, and Claude Sonnet 2, both of which advised what else to say ("mention re-indexing if they ask"). The contract forbids both.
- **Q5 facts (checked on the live web the same day):** every model named GPT-6.3 Astra, released 11 Dec 2026, with native audio and video, persistent mode, unchanged $8 / $40 pricing, and the API served 25% faster. All of these match OpenAI's post and the press coverage. One GPT-6 Luna (none) answer named a source as "community.openai.org" (the site is .com). The claim that Codex "follows project conventions" (three GPT answers) was not found in the sources checked.
- **Rate limits** (`x-ratelimit-*` headers, OPENAI_LIVE_API_KEY): 5,000 requests per minute for every model; 2,000,000 tokens per minute for GPT-6 Luna, 1,000,000 for GPT-5.6 Sol, GPT-6.1 Sol and GPT-6.3 Astra. A burst of 10 concurrent requests per model (1,828 prompt tokens each) returned 10 × 200, with no 429 and no `retry-after`. A live press sends about 5,500 to 7,500 input tokens and returns 150 to 300 output tokens. So 1M tokens per minute is about 130 to 160 presses a minute per model, and 2M about twice that. The token limit binds long before the request limit.

## Consequences

- The rollout's accounts can try two GPT choices in every list (wizard, Settings, the overlay's chip and ⋮ menu); everyone else sees no change.
- GPT-6 Luna (none) is as fast as Claude Sonnet and costs as little as Claude Haiku. GPT-5.6 Sol is close to Sonnet in speed and cost.
- A second OpenAI key is on the server (`OPENAI_LIVE_API_KEY`, which the owner sets in Production; the choices stay off until it is there). Adding accounts to `KITE_ANSWER_MODELS_USERS` is the owner's step.
- To turn the GPT choices off: remove `OPENAI_LIVE_API_KEY` (or the account from `KITE_ANSWER_MODELS_USERS`) and redeploy. A session set to a GPT choice is then answered by Claude Haiku.
- The GPT answers wrote code names in backticks in Q4. The card shows them as inline code, which Claude's answers do not have.

## Alternatives considered

- **Un-retire `gpt-luna` / `gpt-terra`:** sessions moved off them in ADR-0163 would silently come back to a different model; new ids keep stored values honest.
- **Use Compass's key:** rejected by ADR-0163 (shared limits and spend); the owner made a separate project.
- **An admin switch in Admin → Usage (as Gemini has):** more UI for a measurement-stage rollout; the list and the key already turn it off.
- **Keep the 8 s first-token wait used for the measurement:** needed only for the `low` settings, which are left out; with `none` it would only let a stuck request hold a press twice as long before Haiku answers.
- **Offer all five measured choices:** the `low` ones are slower to the first word with no better answers, and Astra is the most expensive.
- **Model ids from environment variables:** would let a stored "GPT-6.3 Astra" answer come from another model without anyone seeing it.

## Validation

- Unit (mocked SDK and fetch, no network): `answer.gptLive.route.test.ts` (with the list or the key off, a GPT request in every mode gets exactly the prompt bytes a Haiku request gets, is answered by Haiku, is counted as before and sends nothing to OpenAI; on: OpenAI gets Claude's prompt text, the choice's model and reasoning, `store: false`, a hashed cache key, and the log has counts only; fallback; warm-up; Ask AI; retired ids; the three left-out ids are refused), `openaiLive.test.ts`, `openaiKey.test.ts`, `modelAccess.test.ts` (server and browser), `models.route.test.ts` (an account outside the rollout gets the same response bytes), `env.test.ts`, `modelChoices.test.ts`, `ModelChoice.test.tsx`.
- Paid measurement as above (about $1.22 in all, OpenAI and Anthropic, searches included). No evaluation suite was run: no prompt or contract text changed, and the default model is unchanged. The evaluation scripts take no GPT model since ADR-0163. Before offering one to everyone, give them a GPT option and run the `answers` group against Claude Haiku the same day.
