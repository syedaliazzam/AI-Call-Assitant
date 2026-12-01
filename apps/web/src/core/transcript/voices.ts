/**
 * File: apps/web/src/core/transcript/voices.ts
 * Purpose: Speaker labels for the "Them" channel (ADR-0138). Several remote people share one audio stream,
 *          and Flux keeps them in one turn for minutes (measured 27 Nov 2026: 64 of 66 speaker changes fell
 *          inside one Flux turn). A Nova-3 labeller socket gives each word a speaker; this module matches those
 *          labels to Flux's words by time and splits a turn into one line per speaker run, and at pauses of
 *          PAUSE_SPLIT_MS or more:
 *          - SpeakerLabels keeps the labels (final ones, and the newest interim ones), and numbers the
 *            voices of the call 1, 2, 3… by first appearance (Deepgram's numbers restart on every socket).
 *            ADR-0159: a speaker gets a voice number of its own only once it has said one continuous stretch
 *            of at least NEW_VOICE_MIN_WORDS words and NEW_VOICE_MIN_MS; until then its words belong to the
 *            current or most recent voice (one remote person showed as three on 1 Dec 2026, the extra labels
 *            on "Okay.", "Yeah.", "The.");
 *          - splitWords() splits words into runs (ADR-0159: a short run, fewer than MIN_RUN_WORDS words or
 *            under SHORT_RUN_MS, takes the voice of the run before it, or of the run after it when it comes
 *            first: labels flicker on short stretches);
 *          - fillVoices() gives a "Them" line with no voice the nearest voice, so it is never shown under the
 *            other side's general name as if it were another person (ADR-0159);
 *          - ThemSplitter turns Flux's partial and final events into lines: a finished run is committed as
 *            a final line once the labels at its end are final (or a pause ended it), and the rest stays
 *            the grey line.
 * Used by: src/features/live/LivePage.tsx (the "Them" cloud events, with speaker labels on); tests
 * Depends on: src/core/stt/deepgram.ts (TimedWord, LabelWord types)
 * Architecture: docs/decisions/ADR-0138-them-speaker-labels.md;
 *               docs/investigations/2026-11-27-them-speaker-labels.md
 *
 * Pure: no clock, no I/O. Words and labels are call content: never logged.
 */
import type { LabelWord, TimedWord } from '../stt/deepgram';

/** A pause between two words of this length or more starts a new line, ms. */
export const PAUSE_SPLIT_MS = 2_000;

/** ADR-0159: a run of fewer words than this is short: it takes a neighbouring run's voice. */
export const MIN_RUN_WORDS = 3;

/** ADR-0159: a run shorter than this is short too, however many words it has, ms. */
export const SHORT_RUN_MS = 1_500;

/**
 * ADR-0159: a speaker gets a voice number of its own only after one continuous stretch (no pause of
 * PAUSE_SPLIT_MS) of at least this many words…
 */
export const NEW_VOICE_MIN_WORDS = 4;

/** ADR-0159: …lasting at least this long, ms (enough speech to tell voices apart). */
export const NEW_VOICE_MIN_MS = 1_500;

/** A word with no overlapping label takes the nearest label within this distance, ms. */
export const LABEL_SLACK_MS = 300;

/** One labelled stretch of audio (capture clock) with the speaker it was given. */
interface Labelled {
  /** Start, Unix ms. */
  tStart: number;
  /** End, Unix ms. */
  tEnd: number;
  /** ADR-0159: the speaker on its socket ("epoch:speaker"); its voice number comes from voiceOf once it has one. */
  key: string;
}

/** A word's speaker as the labels say. */
export interface WordVoice {
  /** The call's voice number. */
  voice: number;
  /** True when the label will not change. */
  final: boolean;
}

/**
 * The labels of one call: final ones (kept), interim ones (replaced by each newer message), and the
 * numbering of voices across labeller sockets.
 */
export class SpeakerLabels {
  /** Final labels, in time order. */
  private finals: Labelled[] = [];
  /** The newest interim labels (Nova-3 sends them for the audio after the last final). */
  private interim: Labelled[] = [];
  /**
   * Deepgram's speaker on a socket ("epoch:speaker") → the call's voice number. ADR-0159: only speakers that
   * have said enough (NEW_VOICE_MIN_WORDS and NEW_VOICE_MIN_MS in one stretch) are in it.
   */
  private readonly voiceOf = new Map<string, number>();
  /** The next voice number. */
  private nextVoice = 1;
  /** The labeller socket's number in this call (Deepgram's speaker numbers restart with each socket). */
  private epoch = 0;
  /**
   * ADR-0159: the voice of the newest numbered speaker in the labels so far, for a word whose own speaker has no
   * number yet when no numbered label is kept near it (its labels were replaced).
   */
  private recentVoice: number | null = null;

