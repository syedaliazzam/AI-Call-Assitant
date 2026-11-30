# Investigation: live-call reliability — hotkeys and transcript (30 Nov 2026)

Investigation only: nothing here is built, merged, deployed or published. Branch `live-reliability-investigation` holds the test harness and this report. Everything was measured against production (`call.paramountintelligence.co`) with the disposable end-to-end test account, invented speech (Windows text-to-speech). The desktop real-key test ran on 1 Dec 2026 against the installed Windows 1.7.6 program with a temporary profile and a fresh disposable account (section 1).

Prompted by the team's live calls (Mac 1.8.3, Windows 1.7.6): ⌘↵ / Ctrl+Enter sometimes answers and sometimes does nothing, and the transcript sometimes misses lines for "Them" and/or "You". The brief's "other odd behaviour" and call details (call app, when, which key) were left blank, so this report covers the code paths and the measurements, not a specific call.

## Summary (for non-developers)

- **The key presses themselves arrive.** On the real Windows 1.7.6 app, every key pressed from another app reached Paramount AI. Nothing releases the keys during a call, except End, closing the call window, or reloading it.
- **"The key does nothing" is mostly the answer side deciding not to show a new answer.** Four causes, in order of likely impact:
  1. **Until today, about 1 reply in 15 came back empty** and was silently asked again, or removed. ADR-0143 fixed most of this at about 21:00 today (30 Nov). The team's calls on Mac 1.8.3 all ran before it.
  2. **When the other side hasn't been transcribed for 2 minutes, the Answer key quietly answers *your own* words instead** (ADR-0123). If the other side's transcript has a gap, the key looks broken. In our first test, where the other side was not heard, only 28 of 77 presses gave a new answer.
  3. **A press right after a question is usually answered twice.** The first answer is replaced about 3 seconds later (A1, ADR-0132). In our test, 30 of 62 presses were updated this way, most of them made *after* the question had ended. The screen shows an answer that restarts or changes.
  4. **A key held by another app when the call starts is never taken back** during that call (Windows). On a Mac, another app such as ParakeetAI or Raycast can hold the same ⌘ key without anyone being told.
- **The transcript held up perfectly in a 32-minute simulated call.** Every line was captured, with no dropped or reconnecting sockets, including a 3-minute monologue, a 75-second silence, two interviewers and overlapping speech. So the cloud transcription itself is not the problem. The likely causes on real calls are the audio **before** it reaches the app:
  - **Windows:** Paramount AI hears only the default speaker device. A meeting app playing to a different device (very common with Bluetooth headsets) gives silence.
  - **Mac:** System Audio Recording permission, or an output-device change.
- **We cannot see what happened on a real call today.** In the desktop app the call log and the timing trace live in Settings, which opens in the browser. So desktop users can neither switch the trace on nor download the log, and the desktop app writes no log file. The first fix is to make this visible.

## 1. Hotkeys

### How a press travels

1. `apps/desktop/src/hotkeys.ts` registers the 23 call keys (plus Ask AI on Windows) when the call page asks (`kite:set-hotkeys` → `enable()`), and releases them on `disable()`.
2. A press goes to the call window as `kite:hotkey`.
3. The page (`platform/desktop.ts` `onHotkey`) drops a repeat of the same action within 150 ms (global + in-page) and calls `LiveAnswers.tsx`.
4. For Answer: `useLiveAnswers.ts` `answer()` → `pressTarget()` → `pressNewest()` / `ownQuestion()` → `ask()`.

**When the shell turns keys off** (code, `main.ts`):
- the call page unmounts (End, leaving the page);
- the main window closes (`closed`);
- the main window navigates or reloads (`did-navigate`);
- the app quits.

The handlers are synchronous in the main process, so a Settings or overlay key check (`check()`) cannot interleave with turn-on. The shell does not react to sleep/wake, lock/unlock, display or focus changes. Electron's global shortcuts (RegisterHotKey on Windows, Carbon hot keys on macOS) survive those, so nothing re-registers or needs to.

### Is a press received but the answer dropped?

Each press writes `press` and `press-decision` to the timing trace. The decisions that show **no new answer card** are:

