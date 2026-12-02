# ADR-0164: Compass, a second AI that steers the meeting: architecture and context

- **Status:** Accepted (2 Dec 2026, the developer's brief "Build and release Compass", Parts 1 and 2)
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.4 (Compass), §7.2, §7.4, §8.1, §10.1 (version 4.87.0)
- **Supersedes / superseded by:** none. Follows ADR-0163 (the OpenAI key is Compass's alone). ADR-0165 (live loop), ADR-0166 (panel), ADR-0167 (setup, admin) and ADR-0168 (results) build on it.

## Context

The call assistant helps the user respond. Nobody keeps the meeting on course: what we still need to learn, what we have not said, how much time is left. That needs a model that reads the whole conversation all the time, which must never cost the answers a millisecond or a request.

## Decision

1. **A second, independent AI.** Compass (`core/compass`, `server/compass`, `app/api/compass`) is a read-only listener on the live transcript. It uses a different provider (OpenAI) from the answers (Anthropic, Google), its own routes, its own counter and its own storage. No answer code imports it, and it imports no Anthropic code (a unit test reads the sources). There is no fallback: without its provider it is unavailable and nothing else changes.
2. **Optional and off.** Per session (`Session.compass`), off by default; nothing runs, and no request is made, without it. Desktop app only in version 1.
3. **Switches.** `KITE_COMPASS_ENABLED` is the kill switch (off unless set). Admins may use it; `KITE_COMPASS_USERS` adds accounts (ids or emails, `*` for all). `KITE_COMPASS_PROVIDER`, `KITE_COMPASS_MODEL_LIVE` (gpt-5.6-luna, reasoning off) and `KITE_COMPASS_MODEL_RESULTS` (gpt-5.6-terra) have defaults. The key is the existing `OPENAI_API_KEY`; no new key.
4. **One provider interface** (`provider.ts`: liveTurn, draftGoals, digestDocs, results), OpenAI behind it: Chat Completions, strict JSON schema, `store: false`, the live turn streamed, the call id as the prompt cache key.
5. **Routes** (signed in, allowed, ≤ 4 MB, sizes-only logs): `live` (streamed), `draft`, `digest`, `results`, `access`, `templates`. A missing or refused key or no credit answers `disabled`; a rate limit, timeout or unreadable reply answers `retry_later`. Errors never hold model text.
6. **Context in layers, fixed order**, so a call's first four are the same bytes and read from the prompt cache: 1 the fixed contract; 2 the company's instructions (≤ 500 tokens); 3 the playbook (≤ 800); 4 the session brief (≤ 2,000: goal, goals, the user's instructions, planned length, who is who, the session documents' existing summary, the Compass documents' digest); then, fresh each run, 5 the running state (≤ 1,200), 6 the new settled lines with ids and speakers (and the last two turns again), 7 the last five minutes at a time checkpoint.
7. **Compass documents** live in their own store (`compassDocuments`), never in `documents`, so no answer code can read them. They are digested once on OpenAI (`/api/compass/digest`, ≤ 1,500 tokens; in an interview with the CV) and the digest is kept on the session.
8. **Counting.** Compass never counts against the 300-a-day answer limit. Its own caps: 1,500 runs per account and day (server), 250 live runs per call.
9. **Storage.** IndexedDB version 14: `compassStates` (running state per call, this device only), `compassResults`, `compassDocuments`, `compassTemplates` (these three sync, encrypted, as kinds `compassResult`, `compassDocument`, `compassTemplate`). Neon: three additive tables (migration 0012), not needed for Compass to work: without them there are only built-in templates, no company instructions, and a per-instance counter.

## Consequences

- Transcript text of sessions that use Compass goes to OpenAI (the privacy page says so).
- The caps per call rest on the run number the browser sends; the daily cap is the server's.
- The usage estimate knows Luna's price only; a model without a price in the code counts as 0 dollars (the admin page says so).

## Alternatives considered

- **The answers' models and routes.** Rejected: it would compete with the answers for the same limits and cache.
- **Compass documents in the answers' store with a flag.** Rejected: one missed filter would leak them into answers.

## Validation

Unit tests: `server/compass/*` (settings, access, layers' sizes and order, provider request and failures, request checks, routes), `core/compass/*`, `server/openaiKey.test.ts`, `core/compass/separation.test.ts`. No paid calls were made; live quality is the developer's live test (`docs/testing/compass-live-test.md`).