  /**
   * A new labeller socket opened: its speaker 0 is not the old socket's speaker 0.
   * Called from: LivePage.tsx (the labeller reconnected); tests
   */
  newSocket(): void {
    this.epoch += 1;
    this.interim = [];
  }

  /**
   * Takes one labels message.
   *
   * @param words The words with Deepgram's speaker numbers.
   * @param final Whether they will not change.
   * @param from  Start of the audio the message covers (Unix ms).
   * @param to    End of that audio (Unix ms).
   * Called from: LivePage.tsx; tests
   */
  add(words: readonly LabelWord[], final: boolean, from: number, to: number): void {
    const labelled = words.map((word) => ({
      tStart: word.tStart,
      tEnd: word.tEnd,
      key: `${this.epoch}:${word.speaker}`,
    }));
    // ADR-0159: the first speaker of the call is numbered at once (there is no one else to belong to); any
    // other only after a long enough stretch. Interim labels count too, so a new person's voice shows while
    // they speak; a short flicker never reaches the length.
    if (this.voiceOf.size === 0 && labelled.length > 0) this.number(labelled[0]!.key);
    for (const stretch of stretchesOf(labelled)) {
      if (
        stretch.words >= NEW_VOICE_MIN_WORDS &&
        stretch.tEnd - stretch.tStart >= NEW_VOICE_MIN_MS
      ) {
        this.number(stretch.key);
      }
    }
    for (const label of labelled)
      this.recentVoice = this.voiceOf.get(label.key) ?? this.recentVoice;
    if (final) {
      // Interim labels for this audio are replaced by the final ones.
      this.interim = this.interim.filter((label) => label.tEnd <= from || label.tStart >= to);
      this.finals.push(...labelled);
      this.finals.sort((a, b) => a.tStart - b.tStart);
    } else {
      this.interim = labelled;
    }
  }

  /**
   * The voices heard so far.
   *
   * @returns How many voices have been numbered.
   */
  voiceCount(): number {
    return this.nextVoice - 1;
  }

  /**
   * A word's speaker: the label that overlaps it most, else the nearest within LABEL_SLACK_MS. ADR-0159: when
   * that label's speaker has no voice number yet (too little speech), the word belongs to the current or most
   * recent voice (nearestVoice()).
   *
   * @param word The word.
   * @returns The voice and whether it is final, or null when no label is near (or no voice is numbered yet).
   * Called from: splitWords(); tests
   */
  voiceAt(word: Pick<TimedWord, 'tStart' | 'tEnd'>): WordVoice | null {
    let best: { label: Labelled; final: boolean; score: number } | null = null;
    const consider = (labels: readonly Labelled[], final: boolean) => {
      for (const label of labels) {
        const overlap = Math.min(label.tEnd, word.tEnd) - Math.max(label.tStart, word.tStart);
        const distance =
          overlap > 0 ? -overlap : Math.max(label.tStart - word.tEnd, word.tStart - label.tEnd);
        if (distance > LABEL_SLACK_MS) continue;
        if (!best || distance < best.score) best = { label, final, score: distance };
      }
    };
    consider(this.finals, true);
    consider(this.interim, false);
    const found = best as { label: Labelled; final: boolean } | null;
    if (!found) return null;
    const voice = this.voiceOf.get(found.label.key) ?? this.nearestVoice(word.tStart);
    return voice === null ? null : { voice, final: found.final };
  }

  /**
   * ADR-0159: the voice of the newest numbered label that started at or before a time (the current or most
   * recent speaker), else of the first numbered label after it.
   *
   * @param at The time (Unix ms).
   * @returns The voice number, or null when none is numbered yet.
   */
  private nearestVoice(at: number): number | null {
    let before: { tStart: number; voice: number } | null = null;
    let after: { tStart: number; voice: number } | null = null;
    for (const label of [...this.finals, ...this.interim]) {
      const voice = this.voiceOf.get(label.key);
      if (voice === undefined) continue;
      if (label.tStart <= at) {
        if (!before || label.tStart >= before.tStart) before = { tStart: label.tStart, voice };
      } else if (!after || label.tStart < after.tStart) after = { tStart: label.tStart, voice };
    }
    return before?.voice ?? after?.voice ?? this.recentVoice;
  }

