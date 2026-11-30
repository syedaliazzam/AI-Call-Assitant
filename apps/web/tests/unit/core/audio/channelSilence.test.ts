/**
 * Tests apps/web/src/core/audio/channelSilence.ts (1.5.1, ADR-0069; Batch C, P1-5; ADR-0148): the microphone counts
 * as silent after 30 s with no sound while the other side talked for 10 s of that time (ADR-0148, F10); the other
 * side counts as silent early when never heard at all while the user spoke (ADR-0148, F6); the other side counts as
 * silent only after 60 s with no sound, while the user is not speaking (and was heard in that minute), so an
 * interview answer never raises it; never when nobody talks; a reset (new device or source) starts its clock
 * again.
 */
import { describe, expect, it } from 'vitest';
import {
  ChannelSilence,
  SILENT_FOR_MS,
  THEM_EARLY_SILENT_MS,
  THEM_SILENT_FOR_MS,
  THEM_TALK_FOR_MIC_S,
  USER_PAUSE_MS,
} from '@/core/audio/channelSilence';

const LOUD = 0.6;

/**
 * The other side asks a question for the first 3 s (so they have been heard; ADR-0148's early rule is for a side
 * never heard at all).
 *
 * @param silence The watcher.
 */
function theyAsk(silence: ChannelSilence): void {
  for (let t = 0; t <= 3_000; t += 500) silence.levels({ you: 0, them: LOUD }, t);
}

describe('ChannelSilence', () => {
  it('reports the microphone silent while the other side talks', () => {
    const silence = new ChannelSilence(0);
    for (let t = 0; t <= SILENT_FOR_MS; t += 1_000) silence.levels({ you: 0, them: LOUD }, t);
    expect(silence.silent(SILENT_FOR_MS - 1)).toBeNull();
    expect(silence.silent(SILENT_FOR_MS)).toBe('you');
  });

  it('never reports the other side while the user answers, however long (Batch C, P1-5)', () => {
    const silence = new ChannelSilence(0);
    theyAsk(silence);
    // A two-minute answer: the user talks without a break; the other side is silent all along.
    for (let t = 3_500; t <= 120_000; t += 500) {
      silence.levels({ you: LOUD, them: 0 }, t);
      expect(silence.silent(t)).toBeNull();
    }
  });

  it('reports the other side silent after 60 s once the user stops speaking', () => {
    const silence = new ChannelSilence(0);
    theyAsk(silence);
    const end = 3_000 + THEM_SILENT_FOR_MS;
    for (let t = 4_000; t <= end; t += 1_000) silence.levels({ you: LOUD, them: 0 }, t);
    // The user just stopped: still "speaking" for USER_PAUSE_MS.
    expect(silence.silent(end + USER_PAUSE_MS - 1)).toBeNull();
    expect(silence.silent(end + USER_PAUSE_MS)).toBe('them');
  });

  it('does not report the other side before 60 s, even in a pause of the user', () => {
    const silence = new ChannelSilence(0);
    theyAsk(silence);
    for (let t = 4_000; t <= 20_000; t += 1_000) silence.levels({ you: LOUD, them: 0 }, t);
    expect(silence.silent(30_000)).toBeNull();
    expect(silence.silent(3_000 + THEM_SILENT_FOR_MS - 1)).toBeNull();
  });

  it('reports nothing when nobody talks, or both do', () => {
    const quiet = new ChannelSilence(0);
    quiet.levels({ you: 0, them: 0 }, 20_000);
    expect(quiet.silent(40_000)).toBeNull();
    expect(quiet.silent(THEM_SILENT_FOR_MS * 2)).toBeNull();
    const both = new ChannelSilence(0);
    for (let t = 0; t <= 70_000; t += 1_000) both.levels({ you: LOUD, them: LOUD }, t);
    expect(both.silent(70_000)).toBeNull();
  });

  it('starts a channel again after a new device or source', () => {
    const silence = new ChannelSilence(0);
    for (let t = 0; t <= SILENT_FOR_MS; t += 1_000) silence.levels({ you: 0, them: LOUD }, t);
    silence.reset('you', SILENT_FOR_MS);
    expect(silence.silent(SILENT_FOR_MS + 1_000)).toBeNull();
    const them = new ChannelSilence(0);
    theyAsk(them);
    for (let t = 4_000; t <= THEM_SILENT_FOR_MS; t += 1_000) them.levels({ you: LOUD, them: 0 }, t);
    them.reset('them', THEM_SILENT_FOR_MS);
    expect(them.silent(THEM_SILENT_FOR_MS + USER_PAUSE_MS)).toBeNull();
  });

  it('ADR-0148 (F6): reports the other side early when it was never heard while the user spoke', () => {
    const silence = new ChannelSilence(0);
    for (let t = 0; t <= THEM_EARLY_SILENT_MS; t += 1_000)
      silence.levels({ you: LOUD, them: 0 }, t);
    expect(silence.silent(THEM_EARLY_SILENT_MS - 1)).toBeNull();
    expect(silence.silent(THEM_EARLY_SILENT_MS)).toBe('them');
    // Not while the user has not spoken either (a call that has not started yet).
    const quiet = new ChannelSilence(0);
    expect(quiet.silent(THEM_EARLY_SILENT_MS * 2)).toBeNull();
    // Not once their words arrived, even with their meter under the silent level (ADR-0082).
    const words = new ChannelSilence(0);
    words.heard('them', 1_000);
    for (let t = 0; t <= THEM_EARLY_SILENT_MS; t += 1_000) words.levels({ you: LOUD, them: 0 }, t);
    expect(words.silent(THEM_EARLY_SILENT_MS)).toBeNull();
    // A new source gets its own early check.
    silence.reset('them', THEM_EARLY_SILENT_MS);
    expect(silence.silent(THEM_EARLY_SILENT_MS + 1_000)).toBeNull();
  });

  it('ADR-0148 (F10): no microphone warning while the user only listens to a short question', () => {
    // The other side talks for 6 s; the user listens: no warning, however long the quiet after it.
    const silence = new ChannelSilence(0);
    for (let t = 0; t <= 6_000; t += 500) silence.levels({ you: 0, them: LOUD }, t);
    for (let t = 6_500; t <= SILENT_FOR_MS + 10_000; t += 500)
      silence.levels({ you: 0, them: 0 }, t);
    expect(silence.silent(SILENT_FOR_MS + 10_000)).toBeNull();
    // They talk for THEM_TALK_FOR_MIC_S seconds of the window: now a silent microphone is reported.
    const long = new ChannelSilence(0);
    for (let t = 0; t < THEM_TALK_FOR_MIC_S * 1_000; t += 500)
      long.levels({ you: 0, them: LOUD }, t);
    expect(long.silent(SILENT_FOR_MS)).toBe('you');
  });
});
