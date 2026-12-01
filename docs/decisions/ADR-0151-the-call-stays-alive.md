# ADR-0151: The call stays alive when the session's data changes, and a safety net catches a call that silently stops

- **Status:** Accepted (1 Dec 2026, the developer's brief: "Fix 1: the call gets shut down a few seconds after Connect; Fix 2: safety net when the call silently stops")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5 (live session), §4 (cloud transcription) (version 4.82.0)
- **Supersedes / superseded by:** amends ADR-0076 (cloud transcription: a stall now reconnects the stream first) and Batch C P1-3 (LiveSession follows the session's changes during a call)

## Context

The team reported that for the first two or three minutes of a session the app does not hear the other side, then works. The start-of-session investigation (1 Dec 2026, production, browser harness, invented speech) reproduced it in 6 of 6 browser calls:

- A session with documents besides the CV gets its documents summary written when its call page opens (`LiveSession.tsx` → `ensureDocumentsSummary()`), a few seconds later.
- When the summary arrives, `LiveSession` hands `LivePage` a new session object. `terms` → `plainTerms` → `makeEngine` changed, so the engine effect (`[modelAttempt, makeEngine]`) ran its clean-up, which stops the capture and all four Deepgram sockets, and made a new engine.
- The page still said "Connected", the meters stopped, no notice showed, and nothing was transcribed until the user reconnected. Measured: summary written 2.4–4.8 s after Connect, every socket closed ("expected") 0.2–1.2 s later, zero lines for the rest of a 3.5-minute call.
- Connecting after the summary was written: every question transcribed and answered, the first 1.1 s after its press. The same session reconnected (summary already there) worked too.
- The chain dates from 13 Nov (ADR-0076 + ADR-0078). It showed up after ADR-0116 (24 Nov) made large-document summaries succeed (before, they failed after about 14.5 s, so the session object never changed).
- On the Windows desktop app the call itself starts 6–8 s after the Connect click (page load and model), so with the investigation's documents the summary landed first; with larger documents or a slow server it lands after.

In a desktop run the "Them" Flux stream also stalled during a long monologue: messages kept coming but nothing was processed, the stall rule (no message for 3 s) fired late, and the channel spent 33 s on the on-device engine.

## Decision

Web only. No change to the prompt, the server, the desktop shell or the bridge.

1. **The call is independent of the session's data** (`features/live/LivePage.tsx`).
   - The engine effect depends only on `modelAttempt`: the engine (and with its clean-up, the call's capture and sockets) is rebuilt only on "Try again" and stopped only when the page closes. `makeEngine` is read through a ref (`makeEngineRef`), as the watchdog's restart does.
   - The values the engine reads that may change during a call are refs: `hotwordsRef` (read when an engine is made), `plainTermsRef` (the Accurate pass's key terms).
   - New hotwords during a call go to the running on-device engine with `setHotwords()`, so the fallback hears the latest key terms. `LiveSession` now recomputes the hotwords when the session or its documents change (it already passed new keyterms, which reach Deepgram with `setKeyterms()`).
   - Capture and sockets stop only at End, on Reconnect or Try again (`connect()` stops the earlier capture), and on unmount.
   - Answers already read the session object each time they are asked (`useLiveAnswers` `ask()` depends on `session`; its call lifecycle depends on the session id), so a summary that arrives mid-call is used by the next answer; nothing else changed there.
2. **A safety net** (`core/live/callWatch.ts`, `LivePage.tsx`).
   - Once a second while connected (not while ending, not while listening is paused, not while a channel already shows its own "stopped… Reconnect" error), the page checks that the call is really transcribed: the capture exists; in a cloud call the cloud transcription exists and was not stopped (`CloudStt.alive()`); no channel meant for Deepgram is left with no socket and none opening (`CloudStt.deadChannel()`).
   - A loss seen on two checks in a row is recovered once by itself: with the capture still running, a new cloud transcription is made (`createCallCloud()`) and the same streams are re-attached (`capture.reattach()`), which needs no new share or permission (a browser's share needs a click); without a capture, it reconnects as the Reconnect button does.
   - If that fails, or the call is lost again within 2 minutes (`AUTO_RECOVER_AGAIN_MS`), the call shows **"Transcription stopped — Reconnect"**: in the call window as an alert with a Reconnect button and the status badge, and on the overlay's warning line first, with a Reconnect button (new overlay command `reconnect`; `LiveAnswers` `onReconnect`).
   - The call log gets `call-lost` (what was lost, what was done) and `call-recovered` (outcome, how). Codes only.
3. **A stalled or stuck stream is reconnected, not the call** (`core/stt/failover.ts`, `core/stt/cloudStt.ts`).
   - Stalled: no Deepgram message for 3 s while there is sound (unchanged rule). Stuck (new, Flux only): messages keep coming but the processed audio has not moved for `NO_PROGRESS_MS` = 10 s while at least `NO_PROGRESS_SOUND_S` = 6 of those seconds had sound.
   - Either one reconnects that channel's stream directly (`reconnect()`): the old socket is closed, a new one opened, and everything from the start of the line being spoken (else from what Deepgram had processed) is sent to it from the 10 s store, so no words are lost; the grey line is cleared and written again. The channel stays on Deepgram meanwhile. A failed open moves it to the on-device engine as a failed handshake does. A second reconnect within `RECONNECT_AGAIN_MS` = 60 s moves it to the on-device engine (the earlier behaviour), so a broken stream is not reconnected in a loop. Nova-3 ("You") is never reconnected for "no progress" (it may stay quiet in noise).
   - A freshly opened socket's first burst of audio (what was said while it opened, or since a stuck stream's last result) is allowed for in the send-queue rule for `BURST_GRACE_MS` = 5 s (`ChannelState.burst`), so a slow handshake followed by that burst no longer looks like "cannot keep up" (`MAX_BUFFERED_MS`).
   - Trace: `reconnect` (channel, reason), `reconnected` (channel, reason, ms, chunks).

## Consequences

- A new session's first call is transcribed from its first second whether the summary arrives before or after Connect, in a browser and in the desktop apps (both load the same page; no desktop release).
- A key term or a document changed during a call reaches the running call (Deepgram keyterms, the fallback's hotwords) without a reconnect.
- If a call ever stops being transcribed for another reason, it recovers by itself once, or the user is told; it can no longer look connected while hearing nothing.
- A Flux stream that stops processing during a long monologue is replaced in about 10 s, without the 30 s on the on-device engine.
- One more Deepgram socket opens during a reconnect (about one handshake).

## Alternatives considered

- **Do not replace the session object when only the summary changes (LiveSession).** Narrower, but a key-term or document change would still rebuild the engine and stop the call. Rejected.
- **Write the summary before the call (when documents are added).** Reduces how often a call starts before its summary, but any later document change mid-call would still stop the call; summaries for sessions never called would cost money. Not needed with Decision 1.
- **Detect a lost call from the meters (no level updates).** A hidden browser tab throttles timers to once a second or once a minute, which would look like a lost call. The checks read the call's own objects instead.

## Validation

- Unit (happy-dom, React rendered for real): `LivePage.callAlive.test.tsx` — a new session object (the summary), new keyterms, new hotwords and a new document mid-call never stop the capture, the sockets or the engine; the running call gets `setKeyterms` and `setHotwords`; closing the page still stops everything. The same test fails on the code before this ADR (the capture's `stop()` is called). The safety net: a lost cloud transcription is recovered with the same streams; a second loss within two minutes shows "Transcription stopped — Reconnect", and Reconnect connects again; both are in the trace.
- Unit: `callWatch.test.ts` (what counts as lost, two checks in a row, one recovery per two minutes); `failover.test.ts` (stuck rule, once-a-minute reconnect); `cloudStt.test.ts` (a stall reconnects the stream, a second within a minute fails over; a stuck Flux stream is reconnected from its open line; Nova-3 is never reconnected for no progress; the open burst is allowed for); `callNotice.test.ts`, `statusLine.test.ts` (the notice first, its Reconnect button).
- No production test call (the brief: code checks only). The developer's live checklist is in the release summary.
