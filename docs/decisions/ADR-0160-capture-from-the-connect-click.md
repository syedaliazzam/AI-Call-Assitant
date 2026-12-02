# ADR-0160: Both sides are captured from the Connect click, and the slow work is done before it

- **Status:** Accepted (2 Dec 2026, the developer's brief: "Fix 1: the 6–8 second listening delay on desktop")
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5 (Connect), §4 (cloud transcription), §7.3 (windows) (version 4.84.0)
- **Supersedes / superseded by:** amends ADR-0053 and ADR-0055 (what Connect waits for), ADR-0076 (audio store, token) and ADR-0152 (the fallback before its model is loaded). Keeps ADR-0151's rule: the call's capture and connections stop only at End, Reconnect, Try again and page close.

## Context

Start-of-session investigation, 1 Dec 2026 (ADR-0151): in the desktop app, from the Connect click to the call starting took 6–8 s, and the Deepgram connections opened at +8–10 s. Everything the other side said before the call's capture started was lost. In order, Connect waited for:

1. the on-device speech model's files (`prefetch.start()` in the Connect card);
2. the call window being created and its page loading;
3. the on-device model loading into the page (about 4 s), though a cloud call uses it only as a fallback;
4. the server's live lock, then the capture;
5. the Deepgram token (0.9–2.4 s, once 8 s), then the sockets.

Audio was already kept while the sockets opened (the 10 s store), so the loss was all in steps 1 to 4.

## Decision

### 1. Capture starts at the click, in the small window

- The Connect card (`LauncherConnect.tsx`) starts `core/audio/earlyCapture.ts` at the click: the computer's sound and the chosen microphone, each opened at once, into 16 kHz chunks in memory. At most `EARLY_MAX_SECONDS` = 60 s per channel; the oldest go first.
- `core/live/earlyAudio.ts` hands them to the call window over a `BroadcastChannel` (this app's own windows only): all that is kept when asked (`take`), then each new chunk, until `done`. It stops and is forgotten at `done`, at a failed start, when the card is left, at End, and after 60 s in any case.
- In the call window the audio worker joins it in front of the window's own capture (`core/stt/earlyJoin.ts`):
  - own chunks wait, at most `JOIN_WAIT_MS` = 1.5 s, until the early audio reaches the moment the own capture began;
  - the early audio is cut at exactly that moment, so nothing is sent twice, and re-cut on the call's own audio clock; a missing stretch becomes silence, so Deepgram's times stay capture times;
  - both channels go on merged in time order, "Them" first, through the same echo canceller and coupling gate.
- The store of each channel is `START_RING_SECONDS` = 70 s while the call starts and 10 s again 30 s after the channel has an engine, so a slow token or socket loses nothing. The burst is allowed for in the send-queue rule (ADR-0151's `BURST_GRACE_MS`).
- The early audio never goes to the voice stream (the voice assistant is unchanged). The speaker-label socket gets it, so the first lines have labels like the rest.
- The early audio's loudness goes into the press rules' memory of sound (ADR-0144), and the call's start is the moment that audio began.
- If the call window's own capture fails while the early one runs, the early one stops and the capture is tried once more. An early capture that cannot open changes nothing: the call window's own capture reports it, as before.

### 2. A cloud call does not wait for the on-device model

- Connect neither waits for the model nor fails with it. Audio handed to the fallback before its model is loaded waits in `sttEngine.ts` (at most `PENDING_MAX_SECONDS` = 120 s) and is decoded in order once it is.
- The stuck-engine watchdog does not count sound until the model is loaded (a restart would load a second one).
- Without cloud transcription (no Deepgram key on the server) Connect waits for the model as before.

### 3. The slow work is done while the Connect card is open

- **The page and the model (Windows 1.7.9, Mac 1.8.5):** `prepareCallWindow()` opens the session's call window ahead, not shown (`apps/desktop/src/callWindow.ts`, `/live/<id>?prepare=1`). At Connect it becomes the main window, minimised in the taskbar as before. At most one; destroyed when the card is left, with the panel, when the panel loads another page, at quit, and after 15 min. It captures nothing and holds no keys. The prompt-cache warm-up and the documents summary (which cost money) wait for the Connect click.
- **The token:** `core/stt/tokenKeeper.ts` fetches it when the call page opens and again 20 s before it ends, for at most 10 min. A token with under 15 s left is never handed out, and none with under 10 s left is used for another handshake.
- A note left by an earlier start is removed when the Connect card opens, so a page opened ahead can never start a call by itself.

### 4. Honest status

The Connect card says "Listening. Your call is opening…" only once the other side's audio is really arriving. The overlay and the transcript say "Listening…" only while a channel is captured, otherwise "Connecting…".

## Consequences

- From the Connect click, nothing either side says is lost; the first words appear late (as soon as the call window and its sockets are up) instead of never.
- With an older desktop app (before 1.7.9 / 1.8.5) the web part alone gives the capture from the click and the shorter wait; only the opened-ahead window needs the new app.
- While a Connect card is open, the desktop app holds a second page, not shown, with a loaded speech model (several hundred MB of memory).
- For up to a few seconds two captures of the same sound and microphone run in the same app. This was checked in Chromium, not on a Mac.
- The call timing log gets `early-start` (click to first audio, click to connected) and `early-audio` (how much was joined). Times only.

## Alternatives considered

- **Only open the call window ahead.** A quick click (or an older app) would still lose the page load.
- **Capture in the small window for the whole call.** Audio streams cannot be moved between windows, and the call's capture must live in the call window (ADR-0151).
- **Take the live lock and open the overlay in parallel with the capture.** Not needed any more for "nothing is lost", and it would change the order ADR-0053 and ADR-0085 rely on.

## Validation

- Unit: `earlyJoin.test.ts` (order, no duplicates, the cut, silence for gaps, bounds, the wait, cleared at End), `earlyCapture.test.ts`, `earlyAudio.test.ts`, `tokenKeeper.test.ts` (prefetch, refresh, expiry), `cloudStt.test.ts` (first and in order, burst, fallback, voice stream, store length, token age, End), `sttEngine.test.ts` (audio before the model), `callStart.test.ts`, `LivePage.callAlive.test.tsx` (connects before the model, hand-over, retry, failure, page close); `apps/desktop`: `callWindow.test.ts`, `preload.test.ts`.
- Local check, 2 Dec 2026, headless Chromium, two pages with generated tones and fake sockets (the real worklets, audio worker and BroadcastChannel): capture began 20–590 ms after the click; with the call page 3 s later, 5.92 s of audio per channel were sent for 6.02 s elapsed, with no gap and no silent chunk; with it 8 s later, 8.08 s were joined.
- No production test call (the brief). Windows and Mac capture on real machines: the developer's live checklist.
