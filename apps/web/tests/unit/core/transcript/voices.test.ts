/**
 * Tests for apps/web/src/core/transcript/voices.ts (ADR-0138): labels matched to words by time (overlap,
 * else the nearest within the slack), voice numbers by first appearance and new numbers for a new socket,
 * interim labels replaced by final ones, runs split by speaker and by pause with short flickers smoothed,
 * and ThemSplitter committing finished runs during a turn and the rest at its end, with Flux's punctuation.
 * ADR-0159: a speaker gets a voice of its own only after a long enough stretch, short pieces ("Okay.", "Yeah.")
 * join the current or most recent voice, a line with no voice takes the nearest one (fillVoices, whoOf), and a
 * real call with two people on the other side still gets two voices. All words are invented.
 */
import { describe, expect, it } from 'vitest';
import type { TimedWord } from '@/core/stt/deepgram';
import {
  fillVoices,
  hasSeveralVoices,
  PAUSE_SPLIT_MS,
  whoOf,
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
  /**
   * Adds one final labels message for words, all from one of Deepgram's speakers.
   *
   * @param labels  The call's labels.
   * @param list    The words.
   * @param speaker Deepgram's speaker number.
   */
  function addFinal(labels: SpeakerLabels, list: readonly TimedWord[], speaker: number): void {
    labels.add(
      list.map((word) => ({ tStart: word.tStart, tEnd: word.tEnd, speaker })),
      true,
      list[0]!.tStart,
      list.at(-1)!.tEnd,
    );
  }

  it('numbers voices by first appearance, only once a speaker has said enough (ADR-0159); a new socket gets new numbers', () => {
    const list = words('one two three');
    const labels = labelsFor(list, [3, 3, 0]);
    expect(labels.voiceAt(list[0]!)).toEqual({ voice: 1, final: true });
    // One word of another speaker is too little to tell voices apart: it is the current voice.
    expect(labels.voiceAt(list[2]!)).toEqual({ voice: 1, final: true });
    expect(labels.voiceCount()).toBe(1);
    // Five words over 2.4 s: enough for a voice of its own.
    const more = words('so tell me about it', 3_000);
    addFinal(labels, more, 0);
    expect(labels.voiceAt(more[0]!)).toEqual({ voice: 2, final: true });
    labels.newSocket();
    const later = words('and what about the timeline', 9_000);
    addFinal(labels, later, 3);
    expect(labels.voiceAt(later[0]!)).toEqual({ voice: 3, final: true });
    expect(labels.voiceCount()).toBe(3);
  });

  it('replaces interim labels with final ones, and finds a near label within the slack', () => {
    const labels = new SpeakerLabels();
    labels.add([{ tStart: 0, tEnd: 400, speaker: 0 }], false, 0, 400);
    expect(labels.voiceAt({ tStart: 0, tEnd: 400 })).toEqual({ voice: 1, final: false });
    // ADR-0159: the final label names another speaker, but one word gives it no voice of its own.
    labels.add([{ tStart: 0, tEnd: 400, speaker: 1 }], true, 0, 400);
    expect(labels.voiceAt({ tStart: 0, tEnd: 400 })).toEqual({ voice: 1, final: true });
    expect(labels.voiceAt({ tStart: 600, tEnd: 900 })).toEqual({ voice: 1, final: true });
    expect(labels.voiceAt({ tStart: 2_000, tEnd: 2_400 })).toBeNull();
  });

  it('keeps one remote person as one voice when the labeller flickers on "Okay.", "Yeah.", "The." (ADR-0159)', () => {
    const labels = new SpeakerLabels();
    const first = words('tell me about the last system you built', 0);
    addFinal(labels, first, 0);
    // Short replies the labeller gave to other speakers, each alone in its own message.
    for (const [at, speaker] of [
      [10_000, 1],
      [14_000, 2],
      [18_000, 1],
    ] as const) {
      addFinal(labels, words('okay', at), speaker);
      expect(labels.voiceAt({ tStart: at, tEnd: at + 400 })?.voice).toBe(1);
    }
    expect(labels.voiceCount()).toBe(1);
  });

  it('still tells two real people apart on the other side (ADR-0159)', () => {
    const labels = new SpeakerLabels();
    const host = words('welcome everyone thanks for joining today', 0);
    const guest = words('happy to be here and looking forward', 6_000);
    addFinal(labels, host, 0);
    addFinal(labels, guest, 1);
    const all = [...host, ...guest];
    const runs = splitWords(all, labels);
    expect(runs.map((run) => run.voice)).toEqual([1, 2]);
    expect(labels.voiceCount()).toBe(2);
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

describe('short runs join a neighbour (ADR-0159)', () => {
  it('gives a short run at the end of a turn the voice before it', () => {
    const list = words('what is the plan for the next quarter okay');
    // Deepgram: speaker 0 for the question (8 words, numbered), speaker 1 for "okay".
    const labels = labelsFor(list, [0, 0, 0, 0, 0, 0, 0, 0, 1]);
    const runs = splitWords(list, labels);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.voice).toBe(1);
  });

  it('gives a short run at the start of a turn the voice after it', () => {
    const labels = new SpeakerLabels();
    const question = words('so how did you scale the routing service', 1_000);
    labels.add(
      question.map((word) => ({ tStart: word.tStart, tEnd: word.tEnd, speaker: 0 })),
      true,
      question[0]!.tStart,
      question.at(-1)!.tEnd,
    );
    // A long second stretch from another speaker gives voice 2; a one-word "yeah" labelled as the first
    // speaker, first in a turn of voice 2, joins voice 2.
    const other = words('we split it into a queue and workers', 20_000);
    labels.add(
      other.map((word) => ({ tStart: word.tStart, tEnd: word.tEnd, speaker: 1 })),
      true,
      other[0]!.tStart,
      other.at(-1)!.tEnd,
    );
    labels.add([{ tStart: 19_400, tEnd: 19_800, speaker: 0 }], true, 19_400, 19_800);
    const turn = [{ text: 'yeah', tStart: 19_400, tEnd: 19_800 }, ...other];
    const runs = splitWords(turn, labels);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.voice).toBe(2);
  });
});

describe('fillVoices and whoOf (ADR-0159)', () => {
  it('gives a "Them" line with no voice the newest voice before it, else the first after it', () => {
    expect(
      fillVoices([
        { speaker: 'them' },
        { speaker: 'them', voice: 2 },
        { speaker: 'you' },
        { speaker: 'them' },
        { speaker: 'them', voice: 1 },
        { speaker: 'them', voice: null },
      ]),
    ).toEqual([2, 2, undefined, 2, 1, 1]);
  });

  it('names a line with no voice after the nearest voice, never as a separate person', () => {
    const lines = [
      { speaker: 'them', voice: 1 },
      { speaker: 'them', voice: 2 },
      { speaker: 'them' },
    ];
    const who = whoOf(lines, { '2': 'Interviewer' });
    expect(lines.map((line) => who(line))).toEqual(['Speaker 1', 'Interviewer', 'Interviewer']);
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
