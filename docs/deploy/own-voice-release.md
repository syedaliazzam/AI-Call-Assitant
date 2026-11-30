# Release: the personal voice assistant listens to the audio (web only, 30 Nov 2026)

ADR-0144; architecture 4.75.0. Web only: Windows 1.7.6 and Mac 1.8.3 load the new site with no update, so no desktop build was needed. No prompt or server change, so no eval group was affected and no eval ran.

- **Rollback target, recorded before the first deploy:** production was `https://kite-call-assistant-2d7kz7h1r-paramount-intelligence.vercel.app` (`dpl_HR2NPwXZsNNnJPm1R8DEZB3Mavz5`, `main` @ `42ca285`, ADR-0143).
- **Rollback:** `vercel rollback https://kite-call-assistant-2d7kz7h1r-paramount-intelligence.vercel.app --yes`, run from a folder linked to `kite-call-assistant`. After a rollback, new deploys need `vercel promote`. Alternatively, revert the three merges on `main` (`git revert -m 1 b0a20e2 edca2ab ceb8666`) and deploy.

## Deploys (30 Nov 2026)

| Deploy | `main` | What it added |
|---|---|---|
| `kite-call-assistant-6zx28h72k` (`dpl_2S7XR74CJmfmtp28FQVKgQk6zRo4`) | `ceb8666` | Silent "Them" words don't count; a press right after speaking waits for the words. |
| `kite-call-assistant-77h1zy2b6` (`dpl_6aF9G1qyYWfqwp1GJGLkLqvTCyCX`) | `edca2ab` | "[audio gap]" markers never count as the other side (found on production after the first deploy). |
| `kite-call-assistant-dpabb1q6i` (`dpl_8ZLzo17VVKVJAChH2Ypmy4FM2jVo`), **current** | `b0a20e2` | The user's own question is asked again once on a first "nothing to answer". |

Later commits on `main` change docs and code comments only.

## Checks

- Lint, typecheck, unit tests (web 3,128, desktop 348) and the production build passed.
- Simulated calls (`sim-calls.spec.ts`): 19 passed, including the three new ADR-0144 tests (8 of 8 with `--repeat-each=4` for the first two). One failed: "f) Batch D … grey re-asked once in place". It fails the same way on `origin/main` without this change; it covers the other person's press and predates ADR-0144.

## Production voice-assistant check (`tests/e2e-prod/own-voice.spec.ts`)

Setup:

- Headless Chromium on Windows, a disposable test account (deleted afterwards).
- A Windows text-to-speech track played into the microphone: "Hey there.", "What is the capital of France?", "Explain in one sentence how a binary search works.", "Tell me a fun fact about octopuses.", 10 s apart.
- Presses: Ctrl+Enter 0.3 s after the first two lines, Ctrl+Enter 3.5 s after the third, Ctrl+Shift+Space 0.3 s after the fourth.
- Real Deepgram and real Claude (fast model). Numbers only, never words.

| Production | Runs | All 4 presses answered | Press before any "You" word (q1) | Press went to the other person |
|---|---|---|---|---|
| Before (ADR-0143) | 7 | 0 of 7 | 2 of 7 answered | 3 runs (Flux words for the shared tab) |
| After all three fixes | 3 | 2 of 3 | answered in every run without "Them" words | 1 run (see below) |

Across the runs after the press fixes, every run with no "Them" words answered all its presses. In those runs, 0.3 s presses with no words shown yet were sent with the whole line, 0.3–0.9 s after the press.

The remaining failures come from the test itself. In headless Chromium, the captured "meeting" tab is never silent: a tab playing digital zeros measured about −48 dBFS average with −22 dBFS peaks. Flux sometimes writes words for that sound, for example "Two six eight six…". Under ADR-0123 that counts as the other side. On a real computer with nothing playing there is no such sound: the desktop app's system-audio capture has no processing.

Spend: about 26 runs of 4–5 fast-model requests each, plus warm-ups and call memory. The estimate is well under $0.10. These runs are not logged in `eval-results/spend.jsonl`, which records evals only. The month's logged eval spend before this work was $31.96 of the $100 limit.

## For the team: test the voice assistant

**Windows (desktop app 1.7.6; no update needed, the app loads the new site)**

1. Close and reopen Paramount AI, so it loads the new site.
2. Start a call on any session, alone. Don't play videos or music; the overlay's bar 2 hint should show **You** next to Ctrl+Enter.
3. Say "Hey there." and press **Ctrl+Enter** straight away, before the words appear. You should see "Finishing the question…", then a short reply on a card labelled **Your question:**.
4. Ask "What is the capital of France?" and press **Ctrl+Enter** at once. You should get an answer about Paris.
5. Ask "Tell me a fun fact about octopuses." and press **Ctrl+Shift+Space**. You should get an answer, never "Nothing to answer".
6. Press Ctrl+Enter again without speaking. You should see the earlier card again ("Showing the earlier answer"), and nothing new is sent.
7. Play a YouTube video with speech for a few seconds. The hint should switch to **Them**, and Ctrl+Enter answers the video's words, as before. Two minutes after the video stops, the hint switches back to **You**.

**Mac (desktop app 1.8.3)**: the same steps with **⌘ Enter** and **⌘ ⇧ Space**.

If something fails, note the step, what the card or notice said, and the time. Ids and timings are in the call's timing trace (Settings → Timing trace).
