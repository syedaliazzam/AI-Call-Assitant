/**
 * Tests for speaker labels across the app (ADR-0138): the labeller URL (diarize on Nova only), the
 * LabelAssembler, Flux word times on its events (apps/web/src/core/stt/deepgram.ts); lines of two voices
 * never merging (core/transcript/merge.ts, transcript.ts); a turn per voice and a new one at a pause
 * (core/transcript/turns.ts); "who" on the answer request's and the notes' lines only when the call has two
 * or more voices (core/answer/context.ts, core/notes/generate.ts, voices.ts whoOf()); and the downloads
 * naming each voice per call (core/review/conversation.ts). All words are invented.
 */
import { describe, expect, it } from 'vitest';
import type { Session } from '@/core/storage/types';
import { buildAnswerRequest, emptyLog } from '@/core/answer/context';
import { notesRequest } from '@/core/notes/generate';
import { conversationItems, transcriptText } from '@/core/review/conversation';
import {
  buildListenUrl,
  FluxAssembler,
  LabelAssembler,
  type CloudEvent,
} from '@/core/stt/deepgram';
import { shouldMerge } from '@/core/transcript/merge';
import { createTranscript, type Utterance } from '@/core/transcript/transcript';
import { mergeTurns } from '@/core/transcript/turns';
import { whoOf } from '@/core/transcript/voices';

/**
 * Stream seconds → Unix ms, starting at 10 000 ms.
 *
 * @param seconds Stream seconds.
 * @returns Unix ms.
 */
const clock = (seconds: number) => 10_000 + Math.round(seconds * 1000);

/** An invented session. */
const SESSION: Session = {
  id: 's1',
  type: 'regular',
  company: 'Northwind Freight (invented)',
  role: 'Delivery lead',
  description: '',
  preferences: {
    language: 'en',
    model: 'fast',
    style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
    keyTerms: '',
  },
  instructions: '',
  saveTranscript: true,
  autoAnswer: false,
  createdAt: 1,
  status: 'live',
  lastActiveAt: null,
};

/**
 * A final "Them" line.
 *
 * @param id     Its id.
 * @param text   Its words.
 * @param startS Start, s.
 * @param voice  Its voice, or undefined.
 * @returns The line.
 */
function them(id: string, text: string, startS: number, voice?: number): Utterance {
  return {
    id,
    speaker: 'them',
    text,
    tStart: startS * 1000,
    tEnd: startS * 1000 + 2000,
    final: true,
    ...(voice !== undefined ? { voice } : {}),
  };
}

describe('the labeller socket (deepgram.ts)', () => {
  it('asks Nova for diarize, and never Flux', () => {
    const settings = {
      host: 'api.eu.deepgram.com',
      language: 'en' as const,
      keyterms: [],
      optional: false,
    };
    expect(buildListenUrl({ ...settings, model: 'nova-3', diarize: true })).toContain(
      'diarize=true',
    );
    expect(buildListenUrl({ ...settings, model: 'flux-general-en', diarize: true })).not.toContain(
      'diarize',
    );
  });

  it('turns a Nova result into labels on the capture clock', () => {
    const events = new LabelAssembler(clock).handle({
      type: 'Results',
      start: 1,
      duration: 2,
      is_final: true,
      channel: { alternatives: [{ words: [{ start: 1, end: 1.4, speaker: 1 }, { start: 1.5 }] }] },
    });
    expect(events).toEqual<CloudEvent[]>([
      {
        type: 'labels',
        words: [{ tStart: 11_000, tEnd: 11_400, speaker: 1 }],
        final: true,
        from: 11_000,
        to: 13_000,
      },
    ]);
  });

  it('puts Flux word times on its events when every word has them', () => {
    const events = new FluxAssembler(clock).handle({
      type: 'TurnInfo',
      event: 'Update',
      turn_index: 0,
      audio_window_start: 0,
      audio_window_end: 2,
      transcript: 'Hello there',
      words: [
        { word: 'hello', start: 0.5, end: 0.9 },
        { word: 'there', start: 1.0, end: 1.4 },
      ],
    });
    const partial = events.find((event) => event.type === 'partial');
    expect(partial?.type === 'partial' && partial.words).toEqual([
      { text: 'hello', tStart: 10_500, tEnd: 10_900 },
      { text: 'there', tStart: 11_000, tEnd: 11_400 },
    ]);
  });
});