  /**
   * Gives one of Deepgram's speakers (on its socket) the call's next voice number, once.
   *
   * @param key The speaker on its socket ("epoch:speaker").
   */
  private number(key: string): void {
    if (this.voiceOf.has(key)) return;
    this.voiceOf.set(key, this.nextVoice);
    this.nextVoice += 1;
  }
}

/** ADR-0159: one continuous stretch of one speaker's labelled words. */
interface SpeakerStretch {
  /** The speaker on its socket. */
  key: string;
  /** How many words. */
  words: number;
  /** Start of its first word, Unix ms. */
  tStart: number;
  /** End of its last word, Unix ms. */
  tEnd: number;
}

/**
 * ADR-0159: a labels message's words as continuous stretches per speaker (a new stretch at another speaker or at
 * a pause of PAUSE_SPLIT_MS or more).
 *
 * @param labelled The labelled words, in time order.
 * @returns The stretches, in order.
 */
function stretchesOf(labelled: readonly Labelled[]): SpeakerStretch[] {
  const stretches: SpeakerStretch[] = [];
  for (const label of labelled) {
    const last = stretches.at(-1);
    if (last && last.key === label.key && label.tStart - last.tEnd < PAUSE_SPLIT_MS) {
      last.words += 1;
      last.tEnd = Math.max(last.tEnd, label.tEnd);
    } else {
      stretches.push({ key: label.key, words: 1, tStart: label.tStart, tEnd: label.tEnd });
    }
  }
  return stretches;
}

/** A run of words: one speaker, no long pause. */
export interface VoiceRun {
  /** Index of its first word in the words given. */
  from: number;
  /** Index after its last word. */
  to: number;
  /** The call's voice number, or null when no word has a label yet. */
  voice: number | null;
  /** Why the run ended: another voice, a pause, or the end of the words. */
  endedBy: 'voice' | 'pause' | 'end';
  /** True when every word's label is final (or it has no labels and ended at a pause). */
  final: boolean;
}

/**
 * Splits words into runs by speaker and by pause.
 *
 * @param words  The words, in order.
 * @param labels The call's labels, or null (then only pauses split).
 * @returns The runs, in order (none for no words).
 * Called from: ThemSplitter; tests
 */
export function splitWords(words: readonly TimedWord[], labels: SpeakerLabels | null): VoiceRun[] {
  if (words.length === 0) return [];
  const found = words.map((word) => labels?.voiceAt(word) ?? null);
  // A word with no label takes its neighbour's voice (the previous one, else the next one).
  const voices: (number | null)[] = found.map((item) => item?.voice ?? null);
  for (let i = 1; i < voices.length; i += 1) voices[i] ??= voices[i - 1]!;
  for (let i = voices.length - 2; i >= 0; i -= 1) voices[i] ??= voices[i + 1]!;
  // ADR-0159: a short run (fewer than MIN_RUN_WORDS words, or under SHORT_RUN_MS) takes the voice of the run
  // before it, or, when it comes first, of the run after it: labels flicker on short stretches, and a few words
  // are not enough to tell voices apart. (Before ADR-0159 only a short run between two runs of one other voice.)
  const blocks: { voice: number | null; from: number; to: number }[] = [];
  for (let i = 0; i < voices.length; i += 1) {
    const last = blocks.at(-1);
    if (last && last.voice === voices[i]) last.to = i + 1;
    else blocks.push({ voice: voices[i]!, from: i, to: i + 1 });
  }
  const isShort = (block: { from: number; to: number }) =>
    block.to - block.from < MIN_RUN_WORDS ||
    words[block.to - 1]!.tEnd - words[block.from]!.tStart < SHORT_RUN_MS;
  if (blocks.length > 1) {
    for (let b = 0; b < blocks.length; b += 1) {
      const block = blocks[b]!;
      if (!isShort(block)) continue;
      // The run before it (already settled), else the first run after it that is not short, else the next one.
      const neighbour =
        b > 0 ? blocks[b - 1]! : (blocks.slice(1).find((other) => !isShort(other)) ?? blocks[1]!);
      block.voice = neighbour.voice;
      for (let i = block.from; i < block.to; i += 1) voices[i] = neighbour.voice;
    }
  }
  const runs: VoiceRun[] = [];
  let from = 0;
  for (let i = 1; i <= words.length; i += 1) {
    const pause = i < words.length && words[i]!.tStart - words[i - 1]!.tEnd >= PAUSE_SPLIT_MS;
    const otherVoice = i < words.length && voices[i] !== voices[i - 1];
    if (i === words.length || pause || otherVoice) {
      const slice = found.slice(from, i);
      runs.push({
        from,
        to: i,
        voice: voices[from] ?? null,
        endedBy: i === words.length ? 'end' : otherVoice ? 'voice' : 'pause',
        final: slice.every((item) => item?.final === true) || (labels === null && pause),
      });
      from = i;
    }
  }
  return runs;
}

