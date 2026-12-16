# ADR-0195: GPT models only for live answers, GPT-6 Luna the default

- **Status:** Accepted (16 Dec 2026, the owner's task: "GPT models only in the picker for all users, with the best
  GPT model as the default")
- **Date:** 2026-12-16
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1, §7.2 (version 4.108.0)
- **Supersedes / superseded by:** amends ADR-0192 (GPT choices for every account, Claude Haiku the default) and
  ADR-0191 (the GPT choices and their 4 s fallback). Keeps ADR-0102 (Gemini only for the rollout's accounts) and
  ADR-0188 (the web search step on Claude Haiku).

## Context

Since ADR-0192, every account could pick GPT-6 Luna or GPT-5.6 Sol, but Claude Haiku stayed the default and Claude
Sonnet stayed in the list. The owner asked for GPT models only, with the best one as the default.

The live OpenAI key lists these candidates: GPT-5.6 Sol, GPT-6 Luna and GPT-6.1 Sol. GPT-6.1 Luna does not exist
for this key. GPT-6.1 Sol refuses reasoning `none`; `low` is the lowest it takes.

## The measurement (16 Dec 2026)

All three candidates ran on production's flag-off path (protocol v1, the route's pipeline and fallback):

- R1–R18 ×2 (`eval:no-context --protocol=v1 --runs=2`, graded by Claude Sonnet);
- the five complex questions ×2, as key presses to a local production build.

| Candidate | Quality failures | First word p50 / p95 | Fell back to Claude Haiku |
|---|---|---|---|
| GPT-6 Luna (none) | **12** | **827 / 1,112 ms** | 0 of 36 |
| GPT-6.1 Sol (low) | 13 | 2,161 / 3,568 ms | 1 of 36 |
| GPT-5.6 Sol (none) | 18 | 1,121 / 1,941 ms | 0 of 36 |

- **Quality failures** are: protocol words or self-talk, empty replies, the wrong role, offers to answer, claims
  about the user's background, an invented card question, or a wrong fact or name.
- **The complex questions** had 0 failures on every model. Every answer is in the owner's untracked investigation
  file (`docs/investigations/2026-12-16-live-default-model.md`).

The rule was:

1. the fewest failures;
2. within one failure of the best, the lowest first-word p50;
3. the default's p50 at most about 3 s.

GPT-6 Luna has the fewest failures and the quickest first word.

## Decision

1. **The live-answer choices are the GPT live models only, while the server has `OPENAI_LIVE_API_KEY`:**
   - GPT-6 Luna (Recommended, the default), GPT-5.6 Sol and GPT-6.1 Sol (`GPT_LIVE_MODELS`);
   - Claude Haiku and Claude Sonnet leave every list (AI preferences, Settings, the overlay's chip and ⋮ Model);
   - Gemini 3.5 Flash Lite stays first for the rollout's accounts only (`KITE_ANSWER_MODELS_USERS`).
2. **Saved choices are mapped when they are read; nothing stored is migrated.** `liveAnswerModel()` in
   `packages/shared` decides it:
   - an offered GPT model stays itself, and so does the rollout's Gemini model for the rollout's accounts;
   - anything else is GPT-6 Luna (`GPT_LIVE_DEFAULT`): no model, Claude Haiku (`fast`), Claude Sonnet (`smart`),
     Groq, or a retired model.

   The server (`allowedModel()`) and the page (`chosenModel()`: the overlay chip, AI preferences, Settings) use the
   same function. The admin's Sonnet and Groq switches are no longer read for live answers.
3. **Without the key, everything is Claude Haiku:** the lists show Claude Haiku only (Gemini for the rollout), and
   no GPT row appears.
4. **Claude Haiku stays hidden in three places:**
   - the web search step (ADR-0188);
   - the moment classifier (ADR-0194);
   - the fallback when a GPT model sends no first text in time.
5. **Fallback wait per model (`GPT_LIVE_SETTINGS.firstTokenMs`):**
   - **4 s (`FIRST_TOKEN_MS`) for GPT-6 Luna and GPT-5.6 Sol.** Their slowest measured first words were 1.1 s and
     2.2 s.
   - **8 s (`SLOW_GPT_FIRST_TOKEN_MS`) for GPT-6.1 Sol.** Its p95 is 3.6 s, near 4 s, and 1 of 36 runs fell back.
     8 s is about twice its p95.
6. **Ask AI keeps its Claude model.** Screenshots and warm-ups follow the chosen GPT model, as in ADR-0191.

## Consequences

- **Every account's live answers now come from OpenAI by default.** Claude Haiku answers only:
  - as the fallback;
  - for a Gemini error;
  - while the key is missing.
- **Spend moves from the Claude Console to OpenAI** for live answers. Notes, Ask AI, the web search step, the
  classifier and the evaluations' grader stay on Claude.
- **No byte changes for the paths that remain.** The flag-off GPT request bytes and the no-key Claude Haiku bytes
  equal main's (`answer.protocol-off-models.route.test.ts`). A request that names no model now sends exactly GPT-6
  Luna's bytes.
- **Nothing here is in the desktop bundle.** The apps load the deployed site.

## Rollback

- **Remove `OPENAI_LIVE_API_KEY` from Production and redeploy.** Every live answer is then Claude Haiku, and the
  lists show Claude Haiku only.
- **Or roll back the deployment** (`vercel rollback`).
