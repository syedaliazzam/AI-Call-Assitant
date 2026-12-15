# ADR-0192: The GPT live choices for every account

- **Status:** Accepted (16 Dec 2026, the owner's decision)
- **Date:** 2026-12-16
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1, §7.2, §10.1 (version 4.106.0)
- **Supersedes / superseded by:** amends ADR-0191 point 2 ("Who gets them"): the GPT live choices are no longer limited to the accounts in `KITE_ANSWER_MODELS_USERS`. Everything else in ADR-0191 stands: the two choices (GPT-6 Luna and GPT-5.6 Sol, reasoning `none`), the same prompt bytes, the web search on Claude, the 4 s Claude Haiku fallback, the contract guards, the logs and the separate key. `KITE_ANSWER_MODELS_USERS` limits Gemini only again (ADR-0099, ADR-0102). Compass is untouched.

## Context

ADR-0191 offered GPT-6 Luna and GPT-5.6 Sol (both reasoning `none`) to the rollout list only. On production (16 Dec 2026) both answered 6 of 6 presses themselves, with no fallback, empty reply, retry or protocol text, and first words under 2 s outside the search question. The owner wants them offered to every account as an opt-in choice, while Claude Haiku stays the default.

## Decision

1. **Who gets them:** every signed-in account, whenever the server has `OPENAI_LIVE_API_KEY`. `getGptLiveEnabled()` (`server/modelAccess.ts`) now reads the key only: no account check, no database read, no admin switch, and no new environment variable.
2. **The kill switch is the key.** Without `OPENAI_LIVE_API_KEY`, nobody is offered them, and a request for one is answered by Claude Haiku (`allowedModel()`), as before.
3. **What the picker shows matches what the server allows:**
   - `GET /api/models` sends `gptLive` to every account: true exactly when the answer route would use GPT.
   - The lists (wizard, Settings, the overlay's chip and ⋮ menu) show the two GPT rows after Claude Sonnet only while `gptLive` is true. Without it they are left out, not shown disabled, and they also stay out until the server has answered.
   - The live page sends `gptAllowed` to the overlay for every account.
4. **Unchanged:**
   - **The default:** a session or request that names no model is answered by Claude Haiku, which stays first and "Recommended".
   - **Gemini:** still needs the account in `KITE_ANSWER_MODELS_USERS`, its key and the admin's switch.
   - **Prompt and contract:** no prompt or contract text changed.

## Consequences

- Every account can pick GPT-6 Luna or GPT-5.6 Sol for live answers; nobody is moved to them. Ask AI and the notes keep their Claude models.
- **OpenAI spend now follows everyone's choices.** GPT-5.6 Sol costs about the same per answer as Claude Sonnet ($0.007), and GPT-6 Luna about the same as Claude Haiku. A GPT answer still counts towards the account's daily limit and in `usage_day.openai_requests`.
- **Turning GPT off for everyone:** remove `OPENAI_LIVE_API_KEY` from Vercel Production and redeploy. Sessions set to a GPT choice are then answered by Claude Haiku, and the GPT rows disappear from the lists.
  - A session still set to one keeps its chip name until it is changed.
- **Rate limits:** 5,000 requests per minute, and 2M tokens per minute (GPT-6 Luna) or 1M (GPT-5.6 Sol), per ADR-0191. That is about 130 to 300 presses a minute per model, far above the team's use.

## Alternatives considered

- **Keep the rollout list for GPT:** the owner wants it for everyone; the list stays Gemini's.
- **Show the GPT rows disabled when the key is off (as Gemini's switch does):** every account would see two rows it can never pick while GPT is switched off. Leaving them out is clearer, and matches "offered only while the key is set".
- **A new environment variable or an admin switch:** not needed; the key is already a single switch, and the owner asked for no new variable.

## Validation

- Unit (mocked SDK and fetch):
  - `answer.gptLive.route.test.ts`: an account outside the rollout list, or with no list, is answered by OpenAI. Without the key, every account, rollout included, gets Claude Haiku with exactly the prompt bytes a Haiku request gets. A request with no model stays Claude Haiku's.
  - `models.route.test.ts`: `gptLive` for an account outside the rollout, with no Gemini switch read; `gptLive: false` for everyone without the key.
  - `modelAccess.test.ts` (server): the key alone decides, and the list still decides Gemini.
  - `modelChoices.test.ts`, `ModelChoice.test.tsx`, `modelAccess.test.ts` (browser): the GPT rows in every list only with `gptLive`, Claude Haiku the only "Recommended", and Gemini only for the rollout.
- Production check after the deploy: one test account on no list, its `/api/models` response, one press on each GPT choice, a search press, and a press with no model (Claude Haiku).
