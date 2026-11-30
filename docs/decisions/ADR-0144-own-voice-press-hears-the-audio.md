# ADR-0144: The personal voice assistant listens to the audio: silent "Them" words don't count, and a press right after you speak waits for your words

- **Status:** Accepted (30 Nov 2026, the developer's bug brief: "the personal voice assistant is not working on Windows 1.7.6")
- **Date:** 2026-11-30
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 (Trigger) (version 4.75.0)
- **Supersedes / superseded by:** amends ADR-0123 §1 (who Ctrl+Enter answers) and §3 (the wait for the user's last words). No change to the prompt, the server, the desktop shell, the bridge or the keys.

## Context

On their own (no one else on the call), the developer asked questions aloud on Windows 1.7.6 and pressed the key: nothing was answered.

Reproduced on production on 30 Nov 2026 with `tests/e2e-prod/own-voice.spec.ts`. Chromium played a Windows text-to-speech track into the microphone ("Hey there.", then three questions 10 s apart). The shared "meeting" tab played only a faint hiss, so the other side was connected but nobody spoke. Headless Chromium's captured tab audio turned out not to be silent; see Consequences. Seven runs, four presses each. Two failures:

1. **Words from a silent other side (stage b, solo detection): 3 of 7 runs.** Deepgram Flux, which transcribes "Them", wrote words for a tab playing only hiss ("Yes, Sarah, you are there.", "Joe"). ADR-0123 treats any "Them" words in the last two minutes as "on a call", so Ctrl+Enter answered "the other person" for the next two minutes. One run sent the made-up words as their question. Others re-showed that card ("shown-existing") or did nothing. The user's own questions went unanswered. The transcript showed "Them" lines the user never heard.
2. **A press before the user's words are transcribed (stage c): 5 of 7 runs.** For a short phrase, Nova-3 (the "You" model) sends nothing until its final result. Measured: 0.7–0.9 s after the words end. A press 0.3 s after "Hey there." found no "You" words and said "Nothing of yours to answer yet" at once. ADR-0123's 1.5 s wait applied only to words already shown in grey. The same gap after an answer made the press re-show the earlier card instead of answering the new words.

Everything after the press worked. With words present, the request went out with the whole line (mode `chat`, HTTP 200), and the answer streamed onto the card through ADR-0143's reader in every run that sent one. The microphone path also worked: one Nova-3 socket, interim and final results for every phrase.

**Regression check.** The code that decides a press (`ownQuestion.ts`, `useLiveAnswers.ts` `ownQuestion()`) is unchanged since the ADR-0123 amendment (`ad4de70`, 27 Nov). The releases since then do not touch either failure:

- A1/A4/A5/A7 (`130dc22`, `8d7e050`) change only the other-person press and the key terms.
- ADR-0138 (`b18bd58`) adds the labeller socket and splits "Them" turns. The made-up lines above each ended with a Flux EndOfTurn, so the earlier code would have kept them too.
- ADR-0139 (`c1f85d4`) changes Mac keys only.
- ADR-0140 and ADR-0143 change the server's prompt and reader.

No commit was found that broke this. Both failures have been in the design since ADR-0123: it assumed a "Them" line means real speech and that words exist when the key is pressed. Whether they show up depends on timing and on what the other-side source carries. That explains why it worked when tested after ADR-0123. Running the same check on the 27 Nov deployment was attempted, but it never got past the on-device speech model download on a fresh profile in 10 minutes, so it could not be compared.

## Decision

Web only. The rules read the call's audio meters, which the page already measures every 50 ms for the level bars. They never read audio or words.

1. **The meters' memory** (`core/audio/audible.ts`, `AudibleTimeline`). For each channel the page keeps the stretches of time with sound over the last three minutes. LivePage feeds them from each meter reading and keeps them across reconnects.
   - **Other side:** sound means any level above the meter's floor (−60 dBFS). This is far below the silence warning's −55 dBFS, because a teammate's real call had the other side's words under that level (ADR-0082).
   - **Microphone:** sound means the silence warning's level (−55 dBFS).
   - With no meter reading at all (the simulated-call harness, a page without meters), every question answers "yes", so nothing changes.
2. **Who Ctrl+Enter answers** (ADR-0123 §1 amended, `pressTarget()` / `lastThemSpeech()`). A "Them" line counts as the other side speaking only if their meter had sound during the line or within 1.5 s of it. Words written from silence never make the press answer "them". The bar 2 hint (`usePressTarget()`) uses the same rule. Real speech, from a meeting or a video, counts exactly as before.
   - **"[audio gap]" markers never count.** When the "Them" Deepgram socket fails over, the transcript adds a marker line for the lost audio (ADR-0076 rule 8). The other person's press already skipped these markers, but ADR-0123's rule counted them. On production (30 Nov, after the first deploy of this ADR), presses landed on the other-person path and ended "nothing-new": the target rule saw a "Them" line that the press itself did not. One failover on a solo session, for example a network blip, made Ctrl+Enter answer "them" for two minutes. This bug predates this ADR and also applies to the desktop apps.
3. **A press right after the user spoke waits for the words** (ADR-0123 §3 amended, `mayStillBeTranscribing()`). This applies to Ctrl+Enter on your own and to Ctrl+Shift+Space. If the press finds no new words of the user's, but the microphone had sound within the 2 s before it, it waits for the words. It shows "Finishing the question…" after 150 ms and waits at most `OWN_FIRST_WORDS_MS` = 3 s. Grey words then wait for their final as before, and the final is sent. If no words come, it shows the same notice as before ("Nothing of yours to answer yet…") or the earlier card. A second press sends at once. If the microphone was quiet, the press decides at once, as before.
4. **The user's own question is never dropped on a first "nothing to answer"** (`useLiveAnswers.ts` `ask()`, onMeta). This covers spoken, typed and voice questions (mode `chat`). After the first two rules were deployed, every press reached the right words. Even so, the fast model sometimes labelled "Tell me a fun fact about octopuses." as type `none` with no answer text: 3 of 8 production runs, 34 output tokens, the hidden line only. The page then removed the card and said "Nothing to answer". ADR-0143's reader passed the model's label on correctly, so the cause is the model, not the reader. Now a first `none` reply to the user's own question is left unlabelled. With no answer text, it is asked again once, silently, the way an empty reply is (ADR-0112). A second `none` is dropped with the notice, as before. Screenshots, the other person's questions and auto-answer are unchanged.
5. **Still never automatic**, still mode `chat`, still no prompt change. The trace's `press-decision` gains `waitedMs`, a number, and an `own-none` event marks a rule 4 retry.

## Consequences

- On your own, a silent or near-silent other-side source no longer takes Ctrl+Enter away from the user.
- A press made right after speaking answers the words just said, about 0.5–1 s later, instead of "nothing to answer".
- A press with nothing new to answer, made within 2 s of sound on the microphone, says so (or re-shows the earlier card) up to 3 s later than before. In a noisy room the microphone may count as "heard" more often, so the notice or card can come up to 3 s later. A second press skips the wait.
- On a real call whose other-side audio stays under −60 dBFS the whole time, Ctrl+Enter would answer the user instead of the other person. Speech that quiet is not expected in practice. The bar 2 hint shows who the key answers.
- Made-up "Them" lines still appear in the transcript and go to Claude as call context. Hiding them is left out on purpose: a wrong guess would hide what someone really said.
- **A source with real non-speech sound still counts as the other side.** The production check runs headless Chromium, and there the shared tab is never silent: a tab playing digital zeros measured about −48 dBFS average with −22 dBFS peaks, whether or not audio processing was on (30 Nov 2026). Flux wrote words for that sound ("Two six eight six…"), and the meter correctly showed sound. Under ADR-0123 a sound such as a video counts as the other person, so those runs still answered "them". Every run without such lines answered all four presses. On a real computer, a source playing nothing gives no sound. The desktop apps capture system audio with no processing (ADR-0062). The browser asks for Chrome's default processing on a shared tab (auto gain, noise suppression and echo cancellation all on, per `track.getSettings()`). Follow-ups, not in this change: ask for no processing in the browser too, as ADR-0062 argues for the desktop, and measure Flux word confidence on lines like these.
- No desktop release is needed: Windows 1.7.6 and Mac 1.8.3 load the new site.
- A first "nothing to answer" for the user's own question costs one more fast-model request (well under a cent), and the answer arrives about a second later.

## Alternatives considered

- **Hide "Them" lines with no sound in the transcript.** This also cleans the transcript, but a wrong threshold would hide real words from the user and from Claude. Rejected for a same-day fix; the press rule alone fixes the failure.
- **Count the other side only after N words or several lines.** Rejected: the made-up turn had 5 words, and a real "Hi, can you hear me?" is fewer.
- **Wait for words on every press with nothing new.** Rejected: it would delay the "nothing yet" notice and the earlier card by 3 s even when the user had not spoken.
- **Use the voice stream (Flux on the microphone, ADR-0101) for the press's words.** It is faster, but the press would then read words that are not in the transcript. That is a larger change.

## Validation

- **Unit:** `tests/unit/core/audio/audible.test.ts` (stretches, slack, thresholds, ageing, no meter) and `tests/unit/core/answer/ownQuestion.test.ts` (silent "Them" lines left out with the meter and counted without it; `mayStillBeTranscribing()`).
- **Integration** (`tests/integration/sim-calls.spec.ts`, with the harness's test-driven meters `?hearing=1`):
  - Words from a silent other side leave the hint on You, and Ctrl+Enter answers the user's question (mode `chat`). Real speech on their meter makes it answer them.
  - A press right after speaking with no words shown yet, then grey, then final, sends "HEY THERE." once.
  - After an answer, Ctrl+Shift+Space pressed right after a new question sends the new words, not the earlier card.
  - A press with a quiet microphone still says "Nothing of yours" at once.
  - 8 of 8 passed with `--repeat-each=4`. All ADR-0123 tests still pass.
- **Production:** `tests/e2e-prod/own-voice.spec.ts`, before and after the deploy (results in `docs/deploy/own-voice-release.md`).
- No change under `apps/web/src/server` and no prompt change, so no eval group is affected and no paid eval runs.
