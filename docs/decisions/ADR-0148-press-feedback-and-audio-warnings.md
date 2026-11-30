# ADR-0148: Every press says what it did; earlier and fewer audio warnings; the microphone re-opened only when it changed

- **Status:** Accepted (1 Dec 2026, the developer's brief: "F4, F6, F9, F10 – say what each press did; early warning when Windows hears nothing at call start; don't reopen the mic on every device event; fewer false 'mic silent' warnings")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5 (live session), §6.1 (version 4.79.0)
- **Supersedes / superseded by:** amends ADR-0069 and Batch C P1-5 (channel silence), ADR-0076 G3 (press notices)

## Context

From the live-reliability investigation (`docs/investigations/2026-11-30-live-call-reliability.md`):

1. **Press notices were often unseen.** The overlay's warning line shows one message. A press's notice ("Nothing new to answer", "Already answering", "Showing the earlier answer") came after every lasting message there:
   - a silent channel;
   - a key held by another app;
   - Voice mode;
   - any call notice.

   A second press with the same notice changed nothing on screen. One decision, a press whose answer is the card auto-answer had just made, showed no notice at all. To the user the key "did nothing".
2. **"Can't hear the other side" came after 60 s.** A call whose meeting app plays to a non-default device on Windows (common with Bluetooth headsets: the "Hands-Free" endpoint) never hears the other side, and the user learned it a minute in.
3. **Every device event re-opened the microphone** on the system default, even when the default had not changed. Meeting apps and Bluetooth fire several; each re-open is a short break in "You".
4. **"Can't hear your microphone" fired while the user simply listened.** It fired twice in a 33-minute test call: 6 s into the call, and when the other side spoke after a long silence. The rule was 15 s of quiet microphone with any sound from the other side in that time.

## Decision

1. **F4: every press says what it did.**
   - `useLiveAnswers.ts` stamps every notice with the time it was set (`noticeAt`; a second press with the same words sets it again), and the overlay gets it (`CompactState.noticeAt`).
   - On the warning line (`statusLine.ts`), a notice under `FRESH_NOTICE_MS` (5 s) old comes before every lasting message. It comes after the listening, "Still in a call?" and paused prompts, which need the user.
   - Its key carries its time (`notice-<ms>`), so each press shows a new line that fades in (`k-notice-in`, motion allowed only).
   - The silent case now says "Already answered — this card answers what they just said."
2. **F6: an early "can't hear the other side".** `ChannelSilence` reports "Them" silent `THEM_EARLY_SILENT_MS` (20 s) after the call, or a new source, started, when it has had no sound and no words at all while the user spoke.
   - The 60-second rule stays for a side that was heard and then went quiet.
   - The notice's desktop advice already names the cause on Windows (Paramount AI hears the default speaker).
3. **F9: the microphone is re-opened only when it changed.** `defaultMicKey()` (`deviceWatch.ts`) names the system default microphone (the browser's "default" entry). On the system default, the call re-opens the microphone only when that key changes. On a chosen microphone, only when it is gone.
4. **F10: fewer false "can't hear your microphone".** It needs 30 s (`SILENT_FOR_MS`, was 15 s) with no sound on the microphone, during which the other side talked for at least `THEM_TALK_FOR_MIC_S` (10) seconds.

## Consequences

- A press always changes what the overlay shows: a card, or its notice for 5 s, even over a lasting warning.
- A meeting the app cannot hear is reported 20 s into the call instead of 60 s.
- Fewer breaks in "You" when devices change; fewer false microphone warnings.
- A truly dead microphone is reported after 30 s instead of 15 s.
- Web only: no desktop release, no prompt or server change.

## Alternatives considered

- **A separate toast for press notices.** Rejected: the overlay keeps one message line (ADR-0118), and toasts would cover the answer.
- **Detecting "the meeting plays to another device" directly.** Not possible from the page: it would need the shell to list each app's output device (Windows audio sessions). Kept for a later desktop change.

## Validation

- **Unit:**
  - `statusLine.test.ts`: a fresh notice over a call notice; a new key per press; the paused prompt still first;
  - `channelSilence.test.ts`: the early rule (and not when nobody spoke, not after their words, a new source re-checked); the microphone needs 10 s of their talk;
  - `deviceWatch.test.ts`: `defaultMicKey()`.
- **Production end-to-end** (`tests/e2e-prod/call-feedback.spec.ts`, disposable account):
  - a call whose other side plays nothing while the user speaks gets "can't hear the other side" within about 25 s;
  - a call where the user only listens to two short questions gets no microphone warning;
  - repeated presses each show a fresh notice line.
