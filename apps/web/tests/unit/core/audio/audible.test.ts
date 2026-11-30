/**
 * Tests for apps/web/src/core/audio/audible.ts (ADR-0144): a channel's memory of when its meter had sound, as
 * stretches of time: readings above the threshold make stretches (close ones join), questions about a moment
 * allow AUDIBLE_SLACK_MS either side, old stretches are forgotten, and with no reading at all nothing is known
 * (so every question answers "yes"). ADR-0146: the end of the newest sentence-long stretch. Meter levels only.
 */
import { describe, expect, it } from 'vitest';
import {
  AUDIBLE_KEEP_MS,
  AUDIBLE_SLACK_MS,
  AudibleTimeline,
  MIC_SOUND_LEVEL,
  THEM_AUDIBLE_LEVEL,
  THEM_SPEECH_MIN_MS,
} from '@/core/audio/audible';

/** A clock: second s, as Unix ms. */
const T = 1_700_000_000_000;
const at = (seconds: number) => T + seconds * 1_000;

/**
 * Feeds readings every 50 ms between two moments.
 *
 * @param timeline The timeline.
 * @param level    The level of every reading.
 * @param from     Start, s.
 * @param to       End, s.
 */
function feed(timeline: AudibleTimeline, level: number, from: number, to: number): void {
  for (let now = at(from); now <= at(to); now += 50) timeline.level(level, now);
}

describe('AudibleTimeline (ADR-0144)', () => {
  it('knows nothing before any reading: every question answers yes, and there is no last sound', () => {
    const timeline = new AudibleTimeline(THEM_AUDIBLE_LEVEL);
    expect(timeline.during(at(0), at(1))).toBe(true);
    expect(timeline.lastSoundAt()).toBeNull();
  });

  it('says a silent channel had no sound (a level of 0 is the meter floor, under -60 dBFS)', () => {
    const timeline = new AudibleTimeline(THEM_AUDIBLE_LEVEL);
    feed(timeline, 0, 0, 10);
    expect(timeline.during(at(2), at(4))).toBe(false);
    expect(timeline.lastSoundAt()).toBeNull();
  });

  it('finds sound around a moment, give or take the slack, and not further away', () => {
    const timeline = new AudibleTimeline(THEM_AUDIBLE_LEVEL);
    feed(timeline, 0, 0, 10);
    feed(timeline, 0.4, 10, 12);
    feed(timeline, 0, 12.05, 30);
    expect(timeline.during(at(11), at(11.5))).toBe(true);
    expect(timeline.during(at(12) + AUDIBLE_SLACK_MS, at(13) + AUDIBLE_SLACK_MS)).toBe(true);
    expect(timeline.during(at(12) + AUDIBLE_SLACK_MS + 1, at(20))).toBe(false);
    expect(timeline.during(at(2), at(10) - AUDIBLE_SLACK_MS - 1)).toBe(false);
    expect(timeline.lastSoundAt()).toBe(at(12));
  });

  it('uses its own threshold: the microphone counts only above the silence level', () => {
    const mic = new AudibleTimeline(MIC_SOUND_LEVEL);
    feed(mic, MIC_SOUND_LEVEL, 0, 2);
    expect(mic.lastSoundAt()).toBeNull();
    feed(mic, 0.3, 2, 3);
    expect(mic.lastSoundAt()).toBe(at(3));
  });

  it('forgets stretches older than AUDIBLE_KEEP_MS', () => {
    const timeline = new AudibleTimeline(THEM_AUDIBLE_LEVEL);
    feed(timeline, 0.5, 0, 1);
    timeline.level(0, at(1) + AUDIBLE_KEEP_MS + 1);
    expect(timeline.during(at(0), at(1))).toBe(false);
    expect(timeline.lastSoundAt()).toBeNull();
  });
});

describe('AudibleTimeline.lastLongSoundAt (ADR-0146)', () => {
  it('finds the end of the newest stretch that lasts a sentence, past shorter sounds after it', () => {
    const timeline = new AudibleTimeline(THEM_AUDIBLE_LEVEL);
    feed(timeline, 0.3, 10, 14); // A 4 s sentence.
    feed(timeline, 0, 14.05, 20);
    feed(timeline, 0.3, 20, 20.5); // A 0.5 s click.
    feed(timeline, 0, 20.55, 25);
    expect(timeline.lastLongSoundAt(THEM_SPEECH_MIN_MS)).toBe(at(14));
  });

  it('is null with only short sounds, with silence, or before any reading', () => {
    const timeline = new AudibleTimeline(THEM_AUDIBLE_LEVEL);
    expect(timeline.lastLongSoundAt(THEM_SPEECH_MIN_MS)).toBeNull();
    feed(timeline, 0, 0, 5);
    feed(timeline, 0.3, 5, 5.5);
    expect(timeline.lastLongSoundAt(THEM_SPEECH_MIN_MS)).toBeNull();
  });
});
