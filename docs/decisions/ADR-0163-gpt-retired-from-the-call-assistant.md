# ADR-0163: The GPT models are retired from the call assistant

- **Status:** Accepted (2 Dec 2026, the developer's brief "Compass", part 0)
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5, §6, §7.2, §10.1 (version 4.86.0)
- **Supersedes / superseded by:** supersedes the OpenAI part of ADR-0099 (GPT-5.6 Luna and Terra as answer models, their warm-up, cache key and priority measurement) and ADR-0102 (GPT for every account), and ADR-0104's GPT warm-up limit. The Gemini part of ADR-0099 is unchanged.

## Context

Compass, a second AI that follows the conversation, uses OpenAI with the key already on the server. The developer wants it to share nothing with the answers: not the provider, not the key, not the counter. Until now the answers could also use that key (GPT-5.6 Luna and Terra, offered to every account).

## Decision

1. **Retired like Gemini 3.6 Flash** (ADR-0104): `gpt-luna` and `gpt-terra` join `RETIRED_ANSWER_MODELS`. No list, chip or menu shows them. A session or default set to one moves to Claude Haiku (`retireModels.ts`), and the server answers a request for one with Claude Haiku. A stored choice or answer is named Claude Haiku.
2. **`offeredModel()` maps retired models** as well as hidden ones, so a call's first answers ask for Claude Haiku before the stored choice has moved.
3. **No answer path can call OpenAI.** `server/openai.ts`, `getOpenAIEnv()`, the route's OpenAI branches (answers, voice questions, screenshots, warm-ups), the OpenAI admin switch and its Usage column are removed. `/api/models` says nothing about OpenAI. A unit test reads the source and fails when the key's name or OpenAI's address appears outside `src/server/compass/`, or when answer code imports from there.
4. **Measurements too:** the latency page and the evaluation scripts no longer take a GPT model, so no script reads the key.
5. **Kept readable:** the ids in `ANSWER_MODELS` (stored and synced sessions, imports), the request fields `callId` and `serviceTier` (accepted, read by nothing), `providerOf()`, and the column `usage_day.openai_requests` with its old counts. The stored switch `openai_model_enabled` is no longer read.
6. `KITE_MODEL_OPENAI_FAST` and `KITE_MODEL_OPENAI_SMART` are no longer read and can be removed from Vercel.

In the same change: the lines handed to the notes at End keep the other side's voices (`handOffLines()`), as the saved lines already did, so notes written right after a call name the speakers.

## Consequences

- People on GPT get Claude Haiku from their next answer, without doing anything. Haiku was the quickest, cheapest and best-scoring choice in the 18 Nov 2026 measurement (ADR-0104).
- A window opened before the deployment may still show GPT rows until it reloads; picking one answers with Claude Haiku.
- The OpenAI key, its credit and its limits are Compass's alone.

## Alternatives considered

- **Turn the admin switch off.** Leaves the code and the key readable by the answers, and the rows on screen.
- **Remove the ids.** Stored and synced sessions, and exported files, would no longer read.

## Validation

- Unit: `retireModels.test.ts`, `modelChoices.test.ts`, `modelAccess.test.ts` (browser and server), `models.route.test.ts`, `answer.providers.route.test.ts` (a GPT request in every mode is answered by Claude Haiku and no request leaves for OpenAI), `openaiKey.test.ts`, `env.test.ts`, `warm.test.ts`, `latency.test.ts`, `ModelChoice.test.tsx`, `afterCall.test.ts` (`handOffLines()`).
- No paid check: no prompt, and no model an account still uses, changed.
