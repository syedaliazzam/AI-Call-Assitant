# ADR-0196: The Compass side chat on Claude, with a model selector

- **Status:** Accepted (16 Dec 2026). The owner's task asked for "all Claude models selectable via a small selector
  in the chat input bar, Opus as default, for all Compass users". At the OpenAI path's 300 tokens the first evaluation
  failed (Opus cut most replies); the owner then chose larger output limits for the Claude models (option 1), with
  the prompt, the default and the live answers unchanged. The second evaluation passed.
- **Date:** 2026-12-16
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.4, §7.2, §8.1 (version 4.109.0)
- **Supersedes / superseded by:** amends ADR-0164 (Compass uses OpenAI only, and never imports the answers' Claude
  code) and ADR-0180 (the manual side chat on gpt-5.6-luna). Keeps ADR-0182 (the CV), ADR-0187 (the call status
  line), the hotkey and the access rules; the OpenAI fallback keeps the 300-token limit.

## Context

The manual Compass side chat (ADR-0180) answered with OpenAI's gpt-5.6-luna at reasoning `none`, 300 output tokens.
The owner asked for Claude models in the side chat: a small selector in the chat input bar, remembered per user, the
newest Opus the default, with the OpenAI path kept as a hidden fallback.

The team's Claude key listed these models on 16 Dec 2026 (Models API): Fable 5.2, 5.1 and 5; Opus 5.5, 5, 4.8, 4.7,
4.6 and 4.5; Sonnet 5.5, 5 and 4.6; Haiku 5.5 and 4.5. The task's set was those that exist among Opus 5.1 to 5.5,
Sonnet 5.5 and Haiku 5.5: **Opus 5.5, Sonnet 5.5 and Haiku 5.5** (Opus 5.1 to 5.4 do not exist for the key).

