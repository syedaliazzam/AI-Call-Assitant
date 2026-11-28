/**
 * Tests for apps/web/src/core/transcript/voices.ts (ADR-0138): labels matched to words by time (overlap,
 * else the nearest within the slack), voice numbers by first appearance and new numbers for a new socket,
 * interim labels replaced by final ones, runs split by speaker and by pause with short flickers smoothed,
 * and ThemSplitter committing finished runs during a turn and the rest at its end, with Flux's punctuation.
 * All words are invented.
 */
import { describe, expect, it } from 'vitest';
import type { TimedWord } from '@/core/stt/deepgram';
import {
  hasSeveralVoices,
  PAUSE_SPLIT_MS,
  SpeakerLabels,
  splitWords,
  ThemSplitter,
  voiceName,
} from '@/core/transcript/voices';

/**
 * Words of 400 ms each, 100 ms apart, starting at `at` (ms).
 *
 * @param text     The words, space-separated.
 * @param at       When the first starts (ms).
 * @param gapAfter Extra pause after a word index (ms).
 * @returns The timed words.
 */
function words(text: string, at = 0, gapAfter: Record<number, number> = {}): TimedWord[] {
  let t = at;
  return text.split(' ').map((word, i) => {
    const item = { text: word, tStart: t, tEnd: t + 400 };
    t += 500 + (gapAfter[i] ?? 0);
    return item;
  });
}

/**
 * Labels for words: speaker per word (Deepgram numbering).
 *
 * @param list     The words.
 * @param speakers Deepgram's speaker per word.
 * @param final    Whether the labels are final.
 * @returns The labels.
 */
function labelsFor(list: readonly TimedWord[], speakers: readonly number[], final = true) {
  const labels = new SpeakerLabels();
  labels.add(
    list.map((word, i) => ({ tStart: word.tStart, tEnd: word.tEnd, speaker: speakers[i]! })),
    final,
    list[0]!.tStart,
    list.at(-1)!.tEnd,
  );
  return labels;
}

describe('SpeakerLabels', () => {
  it('numbers voices by first appearance, and a new socket gets new numbers', () => {
    const list = words('one two three');
    const labels = labelsFor(list, [3, 3, 0]);
    expect(labels.voiceAt(list[0]!)).toEqual({ voice: 1, final: true });
    expect(labels.voiceAt(list[2]!)).toEqual({ voice: 2, final: true });
    labels.newSocket();
    labels.add([{ tStart: 9_000, tEnd: 9_400, speaker: 3 }], true, 9_000, 9_400);
    expect(labels.voiceAt({ tStart: 9_000, tEnd: 9_400 })).toEqual({ voice: 3, final: true });
    expect(labels.voiceCount()).toBe(3);
  });

  it('replaces interim labels with final ones, and finds a near label within the slack', () => {
    const labels = new SpeakerLabels();
    labels.add([{ tStart: 0, tEnd: 400, speaker: 0 }], false, 0, 400);
    expect(labels.voiceAt({ tStart: 0, tEnd: 400 })).toEqual({ voice: 1, final: false });
    labels.add([{ tStart: 0, tEnd: 400, speaker: 1 }], true, 0, 400);
    expect(labels.voiceAt({ tStart: 0, tEnd: 400 })).toEqual({ voice: 2, final: true });
    expect(labels.voiceAt({ tStart: 600, tEnd: 900 })).toEqual({ voice: 2, final: true });
    expect(labels.voiceAt({ tStart: 2_000, tEnd: 2_400 })).toBeNull();
  });
});

describe('splitWords', () => {
  it('splits at a speaker change and at a long pause', () => {
    const list = words('how is the pilot going it is going well', 0, { 4: PAUSE_SPLIT_MS });
    const labels = labelsFor(list, [0, 0, 0, 0, 0, 1, 1, 1, 1]);
    const runs = splitWords(list, labels);
    expect(runs.map((run) => [run.from, run.to, run.voice, run.endedBy])).toEqual([
      [0, 5, 1, 'voice'],
      [5, 9, 2, 'end'],
    ]);
    // With no labels, only the pause splits.
    expect(splitWords(list, null).map((run) => [run.from, run.to, run.endedBy])).toEqual([
      [0, 5, 'pause'],
      [5, 9, 'end'],
    ]);
  });

  it('reads a flicker of fewer than three words between one voice as that voice', () => {
    const list = words('we start on monday and then we add the night shift');
    const labels = labelsFor(list, [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
    expect(splitWords(list, labels)).toHaveLength(1);
  });
});

describe('ThemSplitter', () => {
  const transcript = 'How is the pilot going? It is going well, thanks.';
  const list = words('how is the pilot going it is going well thanks');
  const speakers = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1];

  it('commits a finished run during the turn once its labels are final, with Flux punctuation', () => {
    const splitter = new ThemSplitter(labelsFor(list, speakers));
    const first = splitter.partial(transcript, list);
    expect(first.commit).toEqual([
      { text: 'How is the pilot going?', tStart: 0, tEnd: list[4]!.tEnd, voice: 1 },
    ]);
    expect(first.grey).toMatchObject({ text: 'It is going well, thanks.', voice: 2 });
    // The final event adds only what was not committed.
    expect(splitter.final(transcript, list)).toEqual([
      { text: 'It is going well, thanks.', tStart: list[5]!.tStart, tEnd: list[9]!.tEnd, voice: 2 },
    ]);
  });

  it('keeps an unsettled run grey while its labels are still interim', () => {
    const splitter = new ThemSplitter(labelsFor(list, speakers, false));
    const partial = splitter.partial(transcript, list);
    expect(partial.commit).toEqual([]);
    expect(partial.grey?.text).toBe(transcript);
  });

  it('commits at a pause even with no labels, and survives words revised away', () => {
    const paused = words('first part second part', 0, { 1: PAUSE_SPLIT_MS });
    const splitter = new ThemSplitter(null);
    expect(splitter.partial('First part. Second part.', paused).commit).toHaveLength(1);
    expect(splitter.partial('First', paused.slice(0, 1))).toEqual({ commit: [], grey: null });
  });
});

describe('names', () => {
  it('names voices only when there are several, "Speaker N" unless renamed', () => {
    expect(hasSeveralVoices([1, 1, undefined])).toBe(false);
    expect(hasSeveralVoices([1, 2])).toBe(true);
    expect(voiceName(2)).toBe('Speaker 2');
    expect(voiceName(2, { '2': ' Simon ' })).toBe('Simon');
  });
});
