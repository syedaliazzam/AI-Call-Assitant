/**
 * Tests speaker labels in the press window (KITE_LIVE_SPEAKERS, 15 Dec 2026): pressWindow() in
 * apps/web/src/core/answer/newestQuestion.ts keeps the old window (same-speaker neighbours joined) and adds one
 * joined only when both the speaker and the voice match (byVoice); toPressContext() and buildAnswerRequest() in
 * apps/web/src/core/answer/context.ts send it as press.recentByVoice, each of the other side's lines labelled with
 * who said it, only when the call has several voices, and leave press.recent exactly as before. The server
 * accepts it (apps/web/src/server/validate.ts). All words are invented.
 */
import { describe, expect, it } from 'vitest';
import { buildAnswerRequest, emptyLog, toPressContext } from '@/core/answer/context';
import { pressWindow } from '@/core/answer/newestQuestion';
import type { Session } from '@/core/storage/types';
import type { Utterance } from '@/core/transcript/transcript';
import { whoOf } from '@/core/transcript/voices';
import { parseAnswerRequest } from '@/server/validate';

/** When the call connected (Unix ms). */
const START = 1_000_000;

/**
 * An invented final line.
 *
 * @param id      Line id.
 * @param speaker Who spoke.
 * @param text    What was said.
 * @param startS  Start, seconds after START.
 * @param voice   Which of the other side's voices, if known.
 * @returns The line.
 */
function line(
  id: string,
  speaker: 'you' | 'them',
  text: string,
  startS: number,
  voice?: number,
): Utterance {
  return {
    id,
    speaker,
    text,
    tStart: START + startS * 1000,
    tEnd: START + (startS + 3) * 1000,
    final: true,
    ...(voice !== undefined ? { voice } : {}),
  };
}

/** A meeting: the host asks Dev for an update, Dev gives it (two voices on the other side). */
const MEETING: Utterance[] = [
  line('a', 'them', 'Dev, do you want to start?', 10, 1),
  line('b', 'them', 'Sure. Sign-in is still being built.', 14, 3),
  line('c', 'them', 'I will look into the blockers today.', 18, 3),
];

/** The same words from one voice. */
const ONE_VOICE: Utterance[] = MEETING.map(({ voice: _voice, ...rest }) => rest);

/** An invented session. */
const SESSION: Session = {
  id: 's1',
  type: 'regular',
  company: '',
  role: '',
  description: '',
  preferences: {
    language: 'en',
    model: 'fast',
    style: { format: 'headline+bullets', length: 'medium', tone: 'simple' },
    keyTerms: '',
  },
  instructions: '',
  saveTranscript: true,
  autoAnswer: false,
  createdAt: 1,
  status: 'live',
  lastActiveAt: null,
};

describe('pressWindow() by voice', () => {
  it('keeps the old window and joins by voice only in byVoice', () => {
    const window = pressWindow(MEETING, null, START + 22_000);
    expect(window.stretches.map((stretch) => stretch.text)).toEqual([
      'Dev, do you want to start? Sure. Sign-in is still being built. I will look into the blockers today.',
    ]);
    expect(window.byVoice?.map((stretch) => [stretch.voice, stretch.lineId, stretch.text])).toEqual(
      [
        [1, 'a', 'Dev, do you want to start?'],
        [3, 'b', 'Sure. Sign-in is still being built. I will look into the blockers today.'],
      ],
    );
  });
});

describe('toPressContext() with a voice labeller', () => {
  it('sends recentByVoice with who said each line, and recent as before', () => {
    const window = pressWindow(MEETING, null, START + 22_000);
    const who = whoOf(MEETING);
    const plain = toPressContext(window, undefined, START);
    const labelled = toPressContext(window, undefined, START, (stretch) =>
      who(MEETING.find((candidate) => candidate.id === stretch.lineId)!),
    );
    expect(labelled.recent).toEqual(plain.recent);
    expect(plain.recentByVoice).toBeUndefined();
    expect(labelled.recentByVoice).toEqual([
      { speaker: 'them', text: 'Dev, do you want to start?', at: 10, who: 'Speaker 1' },
      {
        speaker: 'them',
        text: 'Sure. Sign-in is still being built. I will look into the blockers today.',
        at: 14,
        who: 'Speaker 3',
      },
    ]);
  });

  it('sends no split window for a call with one voice', () => {
    const window = pressWindow(ONE_VOICE, null, START + 22_000);
    const who = whoOf(ONE_VOICE);
    const press = toPressContext(window, undefined, START, (stretch) =>
      who(ONE_VOICE.find((candidate) => candidate.id === stretch.lineId)!),
    );
    expect(press.recentByVoice).toBeUndefined();
    expect(press.recent).toHaveLength(1);
  });
});

describe('buildAnswerRequest() with a press', () => {
  /**
   * The request a press sends for some lines.
   *
   * @param lines The call's lines.
   * @returns The request.
   */
  const pressed = (lines: Utterance[]) =>
    buildAnswerRequest({
      session: SESSION,
      documents: [],
      lines,
      answers: [],
      mode: 'answer',
      now: START + 22_000,
      callStartedAt: START,
      log: emptyLog(),
      press: pressWindow(lines, null, START + 22_000),
    }).request;

  it('labels the split window with the voices names the call gave', () => {
    const request = buildAnswerRequest({
      session: SESSION,
      documents: [],
      lines: MEETING,
      answers: [],
      mode: 'answer',
      now: START + 22_000,
      callStartedAt: START,
      log: emptyLog(),
      press: pressWindow(MEETING, null, START + 22_000),
      voiceNames: { '3': 'Dev' },
    }).request;
    expect(request.press?.recentByVoice?.map((item) => item.who)).toEqual(['Speaker 1', 'Dev']);
    expect(request.press?.recent?.[0]).not.toHaveProperty('who');
  });

  it('sends no split window for one voice, and the server accepts both shapes', () => {
    expect(pressed(ONE_VOICE).press?.recentByVoice).toBeUndefined();
    for (const lines of [MEETING, ONE_VOICE]) {
      const request = pressed(lines);
      const parsed = parseAnswerRequest(request);
      expect(parsed.ok).toBe(true);
    }
  });
});