describe('lines and turns of several voices', () => {
  it('never merges two voices, but merges one voice as before', () => {
    const previous = them('a', 'We start on Monday.', 0, 1);
    expect(
      shouldMerge(previous, {
        speaker: 'them',
        text: 'And the depots?',
        tStart: 2500,
        tEnd: 3000,
        voice: 2,
      }),
    ).toBe(false);
    expect(
      shouldMerge(previous, {
        speaker: 'them',
        text: 'With two depots.',
        tStart: 2500,
        tEnd: 3000,
        voice: 1,
      }),
    ).toBe(true);
    const transcript = createTranscript(() => 0, { schedule: () => () => undefined });
    transcript.addFinal({
      speaker: 'them',
      text: 'We start on Monday.',
      tStart: 0,
      tEnd: 2000,
      voice: 1,
    });
    transcript.addFinal({
      speaker: 'them',
      text: 'Which depots first?',
      tStart: 2200,
      tEnd: 3000,
      voice: 2,
    });
    expect(transcript.lines().map((line) => line.voice)).toEqual([1, 2]);
  });

  it('starts a new turn at a speaker change and, with labels, at a 2 s pause', () => {
    const part = (id: string, start: number, voice?: number) => ({
      id,
      speaker: 'them' as const,
      finalText: 'Words.',
      provisionalText: '',
      tStart: start,
      tEnd: start + 1000,
      ...(voice !== undefined ? { voice } : {}),
    });
    expect(mergeTurns([part('a', 0, 1), part('b', 1500, 2)])).toHaveLength(2);
    expect(mergeTurns([part('a', 0, 1), part('b', 4000, 1)])).toHaveLength(2);
    // Without labels, a 3 s pause still joins (TURN_GAP_MS), as before.
    expect(mergeTurns([part('a', 0), part('b', 4000)])).toHaveLength(1);
  });
});

describe('who said it, for Claude', () => {
  const twoVoices = [them('a', 'Which depots joined?', 1, 1), them('b', 'And when?', 5, 2)];

  it('names lines only when the call has several voices', () => {
    expect(whoOf(twoVoices, { '2': 'Simon' })(twoVoices[1]!)).toBe('Simon');
    expect(whoOf(twoVoices)(twoVoices[0]!)).toBe('Speaker 1');
    const oneVoice = [them('a', 'Which depots joined?', 1, 1)];
    expect(whoOf(oneVoice)(oneVoice[0]!)).toBeUndefined();
  });

  it("puts who on the answer request's lines, and leaves a one-voice call as it was", () => {
    const built = buildAnswerRequest({
      session: SESSION,
      documents: [],
      lines: twoVoices,
      answers: [],
      mode: 'answer',
      now: 60_000,
      callStartedAt: 0,
      log: emptyLog(),
      voiceNames: { '2': 'Simon' },
    });
    const sent = built.request.conversation?.flat() ?? [];
    expect(sent.map((item) => (item.kind === 'line' ? item.who : null))).toEqual([
      'Speaker 1',
      'Simon',
    ]);
    const single = buildAnswerRequest({
      session: SESSION,
      documents: [],
      lines: [them('a', 'Which depots joined?', 1, 1)],
      answers: [],
      mode: 'answer',
      now: 60_000,
      callStartedAt: 0,
      log: emptyLog(),
    });
    expect(JSON.stringify(single.request)).not.toContain('"who"');
  });

  it("puts who on the notes' lines", () => {
    const request = notesRequest({
      session: SESSION,
      documents: [],
      lines: twoVoices.map(({ speaker, text, tStart, voice }) => ({
        speaker,
        text,
        tStart,
        ...(voice ? { voice } : {}),
      })),
      answers: [],
      callStartedAt: 0,
      voiceNames: { '1': 'Dana' },
    });
    expect(request.lines.map((line) => line.who)).toEqual(['Dana', 'Speaker 2']);
  });
});

describe('downloads (conversation.ts)', () => {
  it('names each voice of a call with several, by the names given in that call', () => {
    const lines = [
      {
        id: 'l1',
        sessionId: 's1',
        speaker: 'them' as const,
        text: 'Which depots joined?',
        tStart: 1000,
        tEnd: 2000,
        callId: 'c1',
        voice: 1,
      },
      {
        id: 'l2',
        sessionId: 's1',
        speaker: 'them' as const,
        text: 'And when?',
        tStart: 9000,
        tEnd: 10_000,
        callId: 'c1',
        voice: 2,
      },
    ];
    const text = transcriptText(
      { company: 'Northwind', role: '', contactName: '', voiceNames: { c1: { '2': 'Simon' } } },
      conversationItems(lines, []),
    );
    expect(text).toContain('Speaker 1  00:00');
    expect(text).toContain('Simon  00:08');
  });
});
