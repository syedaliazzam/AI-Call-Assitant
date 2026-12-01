# Release: every press says what it did; earlier and fewer audio warnings; the microphone re-opened only when it changed (web only, 1 Dec 2026)

ADR-0148; architecture 4.79.0. Web only: Windows 1.7.6 and Mac 1.8.3 load the new site with no update. No prompt or server change, so no eval group was affected and no eval ran.

- **Rollback target, recorded before the deploy:** production was `https://kite-call-assistant-2b69a3g64-paramount-intelligence.vercel.app` (`dpl_DwZib5DmFCHk94UxfUNr5fcCBLsj`, `main` @ `c3ea6b3`, ADR-0147).
- **Rollback:** `vercel rollback https://kite-call-assistant-2b69a3g64-paramount-intelligence.vercel.app --yes`, from a folder linked to `kite-call-assistant`. After a rollback, new deploys need `vercel promote`. Alternatively, revert merge `2c6137c` on `main` and deploy.

## Deploy (1 Dec 2026)

| Deploy | `main` | What it added |
|---|---|---|
| `kite-call-assistant-q98ozw3ka` (`dpl_6gdPYfe8jchjGqGmLu7V8ZjwxFLZ`) | `2c6137c` | F4 a fresh press notice first on the overlay's warning line, and "Already answered"; F6 "can't hear the other side" after 20 s when that side was never heard; F9 the microphone re-opened only when the default changed; F10 the microphone warning after 30 s with 10 s of the other side's talk. |

## Checks

- Lint, typecheck, unit tests (web 3,148, desktop 348) and the production build passed.
- Integration `sim-calls` and `live`: 60 passed, 4 skipped (as before), 1 failed when run with the rest. The failure was `live.spec.ts:703` (microphone denied and model download failed, not touched by this change). It passed when run alone.
- **Production end-to-end** (`tests/e2e-prod/call-feedback.spec.ts`, Chromium, disposable account, deleted afterwards):

  | Check | Result |
  |---|---|
  | F6: the other side's share plays nothing while the microphone speaks | "Can't hear the other side" noted **20 s** into the call (60 s before) |
  | F10: the user only listens to two short questions for 50 s | **No** microphone warning (the investigation's run had one 6 s in) |
  | F4: three Ctrl+Enter presses (one answer, then two with nothing new) | The overlay's warning line showed a **new notice line for each** of the last two, over the lasting "use headphones" hint shown before them |

- F9 (device changes) cannot be produced in a headless browser: covered by unit tests (`deviceWatch.test.ts`).

## For the team: what to look for

**Windows and Mac**, after closing and reopening Paramount AI so it loads the new site:

1. **Press feedback.** In a call, after an answer, press the Answer key again with nothing new said.
   - Expected: the overlay's message line shows "Showing the earlier answer — nothing new was asked since." for a few seconds, even if another message (for example "Speakers echoing — use headphones") was there.
   - Press again: the line flashes in again.
2. **The other side not heard (Windows).** In a test call, set the meeting app's speaker to a device that is **not** the Windows default, then talk.
   - Expected: within about 20 s, "We can't hear the other side — check the audio source", with the advice about the default speaker.
3. **No false microphone warning.** Listen to the other person ask a short question without speaking.
   - Expected: no "We can't hear your microphone".
4. **Devices.** Connect or disconnect Bluetooth headphones mid-call.
   - Expected: your own lines keep coming. A short break happens only when the default microphone really changes.