/** A line to put in the transcript. */
export interface VoiceLine {
  /** The words. Never logged. */
  text: string;
  /** When it started (Unix ms). */
  tStart: number;
  /** When it ended (Unix ms). */
  tEnd: number;
  /** The call's voice number, or null when not known. */
  voice: number | null;
}

/** What one partial event becomes. */
export interface SplitPartial {
  /** Finished runs to add as final lines now, in order. */
  commit: VoiceLine[];
  /** The rest, as the grey line, or null when nothing is left. */
  grey: VoiceLine | null;
}

/**
 * Text for words from..to of a turn: Flux's own transcript (with its punctuation) when it has one token per
 * word, else the words as the model wrote them.
 *
 * @param transcript The turn's transcript.
 * @param words      The turn's words.
 * @param from       First word index.
 * @param to         Index after the last word.
 * @returns The text.
 */
function textOf(transcript: string, words: readonly TimedWord[], from: number, to: number): string {
  const tokens = transcript.trim().split(/\s+/).filter(Boolean);
  const source = tokens.length === words.length ? tokens : words.map((word) => word.text);
  return source.slice(from, to).join(' ');
}

/**
 * Turns one Flux turn's events into "Them" lines, split by speaker and by pause (ADR-0138). A finished run
 * is committed as a final line while the turn goes on, once its labels are final or a pause ended it (and
 * the next run has started), so the transcript shows a new block at each speaker change or long pause
 * instead of one block for the whole turn.
 */
export class ThemSplitter {
  /** How many of the open turn's words are already committed as final lines. */
  private committed = 0;

  /** @param labels The call's labels (null: split at pauses only). */
  constructor(private readonly labels: SpeakerLabels | null) {}

  /**
   * One partial event of the open turn.
   *
   * @param transcript The turn's transcript so far.
   * @param words      Its words with times.
   * @returns Lines to commit now, and the grey line.
   * Called from: LivePage.tsx; tests
   */
  partial(transcript: string, words: readonly TimedWord[]): SplitPartial {
    // Flux revised earlier words away: nothing new to show until it grows again.
    if (words.length <= this.committed) return { commit: [], grey: null };
    const rest = words.slice(this.committed);
    const runs = splitWords(rest, this.labels);
    const commit: VoiceLine[] = [];
    let used = 0;
    for (const run of runs.slice(0, -1)) {
      // Only finished runs at the front, and only once their end is settled.
      if (!(run.final || run.endedBy === 'pause')) break;
      commit.push(
        this.line(transcript, words, this.committed + run.from, this.committed + run.to, run.voice),
      );
      used = run.to;
    }
    this.committed += used;
    const remaining = words.slice(this.committed);
    const lastRun = runs.at(-1);
    return {
      commit,
      grey:
        remaining.length > 0
          ? this.line(transcript, words, this.committed, words.length, lastRun?.voice ?? null)
          : null,
    };
  }

  /**
   * The turn's final event: everything not yet committed, split by speaker and pause.
   *
   * @param transcript The turn's final transcript.
   * @param words      Its words with times.
   * @returns The lines, in order.
   * Called from: LivePage.tsx; tests
   */
  final(transcript: string, words: readonly TimedWord[]): VoiceLine[] {
    const from = Math.min(this.committed, words.length);
    this.committed = 0;
    return splitWords(words.slice(from), this.labels).map((run) =>
      this.line(transcript, words, from + run.from, from + run.to, run.voice),
    );
  }

  /**
   * Starts afresh (a new turn without a final, or the channel changed engine).
   * Called from: LivePage.tsx
   */
  reset(): void {
    this.committed = 0;
  }

