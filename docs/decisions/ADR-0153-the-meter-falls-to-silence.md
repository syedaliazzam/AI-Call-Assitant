# ADR-0153: The meter falls back to silence, and "audible" uses a threshold over a short window

- **Status:** Accepted (1 Dec 2026, the developer's brief: "Fix 4: the sound meter never decays to exactly 0")
- **Date:** 2026-12-01
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.1 (Trigger) (version 4.82.0)
- **Supersedes / superseded by:** amends ADR-0144 §1 (the other side's audible level)

## Context

ADR-0144 counts a "Them" line as the other side speaking only with sound on their meter around it, "sound" meaning any level above 0 (`THEM_AUDIBLE_LEVEL = 0`). ADR-0146 reads the same timeline for their last sentence-long sound.

The meter's smoother (`LevelSmoother.update`, `value += (level − value) × factor`) only ever moves part of the way towards a new reading. After any sound, falling towards 0 it never reaches 0: it stopped at about 1.5e-323 and stayed above 0 (checked over 200,000 readings, about 2.8 hours). So after the other side's first sound they counted as audible for the rest of the call: every later line "had sound", their last long sound was always "now", and ADR-0144's protection (words written from silence don't make a solo session look like a call) no longer applied after the first sound. Investigation of 1 Dec 2026.

## Decision

Web only.

1. **The meter lands on silence** (`core/audio/levels.ts`): a falling level within `SMOOTHER_FLOOR` = 0.001 of its target (about 0.05 dB on the meter) is set to it. The bar looks the same; it now ends at exactly 0.
2. **A real threshold over a short window** (`core/audio/audible.ts`): the other side's readings are averaged over `THEM_AUDIBLE_WINDOW_MS` = 250 ms (five 50 ms readings) and count as sound above `THEM_AUDIBLE_LEVEL` = 0.02 (about 1 dB above the meter's −60 dBFS floor, about −59 dBFS). Quiet speech still counts, as ADR-0144 intended (a teammate's real call had the other side's words under the silence warning's level); a single blip or the last of the meter's slow fall does not.
3. **The microphone's timeline is unchanged** (`MIC_SOUND_LEVEL` = 0.1, each reading on its own), so the voice assistant's own-words rules behave as before. `AudibleTimeline` takes the window as an option; only the other side's uses it.

## Consequences

- After the other side stops speaking, they stop counting as audible within about a second and a half (the meter's fall plus the window), so ADR-0144 and ADR-0146 work for the whole call again: a line written from silence later in a solo session does not turn Ctrl+Enter to "the other person", and the 2-minute on-call window can end.
- Nothing else about who Ctrl+Enter answers changes.

## Alternatives considered

- **Only snap the smoother to 0, keep "above 0".** A single stray reading would still count as sound; the window and threshold make "audible" mean sound, as the brief asks.
- **Use the silence warning's level (0.1).** Too high: real quiet speech from the other side was measured under it (ADR-0082).

## Validation

- Unit: `levels.test.ts` (the smoother falls to exactly 0 and still rises at once); `audible.test.ts` (after ten seconds of speech and a minute of silence through the real smoother, the other side is not audible a minute later, their last long sound is the real one, and their real words still count; quiet speech counts; a blip or a vanishing tail does not; the microphone's timeline is unchanged). The existing ADR-0144/0146 tests are unchanged and pass.
