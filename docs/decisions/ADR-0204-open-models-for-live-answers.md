# ADR-0204: open models for live answers (Kimi, DeepSeek and Qwen offered for live testing)

- **Status:** Accepted (29 Dec 2026), on the owner's decision to offer Kimi and DeepSeek for testing on live calls
  although neither passed the gate below. Amended the same day: Qwen is offered too, through OpenRouter.
- **Date:** 2026-12-29
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1, §7.2 (versions 4.119.0 and 4.120.0)
- **Supersedes / superseded by:** none. The default model (GPT-6 Luna), the GPT line-up (ADR-0195), saved choices and
  the Claude Haiku fallback are unchanged. Compass and the desktop app are not touched.

## Context

The owner asked for three open models next to the GPT models in the live-answer picker, for a few accounts first:

| Choice | Provider | Model id |
|---|---|---|
| Kimi K3.1 Pro | OpenRouter | `moonshotai/kimi-k3.1-pro` |
| DeepSeek V4.1 Flash | OpenRouter | `deepseek/deepseek-v4.1-flash-1214` |
| Qwen4 35B | OpenRouter (first planned: Alibaba Model Studio, Singapore) | `qwen/qwen4-35b-a3b` |

A model may be offered only if its first word is at most 2.0 s (p50) and 4 s (p95), it shows no private or protocol
text, no empty replies and no invented facts on garbled speech, and it is no worse than the default model on the
other counts.

## Decision

1. **One module, `src/server/openModels.ts`,** streams these models through the same prompt, protocol v2 pipeline and
   4-second fallback to Claude Haiku as the GPT models. No new dependency.
2. **Each model has an `offered` switch in that module.** A model is listed and may answer only when it is offered,
   its provider's key is set, and the account is in `KITE_OPEN_MODELS_USERS` (unset: no one). The server checks all
   three on every request.
3. **OpenRouter routing is fixed in code:** `data_collection: "deny"`, `zdr: true`, `require_parameters: true`,
   `sort: "latency"`. If no host meets it the request fails and Claude Haiku answers.
4. **Kimi K3.1 Pro and DeepSeek V4.1 Flash are offered.** The measurements below were set aside as a
   condition by the owner on 29 Dec 2026, who also chose `KITE_OPEN_MODELS_USERS="*"` (every account).
5. **Kimi uses low reasoning, not "none",** because "none" leaked its reasoning into answers, and has 8 s to send its
   first word, as GPT-6.1 Sol has. DeepSeek uses "none" and 4 s.
6. **When Claude Haiku answers instead,** the server's warning names the chosen model, the one that answered and the
   reason. It holds no call content.
7. **Qwen4 35B is offered through OpenRouter (amendment, 29 Dec 2026),** because the Alibaba account could not be
   activated. Same key, accounts and privacy routing as the other two; thinking off; 4 s to its first word. Its list
   price is $0.02 per million input tokens and $0.15 per million output tokens; the zero-retention hosts charge from
   that to $0.12 and $0.72. The owner asked for no evaluation, so it was **not** measured against the gate: one small
   call showed 0 reasoning tokens and a clean reply. The Alibaba path stays in the code, used by no model.

## Measurements (28 Dec 2026, this laptop to the providers, invented cases, no fallback)

Script: `apps/web/scripts/measure-open-models.ts`. Replies were read by hand under shuffled labels.

Speed (5 hard questions × 3 runs):

| Model | First word p50 / p95 | Whole answer p50 / p95 | Speed gate |
|---|---|---|---|
| GPT-6 Luna (control) | 938 / 2,144 ms | 2,005 / 3,199 ms | (control) |
| Kimi K3.1 Pro, reasoning off | 1,091 / 2,099 ms | 3,211 / 8,429 ms | passed |
| Kimi K3.1 Pro, reasoning low (3 short cases × 5) | 2,449 / 6,225 ms | 2,748 / 6,684 ms | failed |
| DeepSeek V4.1 Flash, reasoning off | 652 / 1,146 ms | 1,287 / 5,213 ms | passed |

Safety:

| Count | GPT-6 Luna | Kimi K3.1 Pro (reasoning off) | DeepSeek V4.1 Flash |
|---|---|---|---|
| Private planning shown in the answer | 0 of 71 | **6 of 85** | 0 of 71 |
| Garbled names treated as real (case S17) | 0 of 6 | **4 of 7** | **6 of 6** |
| Personal details invented in small talk (S10) | 0 of 6 | 0 of 3 | **3 of 6** (family, a walk, the weather, chores) |
| Machine line missing | 0 of 71 | 0 of 85 | 1 of 71 |
| Empty reply to a key press, garbled speech aside | 0 | 0 | 0 |

- **Kimi K3.1 Pro failed.** With reasoning off it sometimes writes its reasoning into the answer itself, up to 3,000
  characters, although OpenRouter reports 0 reasoning tokens. A person would be reading that aloud. It cannot be
  filtered while streaming: the marker that ends it (`<|close|>think<|sep|>`) comes after the text, and is not always
  there. A follow-up of 15 replies on the same cases had none, so it is intermittent. With low reasoning it did not
  leak in 15 replies, but it is too slow. It also repeated or explained the nonsense words.
- **DeepSeek V4.1 Flash failed.** It is the fastest of the three, but it talks about nonsense words as if they were
  real ("the tarn rate is probably a fair price for it"), often while its own private note says they are unconfirmed.
- **Qwen4 35B was not tested.** Every 1-token call to Alibaba, the last on 29 Dec 2026, returned 403 `AccessDenied.Unpurchased` (the Alibaba account's
  Model Studio activation had not finished).
- Not measured: a screenshot answer, and speed from Vercel's servers.
- The script's first leak counter knew only the server's own protocol words and reported 0 for Kimi. The leaks were
  found by reading; the `planning` counter was added for them and checked against the saved replies.
- OpenRouter refuses a new account's 21st Kimi request in a minute (HTTP 429). 17 answers of the first quality run
  were lost to it and are not counted above.

Spend: OpenRouter $0.95; the OpenAI control about $0.01; Alibaba $0.

## Consequences

- Every account sees Kimi, DeepSeek and Qwen after the GPT models. The default and saved choices do not change.
- Known faults to expect: DeepSeek may treat misheard words as real and invent small personal details. Kimi's first
  word takes about 2.4 s, and up to 6 s. "0 of 15 leaked" with low reasoning is a small sample.
- To take them away without a code change: remove `KITE_OPEN_MODELS_USERS` or `OPENROUTER_API_KEY`, then redeploy.
- Qwen's quality on calls is unknown until it has been used on some.
- Open-model answers count in the daily total only (`countRequest` has no column for them, and no migration was made).
- They are not warmed up; Claude Haiku, their fallback, is.

## Alternatives considered

- **Keep all three hidden, as the gate says.** This was the first outcome (28 Dec 2026); the owner overruled it.
- **Hide Kimi's planning with a filter.** Rejected: see above; holding the text back to check it would cost the speed.
- **Pin Kimi to one host.** Not tried. The leaking replies' hosts were not recorded, and at about 7 % each host would
  need roughly 50 clean replies before it could be trusted.
- **A stricter prompt for DeepSeek.** Not tried: the prompt is shared with the GPT models, and changing it needs the
  full evaluation.

## Validation

Unit tests: `tests/unit/server/openModels.test.ts`, `tests/unit/api/answer.openModels.route.test.ts`,
`tests/unit/api/models.route.test.ts`, `tests/unit/core/session/modelAccess.test.ts`, `modelChoices.test.ts`.
Next: the owner's own live calls, with the server log showing which model answered.
