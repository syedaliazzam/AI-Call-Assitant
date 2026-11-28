# ADR-0138: Speaker labels for "Them"

- **Status:** Accepted (released 29 Nov 2026; gate results in `docs/testing/answer-eval.md`)
- **Date:** 2026-11-29
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` (4.71.0) §5, §7.1, §7.2
- **Supersedes / superseded by:** none

## Context

"Them" is the computer's audio, so every remote person is one stream. On a real call two people were one "Them" with blocks of up to three minutes. The investigation (`docs/investigations/2026-11-27-them-speaker-labels.md`) measured that Flux has no diarization and almost never ends a turn with several voices (64 of 66 speaker changes inside one turn), and that Nova-3 streaming diarization labels each word (99% on two voices, 93–99% on three, 66% on four, 75% with overlaps; synthetic voices) with no added latency.

## Decision

- A third Deepgram socket, the **labeller**: Nova-3 with `diarize=true`, fed the same "Them" audio as Flux and used only for each word's speaker (`core/stt/cloudStt.ts` `openLabels()`, `core/stt/deepgram.ts` `LabelAssembler`). Flux keeps the words and its turn events, and now passes each word's times.
- `core/transcript/voices.ts`: labels are matched to Flux's words by time (overlap, else the nearest within 300 ms); voices are numbered 1, 2, 3… in the call by first appearance (a new labeller socket gets new numbers); a run of fewer than three words between two runs of one other voice is read as that voice; a turn is split at each speaker change and at pauses of 2 s or more. A finished run is committed as a final line during the turn once its labels are final (or a pause ended it); the rest stays grey.
- Lines keep their voice (`Utterance.voice`, `StoredUtterance.voice`); two voices never merge, and a voice change or a 2 s pause starts a new block.
- Names: with two or more voices, "Speaker 1", "Speaker 2"… (`voiceName()`); renamed in place, during the call (live transcript) or after it (session page), kept per call (`StoredCall.voiceNames`) and used in the overlay, the TXT/PDF downloads and Drive files, the notes and the answers. A call with one voice reads exactly as before.
- Claude reads lines as "Them (Speaker 2):" / "Them (Simon):" (`CallLine.who`, `speakerLabel()`), so the rules' meaning of "Them" holds; a call with one voice sends the same bytes as before.
- On for everyone by default (the developer's decision, 29 Nov 2026); Settings → Transcription → **Speaker labels** turns it off per account on the device; `KITE_STT_DIARIZE=off` on the server switches it off for everyone (the kill switch).
- Web only: the sockets are opened by the page; no desktop release.

## Consequences

- Cost: about +$0.0068 per call-minute (about $0.41 per call-hour) of Deepgram while it is on.
- Real voices separate worse than the synthetic ones measured; four or more people, and overlapping speech, merge or split voices. The user can rename voices; a voice that is really two people stays one name.
- Not done: marking a speaker as "my teammate" (optional in the request; a later step).

## Alternatives considered

- Switching "Them" to Nova-3 with diarize: cheaper, but first words about 0.7 s later, no Flux turn events, and it would silently turn off the voice-question stream.
- AssemblyAI streaming diarization: not worth switching now (investigation).

## Validation

- Unit tests (`voices.test.ts`, `speakerLabels.test.ts`, `speakerLabel.test.ts`, the token and config tests).
- Replay of the investigation's recorded Deepgram messages (invented speech) through the new code: two voices 12 true turns → 12 lines, 100% of words on the right voice, 9/9 speaker changes split; three voices 94% and 10/10; three voices over two minutes 100% and 17/17; four voices 67% and 11/13; overlaps 74% and 3/7.
- The full suite with the `speakers` group (3 invented multi-person calls) under the gate; `--prompt-hashes` shows only those 3 scenarios' prompts change.