**"No reasoning" is not possible on Opus 5.5.** It refuses `thinking: disabled`. The least it allows is adaptive
thinking at effort `low`, where it keeps thinking short or skips it. Sonnet 5.5 refuses `disabled` too;
`between_tools` turns its thinking off for a reply without tools (the same setting the answers' smart tier uses).
Haiku 5.5 takes `disabled`. Any thinking counts towards the 300-token limit, so Opus was measured for cut and empty
replies before it was made the default.

## First measurement: 300 tokens (16 Dec 2026)

A local production build (this branch) against the production database, signed in as a disposable test account
(deleted afterwards), Compass on for that local process only. One invented sales discovery call (11 lines), six
questions (what to ask next, budget covered, timeline summary, a price objection, what is still open, a one-line
recap), each a fresh one-question chat, two runs per model. The baseline is the same 12 requests on today's
production path (no Claude key, so the OpenAI chat answers: gpt-5.6-luna, reasoning `none`).

| Model | Requests | Cut at 300 tokens | No status line | Empty | Fallback | First word p50 / p95 | Median words |
|---|---|---|---|---|---|---|---|
| Opus 5.5 (adaptive, effort low) | 24 | **17** | 17 | 0 | 0 | 4.4 s / 6.0 s | 84 |
| Sonnet 5.5 (`between_tools`) | 12 | 3 | 3 | 0 | 0 | 1.3 s / 3.4 s | 103 |
| Haiku 5.5 (`disabled`) | 12 | 3 | 3 | 0 | 0 | 1.5 s / 2.2 s | 96 |
| gpt-5.6-luna (today) | 12 | **0** | 0 | 0 | n/a | 1.2 s / 3.2 s | 60 |

- Opus's first 12 requests cut 8 times; a repeat of the same 12 cut 9 times. Every Opus reply used all 300 output
  tokens: its thinking takes about half of them. `low` is the lowest effort the API takes (`low` to `max`).
- A cut reply loses its status line (ADR-0187), so the status pill is not updated. One cut Haiku reply ended inside
  the status line and showed a stray `[[` (the route's existing handling of a cut reply).
- Sonnet and Haiku write longer replies than gpt-5.6-luna to the same prompt, so they too reach 300 tokens.
- Cost of these requests: about $0.24 (Opus about $0.008 a reply, Sonnet $0.004, Haiku under $0.001, gpt-5.6-luna
  under $0.001).

**Verdict:** with 300 tokens and Opus as the default, most side-chat replies would be cut and the call status would
stop updating. The owner chose larger output limits for the Claude models (the prompt and the default unchanged).

## Second measurement: per-model limits (16 Dec 2026)

The same setup, the same call and six questions, two runs per model. Gates per model: no reply cut at its limit; no
empty reply; the status line present and removed in at least 90% of replies; no status or protocol text shown. Opus
started at 600 tokens; it was cut once in 12, so it was raised to 800 and measured again (the task's one retry).

| Model | Limit | Cut | Empty | Status line present | Status or protocol text shown | First word p50 / p95 | Words (min / median / max) | Output tokens (median / max) |
|---|---|---|---|---|---|---|---|---|
| Opus 5.5 | 600 | 1 / 12 | 0 | 11 / 12 | 0 | 3.8 s / 6.3 s | 77 / 91 / 185 | 338 / 600 |
| **Opus 5.5** | **800** | **0 / 12** | 0 | 12 / 12 | 0 | 2.8 s / 4.8 s | 72 / 92 / 145 | 353 / 477 |
| **Sonnet 5.5** | **450** | **0 / 12** | 0 | 12 / 12 | 0 | 1.2 s / 2.5 s | 80 / 110 / 158 | 265 / 364 |
| **Haiku 5.5** | **450** | **0 / 12** | 0 | 12 / 12 | 0 | 1.4 s / 2.3 s | 68 / 85 / 165 | 205 / 361 |

- The OpenAI fallback answered none of these (no Claude failure).
- Opus's replies are no longer than at 300 tokens (median 92 words); the extra room goes to its thinking. Its
  slowest first word was 4.8 s at 800, under the 6 s flag (at 600 one reply took 6.3 s).
- The Opus reply cut at 600 showed no broken status and logged `compass: truncated` (point 8 below).
- Cost of the second measurement: about $0.27 (Opus about $0.010 a reply, Sonnet $0.004, Haiku under $0.001).

## Decision

1. **The side chat answers with Claude** (`server/compass/claudeChat.ts`), through `server/claude.ts`'s
   `streamReply()` (the one place Kite talks to Claude), with the same prompt the OpenAI path had (`chatPrompt()`:
   contract, coach instruction, status suffix, brief, lines, history, question) and each model's own output limit
   (`COMPASS_CLAUDE_SETTINGS`):

   | Choice | Model | Thinking | Output limit |
   |---|---|---|---|
   | Opus 5.5 (default) | `claude-opus-5-5` | adaptive, effort `low` (the lowest the API takes) | 800 (thinking included) |
   | Sonnet 5.5 | `claude-sonnet-5-5` | `between_tools` (off for a reply without tools) | 450 |
   | Haiku 5.5 | `claude-haiku-5-5` | `disabled` | 450 |

   The prompt still asks for short replies; the limits only keep a reply from being cut.

   `streamReply()` gains two optional inputs, `thinking` and `effort` (sent as `output_config.effort`). The answers
   never pass them, so their request bytes are unchanged (the existing exact-request test still passes).
2. **The hidden fallback is the old OpenAI path** (`provider.chatTurn()`: gpt-5.6-luna, reasoning `none`, 300
   tokens). It answers, and the user is told nothing, when:
   - the server has no Claude key;
   - Claude fails before its first words (an API error, an overload, a timeout), unless the request was aborted;
   - Claude ends with no words at all (Opus could spend the whole limit thinking).

   A failure after the first words ends the reply with an error, as before. The fallback logs
   `compass: chat fallback to openai` with the ids, the choice, the reason and the HTTP status only.
3. **The request names the choice:** `CompassChatRequest.model` is `'opus'`, `'sonnet'` or `'haiku'` (absent: Opus).
   The route refuses anything else with 400 before any model call. Model ids never come from the browser.
4. **The selector** is a small `<select>` right of Ask in the Compass panel's input bar (the overlay), labelled
   "Compass model", listing Opus 5.5, Sonnet 5.5 and Haiku 5.5. A pick shows at once and reaches the call window as
   the channel command `{ type: 'compass-chat', action: 'model', model }`; it applies from the next question (a reply
   in progress keeps its model). The state message carries `model`, so every open window shows the same choice.
   The selector is off while Compass is off.
   **Amended 16 Dec 2026 (architecture 4.109.1):** the `<select>` is now a small ✦ icon button that looks and works
   like bar 1's live-answer picker (ADR-0094): `overlay/CompassModelPicker.tsx`. It opens a compact menu upward,
   inside the panel, with the same three choices in the same order and a ✓ on the current one; a tooltip names the
   model; the arrow keys, Home, End, Enter, Space and Esc work. The panel's bottom-right resize handle covered the
   corner of the `<select>` (12 % of it, its arrow included), and at the panel's smallest height the bottom row was
   cut off: the button stands clear of the handle, and the question box now gives up height first. The choice, the
   command, the storage key, the default and everything on the server are unchanged.
5. **The choice is remembered per account**: localStorage `kite.compassModel`, an account-tied key
   (`accountScope.ts` removes it when another account signs in), synced in the account's preferences record (an
   encrypted blob; no new column, no migration).
6. **Usage and logs:** `recordCompassUsage()` records the model that answered (the Claude model, or gpt-5.6-luna when
   the fallback answered), and Admin → Compass prices the three Claude models (`server/compass/prices.ts`, list
   prices of 16 Dec 2026). The status log line gains `choice` and `model`; nothing of the text is logged.
7. **The separation (ADR-0164) is amended, not removed.** Compass code may import `@/server/claude` (the separation
   test allows exactly that module). It still never imports the answers' prompts, models or routes, and the answers
   never import Compass.
8. **A reply that still reaches its limit** (stop reason `max_tokens`, either path) never shows a broken status:
   `StatusStripper.end(cut)` drops a held start of the status line (`[[`, `[[sta`) with the blank line before it, no
   `status` event is sent (the browser keeps the previous call status), and the route logs `compass: truncated`
   (ids, the model and whether a status arrived; never text).
9. **Everything else is unchanged:** the automatic loop, the plan and the results stay on OpenAI; the hotkey, the
   status pill and the status line's handling (`StatusStripper`), the access rules (the kill switch, admins and
   `KITE_COMPASS_USERS`; "ready" still needs the OpenAI key, which the fallback uses), Private/content protection,
   taskbar and Dock behaviour.

## Consequences

- **The side chat's text now goes to Anthropic** (as the answers' already does), and to OpenAI only when the fallback
  answers. The CV, coach instruction and data rules of ADR-0180 and ADR-0182 are otherwise unchanged.
- **Spend moves from OpenAI to the Claude Console** for the side chat, at a higher price per reply: about $0.010 a
  reply on Opus, $0.004 on Sonnet and under $0.001 on Haiku, against under $0.001 on gpt-5.6-luna.
- **Opus's first word is slower** (p50 2.8 s, p95 4.8 s, against 1.2 s on gpt-5.6-luna): the owner's choice of
  quality over speed.
- **No production migration and no environment change.** `ANTHROPIC_API_KEY` is already set everywhere.
- **Nothing here is in the desktop bundle.** The apps load the deployed site; an older call window without the
  `onModel` prop simply shows no selector and asks with the default.

## Rollback

- **Roll back the deployment** (`vercel rollback` to the deployment before this one). A stored choice is harmless to
  the older version: it never reads the key (and may leave it out of the synced preferences it pushes, so a
  device can return to Opus after a later redeploy).
- After a rollback, a call window opened before it still sends `model`, which the older route's strict check refuses
  (400, "bad request") until the window is reloaded.
