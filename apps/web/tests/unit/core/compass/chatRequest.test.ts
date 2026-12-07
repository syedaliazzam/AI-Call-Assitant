/**
 * Tests apps/web/src/core/compass/chatRequest.ts (ADR-0180 fixes, 8 Dec 2026): the history keeps the newest
 * non-empty messages, starts with a question and drops device-only marks; lines keep their newest words, the newest
 * lines, and stay under the byte budget; the meeting type is normalised. Invented content only.
 */
import { describe, expect, it } from 'vitest';
import { COMPASS_LIMITS, type CompassChatMessage } from '@kite/shared';
import { chatHistory, chatLines, chatMeetingType } from '@/core/compass/chatRequest';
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

describe('chatMeetingType', () => {
  it('turns an old technical setting into project, and falls back on the session type', () => {
    const of = (value: unknown) => chatMeetingType(value as Session);
    expect(of({ type: 'general', compass: { meetingType: 'technical' } })).toBe('project');
    expect(of({ type: 'general', compass: { meetingType: 'unknown' } })).toBe('general');
    expect(of({ type: 'interview' })).toBe('interview-candidate');
  });
});