| Decision | What the user sees | Cause |
|---|---|---|
| `nothing-new` | "Nothing new to answer…" | no new words from the other side since the last answer |
| `shown-existing` | the earlier card, "Showing the earlier answer…" | same |
| `ignored-streaming` | "Already answering…" | a second press while the first answer still streams |
| `gap` | "Part of their audio was lost…" | the other side's audio was lost |
| `own-*` | an answer to **your own** words, or "nothing said" | `pressTarget()` = 'you': the other side has no transcribed line in the last 120 s (ADR-0123) |
| offline | the offline notice | `navigator.onLine` false |

Two more outcomes show a card that then goes away or changes:
- the empty reply (ADR-0112 retry, ADR-0143);
- the in-place update (A1, ADR-0132).

Measured in the long simulated call:

| Run | Presses | New answer (other side) | Own words | Nothing new / earlier card | Already answering |
|---|---|---|---|---|---|
| Run 1: the other side's audio reached the app in pieces (harness fault, below) | 77 | 4 | 24 (+4 "answered already", 1 "none") | 43 | 1 |
| Run 2: both sides clean | 77 | 62 (30 of them updated in place) | 3 (2 planned Ctrl+Shift+Space, 1 the press after 2 min of the other side's silence) | 2 (a press right after an automatic re-ask) | 10 (the 10 planned double presses) |

So with a clean transcript, every press produced an answer. With a weak "Them" transcript, the same presses mostly did not answer the other person. That is the ADR-0123 coupling.

### The hotkey table

**Measured on Windows 1.7.6, 1 Dec 2026** (`tests/e2e-prod/desktop-hotkeys.spec.ts`; the installed program with a temporary profile and a fresh disposable account, deleted afterwards). Real Windows key presses were sent from a stand-in "meeting" window, and only while that window or Paramount AI was in front. Results:

| Check | Result |
|---|---|
| Before a call | 0 call keys held; Ask AI held (Windows, ADR-0030) |
| At Connect | **24 of 24** keys held (`globalShortcut.isRegistered`) |
| Every page key, with the other app in front | Answer, own question, previous / next, the three zooms, script bar ×2, Click-through ×2, Record, Ask AI and Clear answers each reached the call **exactly once** (13 of 13 sent) |
| Every overlay key, with the other app in front | Show / hide ×2, the four row / spot moves and the four nudges all took effect (10 of 10) |
| Clear transcript | Reached the call once in a run with Paramount AI in front; blocked by the test's safety check in the other-app run (focus moved) |
| Overlay hidden, then Answer | Reached the call |
| End | Every call key released; Ask AI stays |
| Ctrl+Enter held by another app at Connect | The app does not hold it; the overlay shows the "in use by another app" warning; **after the other app lets go, the key is still not taken back** (F5) |
| Reload of the call window | Every call key released; none comes back (the reloaded page has no call) |
| Second call in one app run | Covered by the unit tests; the real run stopped at End (the test could not close the overlay while the Record prompt was open) |

So on Windows the shell side is reliable. The other columns below come from the code, plus the browser long-call measurements for Answer:

- **Works:** registered at call start, released at End, delivered to the call page or the overlay, with no condition that drops it.
- **Intermittent:** delivered, but what it does depends on the state described.

| Action | Windows 1.7.6 | Mac 1.8.3 | Notes |
|---|---|---|---|
| Answer (Ctrl+Enter / ⌘↵) | **Intermittent** | **Intermittent** | Key delivered; the answer side decides (table above). Answers your own words after 2 min with no transcribed "Them" line (F3); re-asked about 3 s later after most presses (F2); empty reply until ADR-0143. Mac: Teams/Gmail/Chrome use ⌘↵ outside calls; another key app can hold it (F5). |
| Own question (Ctrl+Shift+Space / ⌘⇧Space) | Works | Works | "Nothing said" when Nova-3's final has not arrived yet (ADR-0144 fixes). Mac: Teams' sharing toolbar. |
| Previous / next (Ctrl+← / → / ⌘← / →) | Works | Works | Mac: the browser's Back / Forward in a Meet tab outside Paramount AI; taken during calls only. |
| Clear answers / transcript | Works | Works | |
| Zoom in / out / reset | Works | Works | Mac: the meeting's own zoom during a call. |
| Show / hide overlay (Ctrl+Alt+Y / ⌘⌥Y) | Works | Works | Shell-side; Answer still works while hidden (answers go to the call window). |
| Script bar, Click-through, Record | Works | Works | |
| Overlay moves and nudges (Ctrl+Shift / Ctrl+Alt+Shift arrows) | Works | Works | Shell-side. |
| Screenshot, Screenshot + voice question | Works (code) | Works (code) | Not pressed in any test (would send this screen). |
| Ask AI (Ctrl+Alt+K / ⌘⌥K) | Works (held all the time) | Works (call only) | |
| Cancel a voice question (Esc) | Works | Works | Held only while a voice question listens. |

**Lifecycle (code):**

| Case | What happens |
|---|---|
| Call window reload or navigation | `did-navigate` releases every key; the reloaded page has no call, so no key until the next Connect. |
| Overlay hidden / shown | No effect on keys. |
| Sleep / wake | No effect on keys (registrations persist). The sockets close; the channel falls back and comes back by itself (section 2). |
| Switching apps | No effect: global keys don't depend on focus. |
| Second call in one app run | Keys re-registered at the next Connect (unit-tested in `apps/desktop/tests/unit/hotkeys.test.ts`). |
| Another app holds a key at Connect | On Windows, register fails, the overlay warns, and **the key is not tried again during that call**. On a Mac, register usually succeeds and the press may go to the other app (F5). |

## 2. Transcript capture

### Long simulated call (run 2, the valid one)

`scripts/make-long-call.ts` builds 32.5 minutes of an invented interview:
- the other side has two voices (David, Zira) and the user one;
- phases: normal Q&A, a 172-second answer by the user with the other side silent, a 75-second silence on both sides, two interviewers with follow-ups, overlaps and quick turns, then normal Q&A again.

`tests/e2e-prod/long-call.spec.ts` played it into production in Chromium, with the same sockets, models and code as a real browser call, and pressed the keys 77 times.

| | Result |
|---|---|
| Scripted lines | 132 (65 "Them", 67 "You") |
| Lines with no transcript, or under 30% of their words | **0** |
| Word recall | "Them" 0.99–1.00 per phase; "You" 0.96–1.00 |
| Sockets | 4 (Flux "Them", Nova-3 speaker labels, Nova-3 "You", Flux voice stream); each open the whole call, **0 reconnects, 0 failovers, 0 Deepgram errors**; longest wait between two messages 1.6–2.2 s |
| Send queue | never above 560 ms of audio (the failover limit is 5,000 ms) |
| "Them" line timing | first grey words 0.53 s after they start (p50); final 1.1 s after they stop (p50), 4.0 s (p95) |
| "You" line timing | final 0.9 s after you stop (p50), 1.7 s (p95) |
| Speaker labels | the labeller ran all call, the two voices were labelled |
| Notices | 3. Two are false alarms in normal behaviour: "mic silent" 6 s into the call, and 15 s after the other side spoke following the 75-second silence. One is "can't hear the other side" during the scripted 75 s of silence on both sides. |

**Run 1 (discarded for transcript numbers).** The first run shared a real browser tab for the other side. Headless Chromium's tab capture delivered that tab's audio only in pieces. Measured separately without the app: speech heard in 19 of 49 quarter-seconds, with no constant delay. The same audio sent straight to Flux (`tests/e2e-prod/flux-direct.spec.ts`) gave 9 of 9 lines, 100% word recall, finals 1.0 s (p50) after each question. So run 1's missing "Them" lines were the harness. Its press results are still a fair picture of what a press does when the other side's transcript is poor.

### What was checked in the code

- **Flux and the speaker-label socket (ADR-0138).** They are independent:
  - the labeller failing only stops labels: it is retried every 10 s and never touches the Flux socket or its lines;
  - without labels, `ThemSplitter` splits at pauses only and holds nothing back.

  One latent bug: when Flux's final message carries words without times, the final line is built from the previous partial's words. The last words of the turn are then lost; this was reproduced offline ("What is your" kept, "notice period?" lost). Flux sent times on 1,262 of 1,262 words in the 27 Nov investigation, so this is not a cause today, but it is cheap to guard (F8).
- **Reconnects and stalls.** A socket that closes, stalls (no message for 3 s while there is sound), falls 5 s behind, or cannot get a token moves the channel to the on-device engine. The last 10 s of audio are replayed into it, and Deepgram is retried after 1, 2, 5, 10, then every 30 s, taking the channel back after 30 s healthy at a pause. None of this happened in 33 minutes. Speech older than the 10-second store is shown as a gap.
- **Token expiry.** No issue: Deepgram needs the temporary token only to open the socket ("You only need the temporary token to be valid during the initial websocket connection").
- **Deepgram concurrency** (Deepgram's rate-limit page, read 30 Nov):
  - 150 concurrent streams for Nova-3 and for Flux (Pay as You Go);
  - **streaming diarization only 50 (25 in the EU region)**.

  Each call now holds 4 sockets, one of them a diarization socket. This only matters with more than 25 calls at once; worth knowing if the team grows. The docs also cap *secondary self-serve projects* at 1 concurrent stream: confirm in the Deepgram console that the key's project is the main one.
- **Keep-alive.** The app never sends Deepgram's KeepAlive. It doesn't need to: the worklet sends audio, silence included, every 80 ms, and the 75-second silence passed without a close.
- **"You" channel.**
  - **Device changes:** every `devicechange` re-opens the default microphone, even when the default did not change. Meeting apps and Bluetooth fire these often; each re-open is a short break in "You" audio (F9).
  - **Echo gate:** the coupling gate silences 100 ms microphone chunks that the other side's echo explains. A quiet "You" talking over a loud "Them" on laptop speakers can lose words; by design.
  - **The microphone's Flux voice stream** reopens itself and never affects the transcript.
- **"Them" on Windows (system loopback).** It hears only the **default output device**:
  - a change of the default is detected and the capture re-opened (Batch C, P1-5);
  - **but a meeting app set to play to another device is never heard.** With Bluetooth headsets the call's audio often moves to the "Hands-Free" endpoint, a different device.
  - The "can't hear the other side" notice needs 60 s of silence while you speak, so a short gap goes unnoticed.
- **"Them" on a Mac.** Electron's CoreAudio tap (macOS 14.2+) needs "Screen & System Audio Recording". Whether it follows a meeting app's own output device was not testable here: it is in the Mac script (part 4).
- **Stereo.** The worklet uses channel 0 only. A source that puts speech only on the right channel would be lost. Unusual for meeting apps; noted, not a likely cause.

## 3. Recent releases as suspects

| Release | Involved? | Evidence |
|---|---|---|
| A1 press never waits, one in-place update (ADR-0132, 27–28 Nov) | **Yes, "answer changes / appears late".** | 30 of 62 presses were re-asked, mostly presses made *after* the question ended: Flux's final adds the last words, which the rule reads as "they went on". The first answer is cancelled mid-stream (20 of 42) and replaced about 3.1 s (p50) after the press. About +48% answer requests. |
| A4, A5, A7 (12-word card question, never split a sentence, key terms everywhere, call memory; 28 Nov) | No sign. | No press or transcript effect measured. Call memory ran 19 times in 32 min; it does not count toward the daily limit. |
| Speaker labels (ADR-0138, 29 Nov) | Not for lost lines. | The labeller is independent of Flux; 0 lost lines with it on. It adds a fourth socket (diarization limit above) and the latent final-words bug (F8). |
| Mac ⌘ keys (ADR-0139, Mac 1.8.3, 29 Nov) | Possibly, Mac only. | Registration code is the same as Windows apart from ⌘ and Ask AI. On a Mac, ⌘↵ / ⌘← / ⌘= clash with other apps, and Carbon hot keys are not exclusive: another key app can take the press silently. A Mac still on 1.8.2 holds ⌃ keys while every screen now shows ⌘, so ⌘↵ works only with Paramount AI in front. Check the version first (Mac script, part 0). |
| Tolerant hidden-line reader (ADR-0143, deployed about 21:00, 30 Nov) | **It fixes a cause.** | Before it, 18 of 270 replies (7%) ended as empty cards and 31 (11%) needed a silent retry; after, 3 and 8. Our run 2: 1 empty in about 75. All team calls on 28–30 Nov ran before it. |
| Voice-assistant fix being released now (ADR-0144, the other session's branch) | Related, helps one case. | It stops a line written from silence keeping the key on "the other person" in a solo session, and lets a press wait for the user's first words. It does not cover the opposite case: the other side **is** speaking but has no transcribed line in 2 minutes (F3). Coordinate F3 with it. |

## 4. Diagnostics

### What is recorded today

The call timing log (`core/live/callTimings.ts`), ids, codes and times only:
- **Always:**
  - each final line's speaker, times and engine;
  - each answer's trigger, status and timings;
  - the speech worker's backlog once a second;
  - call notices;
  - the echo canceller's state.
- **With "Timing trace" on (off by default):**
  - press and press decision;
  - socket open, close and failover;
  - gaps and turn events;
  - token fetch;
  - the clock;
  - empty answers and press updates.

**Why it cannot diagnose a desktop call today:**
1. **Settings opens in the system browser on desktop** (`desktopKeepsPage()`). Both the "Timing trace" switch and "Call timing log" download live there, but the log is in the *desktop app's* localStorage. So a desktop user can neither turn the trace on nor download the log.
2. **The log is written only at End.** A crash, reload or force-quit loses the whole call.
3. Caps: 2,000 entries per kind (the once-a-second backlog fills that in 33 minutes) and 6,000 trace events (run 2 used 5,137 in 33 minutes, mostly the `buffered` event every second per channel).
4. **The desktop shell writes no log file.** Its `console.info` lines (keys taken at call start, page load failures) go nowhere in an installed app.
5. Not recorded at all:
   - that a hotkey reached the page (only the decision);
   - the shell's key status for the call;
   - `devicechange` re-opens;
   - window reloads and crashes;
   - sleep and wake.

### Proposed minimal diagnostic events (design only)

Ids, codes, counts and times only. On for every call, not behind the trace switch. Kept small: no per-second events.

| Event | Fields | Where |
|---|---|---|
| `hotkey` | action, via (`global` / `page`), deduped (bool) | `platform/desktop.ts` onHotkey |
| `hotkeys-set` | on, taken actions (codes) | `platform/desktop.ts` after `setHotkeysEnabled` |
| `press` / `press-decision` | (exists) + `target` (them / you) | `useLiveAnswers.ts` |
| `answer-shown` | answerId, ms from press to first word / done; `replaced` (A1) | `useLiveAnswers.ts` |
| `answer-empty` / `answer-error` | answerId, code, retry | (exists as `empty-answer`) |
| `socket-open` / `socket-close` / `failover` / `recovered` | channel, code, reason, ms | (exist; move out of the trace switch) |
| `channel-quiet` | channel, ms, meter heard sound (bool), words arrived (bool) | `ChannelSilence`: once per stretch of 20 s+ without words while the meter had sound, or without sound at all |
| `device-change` | mic re-opened (bool), output changed (bool), them re-opened / failed | `LivePage.tsx` device watch |
| `page` | load, reload, visibility hidden / shown, `pagehide` | `LivePage.tsx` |
| Desktop shell, to a small rotating file (needs a desktop release) | hotkeys on/off with taken accelerators; `did-navigate`; `render-process-gone`; `unresponsive`; `powerMonitor` suspend / resume / lock / unlock; app version | `main.ts`, `userData/logs/shell.log`, at most 1 MB |

Also:
- the log is saved every 30 s and at `pagehide`, not only at End;
- the backlog is kept as a summary per minute;
- `buffered` is noted only when it rises above 1 s;
- the log can be downloaded from the call itself (the overlay's ⋮ menu and the call window), so it works on desktop.

## 5. Fix plan (prioritised)

| # | Fix | Effort | Risk | Desktop release? |
|---|---|---|---|---|
| F1 | **Diagnostics we can read.** Always-on light events (section 4); saved every 30 s and at `pagehide`; a "Download call log" item in the overlay's ⋮ menu (desktop) and the call page (browser); the trace switch also there. | 1 day | Low (codes and times only; storage capped) | No (web) |
| F2 | **A1 update only when the other side really went on.** Count as "went on" only words that *start* after the press (or after their newest line's end at the press), not words the final added to the line already pressed; or skip the update when the newest line was a question already finished. Re-measure with `long-call.spec.ts`: expect updates only for presses made mid-question. | 0.5 day | Medium (press behaviour; needs the press eval group) | No |
| F3 | **The Answer key keeps answering the other side while their *audio* is present.** `pressTarget()` = 'them' when their meter had sound within 120 s (ADR-0144's `AudibleTimeline` already records this), not only when a line was transcribed. Coordinate with ADR-0144 (same function). Also say on the card when a press answered your own words. | 0.5 day | Low–medium | No |
| F4 | **Say what a press did, every time.** Briefly highlight the card a press showed again ("Showing the earlier answer" exists, but it is easy to miss on the overlay). The overlay shows the press's decision for 2 s. | 0.5 day | Low | No |
| F5 | **A taken key is retried during the call** (Windows: every 10 s, re-register keys that failed; report when one comes free). On a Mac, the Hotkeys page and the overlay's lasting warning name the apps known to clash (ParakeetAI, Raycast, Alfred). | 0.5 day | Low | **Yes** (shell) |
| F6 | **Windows: tell the user when "Them" hears nothing at the start.** Within 20 s of Connect, if the other side's meter has had no sound while "You" spoke, show "Paramount AI hears your default speakers: set the meeting app's speaker to Default" (the 60 s rule stays for mid-call). | 0.5 day | Low | No |
| F7 | **Shell log file** (section 4, last row). | 0.5 day | Low | **Yes** |
| F8 | ThemSplitter: when the final's words are fewer than its transcript's, use the transcript for the last line (the latent bug). | 1 h | Low | No |
| F9 | `devicechange`: re-open the microphone only when the default microphone really changed (compare its groupId), not on every event. | 2 h | Low | No |
| F10 | Quiet the false "mic silent" notices: none in the first 30 s, and none while the user is plainly listening (the other side just started after a long silence). | 2 h | Low | No |

Order: F1 first (so the next bad call can be read), then F3 and F2 (the two press causes measured here), then F4, F6 and F9. F5 and F7 go into the next desktop release (Windows 1.7.7 / Mac 1.8.4). The latency and press changes (F2, F3) need the press eval group and a `long-call.spec.ts` re-run (about $1.30 each).

## 6. What to collect on the next call that misbehaves

Until F1 ships:
1. **Write down the time (to the minute) of every press that did nothing**, and what the overlay showed: no change, "Showing the earlier answer", "Nothing new", "Already answering", or an answer to your own words.
2. **Note the call app, the app version** (Windows: tray → About; Mac: menu → About), **and the speaker and microphone devices**: Bluetooth or not, and whether the meeting app's speaker is set to "Default".
3. **If "Them" lines go missing:**
   - Windows: open Sound settings and note whether the meeting app plays to the default device.
   - Mac: check System Settings → Privacy → Screen & System Audio Recording.
4. Do not reload the call window: that ends the call and its log.

After F1 ships: right after End, use ⋮ → **Download call log** in the overlay and send the file (ids and times only, no words).

On a Mac, run `docs/testing/mac-live-reliability-check.md` once (25 minutes) and send its table.

## Method and cost

| What | Paid |
|---|---|
| `long-call.spec.ts` run 1 (harness fault for "Them") | Deepgram about $0.90, Claude 34 requests |
| `flux-direct.spec.ts`, 5 minutes of audio | about $0.04 |
| `long-call.spec.ts` run 2 | Deepgram about $0.90, Claude 82 requests (fast model) |
| `desktop-hotkeys.spec.ts` on Windows 1.7.6 | not run (no test account), $0 |
| **Total** | **about $2.5–3** of the $5 approved: Deepgram about $1.85, Claude about $0.5–1. This is an estimate; the Console and Deepgram dashboards have the exact figures. |

Not tested: sleep and wake, Bluetooth changes and Mac anything on this Windows laptop (the Mac script covers them); a real meeting app's audio on Windows; production's real call logs (none can be exported from desktop today, see F1). A read-only query of the daily request counts (`usage_day`) was not run (database access was not part of the approval): check Admin → Usage for any account near the 300-per-day limit on the days of the bad calls. Answer updates, empty retries and automatic answers all count toward it; call memory does not.
