# ADR-0159: One remote person keeps one speaker label

- **Status:** Accepted (2 Dec 2026, the developer's brief "Fix 8")
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §4 (speaker labels) (version 4.83.0)
- **Supersedes / superseded by:** amends ADR-0138 (speaker labels on the "Them" channel)

## Context

The test call had two audio sources: a teammate on the mic, the developer on the other side. The other side showed as "Speaker 1", "Speaker 2" and "Interviewer". The extra labels were on very short lines ("Okay.", "Yeah.", "The.").

There were two causes.

1. **Every new Deepgram speaker got a voice number at once.** `SpeakerLabels` gave one on the first labelled word, so a one-word flicker of the labeller became a new person. `splitWords()` only smoothed a short run that sat *between* two runs of the same other voice. A short run at the start or end of a turn kept its own voice.
2. **A line with no voice showed the other side's general name.** In a call with several voices, a "Them" line whose voice was not known yet (a grey line, or one from before the labels arrived) showed the session's other-side name ("Interviewer") instead of a speaker. It looked like a separate person, even after the user renamed a voice.

## Decision

- **Voice numbers** (`SpeakerLabels`, `core/transcript/voices.ts`):
  - A Deepgram speaker gets a voice number only after one continuous stretch of at least `NEW_VOICE_MIN_WORDS` (4) words and `NEW_VOICE_MIN_MS` (1.5 s), with no pause of 2 s.
  - The first speaker of the call is numbered at once.
  - Until then, its words belong to the current or most recent voice (`nearestVoice()`).
- **Short runs:** `splitWords()` gives a short run (fewer than 3 words, or under `SHORT_RUN_MS` = 1.5 s) the voice of the run before it, or of the run after it when it comes first.
- **No separate person:**
  - `fillVoices()` gives a "Them" line or turn with no voice the voice of the newest "Them" line before it, or else the first after it.
  - It is used by the live transcript (`TranscriptBubbles`), the review (`ConversationSection`), the TXT/PDF download, and what goes to the model (`whoOf()`).
  - A renamed voice ("Interviewer") therefore names every line of that voice.
- **Unchanged:**
  - Real calls with several people on the other side: each person who speaks a full sentence still gets a voice of their own.
  - A call with one voice keeps the plain "Them" label (or the session's name for the other side).
  - Lines already committed keep the voice they were given.

## Consequences

- Short acknowledgements no longer create extra speakers.
- A real second person's first second or so of speech is shown under the current speaker until they have said enough to tell them apart.
- A real second person's one-word interjection inside another person's turn is shown under that person.

## Alternatives considered

- **Turning speaker labels off for calls with one remote voice:** the app cannot know in advance how many people are on the other side.
- **A voice fingerprint per speaker:** not available from the labeller, and too costly for this release.

## Validation

- Unit tests: `tests/unit/core/transcript/voices.test.ts`:
  - flickers on "Okay." stay one voice;
  - two real people still get two voices;
  - a short run at the start or end of a turn joins a neighbour;
  - `fillVoices()` and `whoOf()` name a line with no voice after the nearest voice, renamed or not.
- The developer's live test.
