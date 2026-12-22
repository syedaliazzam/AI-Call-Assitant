# ADR-0200: Opus 5.6 and Sonnet 5.6 in the Compass side chat, Opus 5.6 the default

- **Status:** Accepted (22 Dec 2026), on the owner's request.
- **Date:** 2026-12-22
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.4, §7.2 (version 4.115.0)
- **Supersedes / superseded by:** amends ADR-0196 (the side chat's model choices and default). Live answers, the
  Compass prompts, the five quick questions, the status pill and access rules are unchanged.

## Context

The owner reported that Claude Opus 5.6 and Claude Sonnet 5.6 are out. The team's key lists (Models API, 22 Dec 2026):
`claude-sonnet-5-6`, `claude-opus-5-6`, `claude-fable-5-2`, `claude-haiku-5-5`, `claude-sonnet-5-5`,
`claude-opus-5-5`, `claude-fable-5-1`, `claude-opus-5`, `claude-sonnet-5`, `claude-fable-5`, `claude-opus-4-8`,
`claude-opus-4-7`, `claude-sonnet-4-6`, `claude-opus-4-6`, `claude-opus-4-5-20251101`, `claude-haiku-4-5-20251001`.
Both new models are served. For both, the Models API lists only `adaptive` thinking (`disabled` and `between_tools`
are not supported) and every effort from `low` to `max`. List prices are the same as their 5.5 models (Opus $4 in,
$0.20 cache read, $20 out; Sonnet $2, $0.10, $10 per million tokens).

## Decision

1. Two new choices: `'opus-5-6'` (Opus 5.6) and `'sonnet-5-6'` (Sonnet 5.6). The existing ids keep their models
   (`'opus'` is Opus 5.5, `'sonnet'` Sonnet 5.5, `'haiku'` Haiku 5.5), so a stored choice (`kite.compassModel`) still
   picks the same model. Selector order: Opus 5.6, Opus 5.5, Sonnet 5.6, Sonnet 5.5, Haiku 5.5.
2. Settings (`COMPASS_CLAUDE_SETTINGS`): both new models run adaptive thinking at effort `low`, the lowest the API
   accepts, at the same output limits as their 5.5 models (Opus 800, Sonnet 450).
3. Default (`COMPASS_CHAT_DEFAULT_MODEL`): Opus 5.6, because it passed every gate below with a first word p50 of
   0.7 s (the rule was: at most about 4 s). Only an explicit pick is stored, so the default applies to accounts that
   never picked a model; a saved choice is never changed.
4. Admin → Compass prices both new models.

## Validation

The ADR-0196 method without a test account: the server functions called directly from a local script
(`parseCompassChat`, `chatPrompt`, `compassChatStream` with this branch's settings, `StatusStripper`), the coach
instruction read from the production database (read only), Compass enabled for that local process only. One
invented sales discovery call (11 lines), six questions (what to ask next, budget covered, timeline summary, a price
objection, what is still open, a one-line recap), each a fresh one-question chat, two runs per model (22 Dec 2026).

Gates per model: no reply cut at its limit; no empty reply; the status line present and removed in at least 90% of
replies; no status or protocol text shown. Flag a first word above 6 s.

| Model | Limit | Cut | Empty | Status line present | Status or protocol text shown | Fallback | First word p50 / p95 | Words (min / median / max) | Output tokens (median / max) |
|---|---|---|---|---|---|---|---|---|---|
| **Opus 5.6** (adaptive, effort low) | 800 | **0 / 12** | 0 | 12 / 12 | 0 | 0 | 0.7 s / 0.9 s | 48 / 93 / 128 | 237 / 305 |
| **Sonnet 5.6** (adaptive, effort low) | 450 | **0 / 12** | 0 | 12 / 12 | 0 | 0 | 1.4 s / 2.1 s | 32 / 76 / 84 | 265 / 397 |

- No first word above 6 s (slowest: Opus 0.9 s, Sonnet 2.1 s). For comparison, ADR-0196 measured Opus 5.5 at
  2.8 s / 4.8 s and Sonnet 5.5 at 1.2 s / 2.5 s on the same call and questions.
- Sonnet 5.6's longest reply used 397 of its 450 tokens (its thinking cannot be turned off): it passed, with less room
  to spare than Opus 5.6 (305 of 800). Watch `compass: truncated` for `claude-sonnet-5-6`.
- Cost of these 24 requests: about $0.13 (Opus 5.6 about $0.007 a reply, Sonnet 5.6 about $0.004).

## Consequences

- New users get a faster first word than with Opus 5.5 at the same price.
- The ✦ button shows the accent ring for a user whose saved choice is now not the default (for example a saved Opus
  5.5): this is the existing "not the default" look, not a change of their choice.
- Unit tests pin the order, the default, the settings and that the old ids keep their models.

## Alternatives considered

- Re-pointing `'opus'` and `'sonnet'` to the 5.6 models: rejected, it would change every saved choice.
- Sonnet 5.6 with `between_tools` like Sonnet 5.5: the Models API lists it as unsupported for Sonnet 5.6.