  /**
   * One line for words from..to of the turn.
   *
   * @param transcript The turn's transcript.
   * @param words      The turn's words.
   * @param from       First word index.
   * @param to         Index after the last word.
   * @param voice      The voice, or null.
   * @returns The line.
   */
  private line(
    transcript: string,
    words: readonly TimedWord[],
    from: number,
    to: number,
    voice: number | null,
  ): VoiceLine {
    return {
      text: textOf(transcript, words, from, to),
      tStart: words[from]!.tStart,
      tEnd: words[to - 1]!.tEnd,
      voice,
    };
  }
}

/**
 * Whether a call's lines come from more than one voice: only then are "Them" lines named per voice
 * ("Speaker 1", "Speaker 2", or the names given); a call with one voice keeps its usual "Them" label.
 *
 * @param voices The voice numbers of the call's "Them" lines (undefined for none).
 * @returns True with two or more distinct voices.
 * Called from: voiceNameOf(); the transcript views, the PDF, the notes and the answer request; tests
 */
export function hasSeveralVoices(voices: Iterable<number | undefined | null>): boolean {
  const seen = new Set<number>();
  for (const voice of voices) if (typeof voice === 'number') seen.add(voice);
  return seen.size > 1;
}

/**
 * ADR-0159: each item's voice, with a "Them" item that has none given the voice of the newest "Them" item before
 * it that has one (else the first after it). A line whose voice was not known yet (a grey line, or one from before
 * the labels arrived) was shown under the other side's general name ("Interviewer") as if it were another person.
 * "You" items get undefined.
 *
 * @param items The lines or turns, in time order.
 * @returns One voice (or undefined) per item, in the same order.
 * Called from: whoOf(); TranscriptBubbles.tsx, ConversationSection.tsx, core/review/conversation.ts; tests
 */
export function fillVoices(
  items: readonly { speaker: string; voice?: number | undefined | null }[],
): (number | undefined)[] {
  const result: (number | undefined)[] = items.map((item) =>
    item.speaker === 'them' && typeof item.voice === 'number' ? item.voice : undefined,
  );
  let last: number | undefined;
  for (let i = 0; i < items.length; i += 1) {
    if (items[i]!.speaker !== 'them') continue;
    if (result[i] !== undefined) last = result[i];
    else result[i] = last;
  }
  let next: number | undefined;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i]!.speaker !== 'them') continue;
    if (typeof items[i]!.voice === 'number') next = items[i]!.voice!;
    else if (result[i] === undefined) result[i] = next;
  }
  return result;
}

/**
 * The name shown for a voice: the one the user gave it in this call, else "Speaker N".
 *
 * @param voice The voice number.
 * @param names The call's names, by voice number (as strings, as stored).
 * @returns The name.
 * Called from: the transcript views, the PDF, the notes and the answer request; tests
 */
export function voiceName(voice: number, names: Readonly<Record<string, string>> = {}): string {
  return names[String(voice)]?.trim() || `Speaker ${voice}`;
}

/**
 * ADR-0138: who among the other side's people said each line, for what goes to Claude (CallLine.who): the
 * voice's name when the call has two or more voices, else nothing (a call with one voice keeps its bytes).
 * ADR-0159: a line with no voice gets the nearest one (fillVoices()), never a separate person.
 *
 * @param lines The call's lines (their voices decide whether there are several).
 * @param names The names given to the voices in this call.
 * @returns A function giving one line's name, or undefined.
 * Called from: core/answer/context.ts, core/answer/callMemory.ts, core/notes/generate.ts; tests
 */
export function whoOf(
  lines: readonly { speaker: string; voice?: number | undefined }[],
  names: Readonly<Record<string, string>> = {},
): (line: { speaker: string; voice?: number | undefined }) => string | undefined {
  const several = hasSeveralVoices(
    lines.filter((line) => line.speaker === 'them').map((line) => line.voice),
  );
  // ADR-0159: the nearest voice for a line that has none (looked up by the line object itself).
  const filled = new Map<object, number | undefined>();
  if (several) fillVoices(lines).forEach((voice, index) => filled.set(lines[index]!, voice));
  return (line) => {
    if (!several || line.speaker !== 'them') return undefined;
    const voice = line.voice ?? filled.get(line);
    return voice !== undefined ? voiceName(voice, names).slice(0, 60) : undefined;
  };
}
