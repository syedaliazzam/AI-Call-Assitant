# ADR-0146: The Answer key follows the other side's audio, not only their transcript

- **Status:** Accepted (1 Dec 2026, the developer's brief: "F3 – Answer follows the other side's audio, not only their transcript (build on ADR-0144's audio rule; don't duplicate it)")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 (Trigger) (version 4.77.0)
- **Supersedes / superseded by:** amends ADR-0123 §1 (who Ctrl+Enter answers) on top of ADR-0144

## Context

Since ADR-0123, Ctrl+Enter answers the other person while they have a transcribed line within the last 2 minutes (`ON_CALL_WINDOW_MS`), and otherwise the user's own words. ADR-0144 made a line count only with sound on their meter around it.

The live-reliability investigation (`docs/investigations/2026-11-30-live-call-reliability.md` §1) measured the opposite failure. When the other side's transcript falls behind or drops lines while they keep talking, the key silently switches to the user's own words:
- In a 32-minute production run where their audio reached the app only in pieces, 24 of 77 presses answered the user's words, and 43 showed nothing new.
- It also happens after a long answer by the user (more than 2 minutes) if the interviewer's next words are not transcribed yet.

To the user the key "does nothing", or answers the wrong person.

## Decision

1. **Their sound counts like their words.** `pressTarget()` and the bar-2 hint (`usePressTarget()`) take the later of:
   - their newest line with sound around it (ADR-0144, unchanged);
   - the end of their newest stretch of sound lasting at least `THEM_SPEECH_MIN_MS` (1.5 s).
2. **The same timeline and level as ADR-0144, no second meter rule.** The stretch is read from ADR-0144's "Them" `AudibleTimeline` (`THEM_AUDIBLE_LEVEL`, anything above the meter's −60 dBFS floor) with `lastLongSoundAt()`. It reaches the rules as the optional `ChannelHearing.themSpeechAt()`. The −75 dBFS hiss ADR-0144 was written for reads 0 and never counts. A click or notification sound is shorter than 1.5 s.
3. Unchanged:
   - Ctrl+Shift+Space (always the user's own words);
   - auto-answer;
   - the request;
   - no other-side source (`themConnected` false) still means the user.

## Consequences

- A press made while the other side is audibly talking, or within 2 minutes of it, goes to them even when their words have not arrived. With no words at all yet, the press says "Nothing from the other person yet", rather than answering the user's own earlier words.
- **As in ADR-0123 and ADR-0144, any sound from their side counts**, music or a video included. In a solo session with music playing on the computer, Ctrl+Enter answers the other side (nothing to answer) until the music has been off for 2 minutes. Ctrl+Shift+Space still answers the user.
- Web only: no desktop release, no prompt or server change, no eval group affected.

## Alternatives considered

- **A separate, louder level for "speech" (−55 dBFS).** Rejected: a teammate's real call had the other side's words under that level (ADR-0082), and it would be a second meter rule next to ADR-0144's.
- **Switching on a transcript outage only (socket failover).** Rejected: a transcript can also lag without a failover (Flux's end of turn, a slow line), and the meter covers both.

## Validation

- **Unit:**
  - `ownQuestion.test.ts`: their sound alone keeps the key on them; the later of line and sound; the window still runs out; no source means the user;
  - `audible.test.ts`: `lastLongSoundAt()` skips short sounds and silence.
- **Production end-to-end:** `long-call.spec.ts` phase B (a 172-second answer by the user, the other side silent, then a question pressed 0.3 s after it ends), and the call-log check, with a disposable account deleted afterwards.
