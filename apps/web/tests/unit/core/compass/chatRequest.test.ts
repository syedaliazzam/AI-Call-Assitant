/**
 * Tests apps/web/src/core/compass/chatRequest.ts (ADR-0180 fixes, 8 Dec 2026): the history keeps the newest
 * non-empty messages, starts with a question and drops device-only marks; lines keep their newest words, the newest
 * lines, and stay under the byte budget; the meeting type is normalised. ADR-0182: the CV is clipped to its start
 * and sent only when there is one; practice keeps only answers said on the call, labelled "Them (assistant)" while
 * nobody else is heard. ADR-0196: the chosen model is sent only when there is one. Invented content only.
 */
import { describe, expect, it } from 'vitest';
import { COMPASS_LIMITS, type CompassChatMessage } from '@kite/shared';
import {
  buildChatRequest,
  chatHistory,
  chatLines,
  chatMeetingType,
  chatResume,
  practiceAnswers,
} from '@/core/compass/chatRequest';
import type { Session } from '@/core/storage/types';

describe('chatHistory', () => {
  it('keeps the newest non-empty messages, starting with a question, without marks', () => {
    const messages: CompassChatMessage[] = [
      { role: 'assistant', text: 'Orphan reply' },
      { role: 'user', text: 'Q1' },
      { role: 'assistant', text: '' },
      { role: 'user', text: 'Q2' },
      { role: 'assistant', text: 'A2', cut: true },
    ];
    expect(chatHistory(messages)).toEqual([
      { role: 'user', text: 'Q1' },
      { role: 'user', text: 'Q2' },
      { role: 'assistant', text: 'A2' },
    ]);
  });

  it('never sends more than chatHistory messages', () => {
    const many: CompassChatMessage[] = Array.from({ length: 101 }, (_, index) => ({
      role: index % 2 ? 'assistant' : 'user',
      text: `m${index}`,
    }));
    const kept = chatHistory(many);
    expect(kept.length).toBeLessThanOrEqual(COMPASS_LIMITS.chatHistory);
    expect(kept[0]!.role).toBe('user');
    expect(kept.at(-1)!.text).toBe('m100');
  });
});

describe('chatLines', () => {
  it('keeps the newest lines within the byte budget, oldest first, times from Connect', () => {
    const long = 'é'.repeat(COMPASS_LIMITS.chatLineChars);
    const lines = Array.from({ length: 1_500 }, (_, index) => ({
      id: `u${index}`,
      speaker: 'them' as const,
      text: long,
      tStart: 5_000 + index * 1_000,
    }));
    const picked = chatLines(lines, 5_000);
    const bytes = picked.reduce((sum, line) => sum + new TextEncoder().encode(line.text).length, 0);
    expect(bytes).toBeLessThanOrEqual(COMPASS_LIMITS.chatLinesBytes);
    expect(picked.at(-1)!.id).toBe('u1499');
    expect(picked.at(-1)!.at).toBe(1_499);
    expect(picked.length).toBeLessThan(1_500);
  });

  it('counts a line from before Connect as second 0', () => {
    expect(chatLines([{ id: 'u1', speaker: 'you', text: ' hi ', tStart: 1 }], 5_000)).toEqual([
      { id: 'u1', speaker: 'you', text: 'hi', at: 0 },
    ]);
  });
});

describe('chatResume (ADR-0182, C-14)', () => {
  it('keeps the CV’s first chatResume characters, and nothing for a blank or missing CV', () => {
    const cv = `Roles first. ${'x'.repeat(9_000)}`;
    expect(chatResume(cv)).toHaveLength(COMPASS_LIMITS.chatResume);
    expect(chatResume(cv)!.startsWith('Roles first.')).toBe(true);
    expect(chatResume('   ')).toBeUndefined();
    expect(chatResume(undefined)).toBeUndefined();
  });

  it('goes into the brief only when there is one', () => {
    const base = {
      callId: 'c1',
      session: { type: 'interview' } as unknown as Session,
      lines: [],
      callStartedAt: 0,
      history: [],
      question: 'Q?',
    };
    expect(buildChatRequest({ ...base, resume: 'My CV' }).brief.resume).toBe('My CV');
    expect(buildChatRequest(base).brief).not.toHaveProperty('resume');
  });

  it('ADR-0196: sends the chosen model only when there is one', () => {
    const base = {
      callId: 'c1',
      session: { type: 'interview' } as unknown as Session,
      lines: [],
      callStartedAt: 0,
      history: [],
      question: 'Q?',
    };
    expect(buildChatRequest({ ...base, model: 'haiku' }).model).toBe('haiku');
    expect(buildChatRequest(base)).not.toHaveProperty('model');
  });
});

describe('practiceAnswers (ADR-0182, C-18)', () => {
  it('keeps finished answers said on the call; never private, screenshot or unfinished ones', () => {
    const kept = practiceAnswers([
      { id: '1', mode: 'answer', status: 'done', text: 'Said', askedAt: 10 },
      {
        id: '2',
        mode: 'chat',
        status: 'done',
        text: 'Said too',
        askedAt: 20,
        meta: { target: 'call' },
      },
      {
        id: '3',
        mode: 'chat',
        status: 'done',
        text: 'Private',
        askedAt: 30,
        meta: { target: 'kite' },
      },
      { id: '4', mode: 'screenshot', status: 'done', text: 'Screen', askedAt: 40 },
      { id: '5', mode: 'answer', status: 'streaming', text: 'Half', askedAt: 50 },
    ]);
    expect(kept).toEqual([
      { id: '1', text: 'Said', at: 10 },
      { id: '2', text: 'Said too', at: 20 },
    ]);
  });

  it('labels them "Them (assistant)" only while nobody else is heard', () => {
    const answers = [{ id: '1', text: 'Hello from the other side.', at: 6_000 }];
    const you = [{ id: 'y1', speaker: 'you' as const, text: 'Hi', tStart: 5_000 }];
    expect(chatLines(you, 5_000, { answers }).map((line) => line.who ?? line.speaker)).toEqual([
      'you',
      'Them (assistant)',
    ]);
    const them = [
      ...you,
      { id: 't1', speaker: 'them' as const, text: 'A real person said this', tStart: 5_500 },
    ];
    expect(chatLines(them, 5_000, { answers }).map((line) => line.id)).toEqual(['y1', 't1']);
  });
});

describe('chatMeetingType', () => {
  it('turns an old technical setting into project, and falls back on the session type', () => {
    const of = (value: unknown) => chatMeetingType(value as Session);
    expect(of({ type: 'general', compass: { meetingType: 'technical' } })).toBe('project');
    expect(of({ type: 'general', compass: { meetingType: 'unknown' } })).toBe('general');
    expect(of({ type: 'interview' })).toBe('interview-candidate');
  });
});
