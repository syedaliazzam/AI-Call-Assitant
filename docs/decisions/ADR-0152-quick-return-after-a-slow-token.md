# ADR-0152: After a slow Deepgram token at Connect, the channel goes back to Deepgram as soon as it can

- **Status:** Accepted (1 Dec 2026, the developer's brief: "Fix 3: slow Deepgram token at the start")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §4 (cloud transcription) (version 4.82.0)
- **Supersedes / superseded by:** amends ADR-0076 (failover: retry delays and the return to Deepgram)

## Context

In the start-of-session investigation (1 Dec 2026), production was slow for a moment (`/api/answer` 10.5 s, `/api/models` 9.8 s). The call's token request timed out after 8 s (`TOKEN_TIMEOUT_MS`), so both channels started on the on-device engine (`failover`, reason `token`). The retries got a token about 15 s later, but the channel only went back to Deepgram after its probe socket had been healthy for `HEALTHY_MS` = 30 s, at a pause: "Them" was on the on-device engine for about 46 s, and the first question was lost.

The 30-second rule protects against a connection that keeps dropping. A channel whose first token or handshake failed never had a working connection to doubt: Deepgram simply was not reachable yet.

## Decision

Web only (`core/stt/failover.ts`, `core/stt/cloudStt.ts`).

1. **The fallback stays.** A failed token or handshake at Connect still moves the channel to the on-device engine, and the audio since the call started is replayed into it, so nothing is lost.
2. **Quick retries.** A channel that has not had a working Deepgram socket yet in this call retries on `QUICK_RETRY_DELAYS_MS` = 1, 2, 3, 5, then every 10 s (instead of 1, 2, 5, 10, then every 30 s). Each retry fetches a new token in the background.
3. **Quick return.** Such a channel goes back to Deepgram once its probe socket has been open for `QUICK_RETURN_MS` = 2 s, still only at a pause (no Flux turn open and no on-device line in progress), so no line is split or lost. A channel that had worked and then dropped keeps the 30-second rule.
4. **The call log** keeps `failover` to `local` with its reason, and the switch back now carries `quick` (true for this case) and `localMs` (how long the channel was on the on-device engine).

## Consequences

- After a slow token at Connect, "Them" is back on Deepgram a few seconds after the token arrives (2 s healthy plus the next pause), instead of about 46 s later.
- A connection that drops in the middle of a call is treated as before.

## Alternatives considered

- **A longer token timeout.** It would only delay the fallback, and lose more of what was said meanwhile.
- **Return at once, mid-line.** It would split or lose the line being spoken; the pause rule stays.

## Validation

- Unit: `failover.test.ts` (quick retry delays; back after 2 s healthy at a pause, never mid-line; a channel that had worked keeps the 30 s rule; the stay reported for the trace); `cloudStt.test.ts` (a slow token: on-device first, back to Deepgram 2 s after the token comes, at a pause; the trace shows `quick` and `localMs`).
- No production test call (the brief: code checks only).
