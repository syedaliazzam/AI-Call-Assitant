/**
 * File: apps/web/src/core/audio/audible.ts
 * Purpose: ADR-0144: remembers when a call channel's meter had sound in the last few minutes, as short stretches
 *          of time, so the press rules can ask two questions about the audio itself:
 *          1. Did the other side ("Them") make any sound around a line of theirs? Deepgram Flux sometimes writes
 *             words for a source with no speech in it (measured on production 30 Nov 2026: "Yes, Sarah, you
 *             are there." from a shared tab with no one speaking). One such line made Ctrl+Enter treat a
 *             solo session as a call for two minutes (ADR-0123), so the user's own question was not answered.
 *          2. Did the microphone hear sound a moment ago? A press made right after a short phrase can come before
 *             Nova-3 has sent any word of it; the press then waits for the words instead of saying nothing was
 *             said.
 *          ADR-0146: 3. When did the other side last speak by their meter alone (lastLongSoundAt)? Their transcript can
 *             fall behind or drop lines while their sound keeps coming; the press then still answers them.
 *          Uses meter levels only (0…1, levels.ts), never audio or words.
 * Used by: src/features/live/LivePage.tsx (fed from each meter update), src/core/answer/ownQuestion.ts (via the
 *          ChannelHearing it is given), src/features/live/useLiveAnswers.ts, src/features/live/usePressTarget.ts
 * Depends on: nothing (pure)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §6.1 (Trigger); ADR-0144, ADR-0146
 */

/**
 * ADR-0144: a meter level above this counts as audible for the other side: anything above the meter's floor
 * (levels.ts MIN_DB, -60 dBFS). Deliberately far below the silence warning's level (silence.ts SILENT_LEVEL, 0.1):
 * a teammate's real call had the other side's words under that level (ADR-0082), and real speech is never
 * entirely under -60 dBFS, while a source playing nothing (digital silence, as the desktop app hears a quiet
 * computer) reads 0. Words written for a source that does have sound (music, a chime, a test signal) still count,
 * as ADR-0123 counts any sound from the other side.
 */
export const THEM_AUDIBLE_LEVEL = 0;

/**
 * ADR-0144: a meter level above this counts as the microphone hearing someone speak (the silence warning's level,
 * about -55 dBFS: silence.ts SILENT_LEVEL).
 */
export const MIC_SOUND_LEVEL = 0.1;

/**
 * ADR-0146: on the other side's meter (the THEM_AUDIBLE_LEVEL timeline), a stretch of sound counts as them speaking
 * only when it lasts at least this long, ms: a sentence does; a notification sound or a click does not.
 */
export const THEM_SPEECH_MIN_MS = 1_500;

/**
 * ADR-0144: how far around a line its sound may be, ms. A line's times are Deepgram's word times on the capture
 * clock, and the meter's are the page's clock when the 50 ms reading was taken; they differ by the audio path's
 * delay (well under a second) and the meter's slow release.
 */
export const AUDIBLE_SLACK_MS = 1_500;

/** ADR-0144: readings closer than this join the same stretch, ms (the meter reads every 50 ms). */
const JOIN_GAP_MS = 500;

/** ADR-0144: stretches older than this are forgotten, ms (longer than the two-minute on-call window). */
export const AUDIBLE_KEEP_MS = 180_000;

/** One stretch of time with sound, ms (Unix). */
interface Stretch {
  /** The first reading with sound. */
  from: number;
  /** The last reading with sound. */
  to: number;
}

/**
 * When one channel's meter had sound, for the last AUDIBLE_KEEP_MS.
 */
export class AudibleTimeline {
  /** The stretches with sound, oldest first. */
  private stretches: Stretch[] = [];

  /** Whether any reading came at all (no meter: nothing is known, so every question answers "yes"). */
  private readings = 0;

  /**
   * @param threshold A level above this is sound (THEM_AUDIBLE_LEVEL or MIC_SOUND_LEVEL).
   */
  constructor(private readonly threshold: number) {}

  /**
   * Takes one meter reading.
   *
   * @param level The meter level, 0…1.
   * @param now   When it was read (Unix ms).
   * Called from: LivePage.tsx (onLevels, every 50 ms)
   */
  level(level: number, now: number): void {
    this.readings += 1;
    if (level > this.threshold) {
      const last = this.stretches.at(-1);
      if (last && now - last.to <= JOIN_GAP_MS) last.to = Math.max(last.to, now);
      else this.stretches.push({ from: now, to: now });
    }
    // Forget what is too old to matter (at most a few hundred stretches are ever kept).
    while (this.stretches.length > 0 && now - this.stretches[0]!.to > AUDIBLE_KEEP_MS) {
      this.stretches.shift();
    }
  }

  /**
   * Whether the channel had sound at any time between two moments, give or take AUDIBLE_SLACK_MS. With no
   * meter reading at all (the meter never ran), the answer is true: nothing is known, so nothing is left out.
   *
   * @param from The start (Unix ms).
   * @param to   The end (Unix ms).
   * @returns True when there was sound then, or when nothing is known.
   * Called from: ownQuestion.ts (lastThemSpeech, through ChannelHearing.themAudible); tests
   */
  during(from: number, to: number): boolean {
    if (this.readings === 0) return true;
    const start = from - AUDIBLE_SLACK_MS;
    const end = to + AUDIBLE_SLACK_MS;
    return this.stretches.some((stretch) => stretch.to >= start && stretch.from <= end);
  }

  /**
   * When the channel last had sound.
   *
   * @returns The time (Unix ms), or null when it has had none (or no reading came).
   * Called from: useLiveAnswers.ts (ownQuestion, through ChannelHearing.micSoundAt); tests
   */
  lastSoundAt(): number | null {
    return this.stretches.at(-1)?.to ?? null;
  }

  /**
   * ADR-0146: when the newest stretch of sound lasting at least minMs ended (stretches join across gaps under
   * JOIN_GAP_MS, so a sentence with short pauses is one stretch).
   *
   * @param minMs The shortest stretch that counts, ms.
   * @returns Its end (Unix ms), or null when there is none in the last AUDIBLE_KEEP_MS.
   * Called from: LivePage.tsx (ChannelHearing.themSpeechAt); tests
   */
  lastLongSoundAt(minMs: number): number | null {
    for (let i = this.stretches.length - 1; i >= 0; i -= 1) {
      const stretch = this.stretches[i]!;
      if (stretch.to - stretch.from >= minMs) return stretch.to;
    }
    return null;
  }
}

/**
 * ADR-0144: what the press rules may ask about the call's audio. Optional everywhere: without it (tests, the
 * simulated-call harness, a page with no meters) the rules behave exactly as before ADR-0144.
 */
export interface ChannelHearing {
  /**
   * Whether the other side's meter had sound between two moments (AudibleTimeline.during on the "Them" meter).
   * A "Them" line with no sound around it was written by the speech engine from silence.
   */
  themAudible: (from: number, to: number) => boolean;
  /** When the microphone's meter last had sound (Unix ms), or null. */
  micSoundAt: () => number | null;
  /**
   * ADR-0146: when the other side last spoke by their meter alone: the end of their newest stretch of sound lasting
   * THEM_SPEECH_MIN_MS (Unix ms), or null. Optional: without it (tests, the harness) only their lines count.
   */
  themSpeechAt?: () => number | null;
}
