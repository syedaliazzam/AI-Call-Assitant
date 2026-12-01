/**
 * Tests for ADR-0157, the conversation window a key press sends: toPressContext() in
 * apps/web/src/core/answer/context.ts (everything both sides said since the last answer, at most about two minutes
 * back, with speaker labels and times, bounded in lines and words), the prompt tail in apps/web/src/server/prompt.ts
 * (recentLines(): the window and the instruction to work out what the other person is really asking, instead of
 * one extracted question; typed questions, screenshots and auto-answers unchanged), and the request validation in
 * apps/web/src/server/validate.ts (press.recent only with an answer to the call). All words are invented.
 */
import {
  MAX_LINE_CHARS,
  MAX_PRESS_WINDOW_ITEMS,
  MAX_PRESS_WINDOW_WORDS,
  PRESS_WINDOW_MS,
  type AnswerRequest,
} from '@kite/shared';
import { describe, expect, it } from 'vitest';
import { toPressContext } from '@/core/answer/context';
import { pressWindow } from '@/core/answer/newestQuestion';
import type { Utterance } from '@/core/transcript/transcript';
import { buildPrompt, RECENT_HEADING, RECENT_INSTRUCTION } from '@/server/prompt';
import { parseAnswerRequest } from '@/server/validate';

/** When the invented call connected (Unix ms). */
const START = 1_800_000_000_000;

/**
 * Second s of the call, as Unix ms.
 *
 * @param seconds Seconds since the call connected.
 * @returns Unix ms.
 */
const at = (seconds: number) => START + seconds * 1_000;

/**
 * A final transcript line.
 *
 * @param id      Its id.
 * @param speaker Who said it.
 * @param text    Its words.
 * @param start   Start, seconds into the call.
 * @param end     End, seconds into the call.
 * @returns The line.
 */
function line(
  id: string,
  speaker: 'you' | 'them',
  text: string,
  start: number,
  end: number,
): Utterance {
  return { id, speaker, text, tStart: at(start), tEnd: at(end), final: true };
}

/** An invented interview session. */
const SESSION: NonNullable<AnswerRequest['session']> = {
  type: 'interview',
  company: 'Northwind (invented)',
  role: 'Backend engineer',
  description: '',
  instructions: '',
  keyTerms: [],
  style: { format: 'paragraph', length: 'short', tone: 'simple' },
  documents: [],
};

/**
 * The uncached tail of a request's prompt.
 *
 * @param request The request.
 * @returns The tail's text.
 */
function tailOf(request: AnswerRequest): string {
  const content = buildPrompt(request).messages[0]!.content;
  const blocks = Array.isArray(content) ? content : [];
  const last = blocks.at(-1);
  return last && last.type === 'text' ? last.text : '';
}

describe('the window a key press sends (ADR-0157)', () => {
  it('reaches about two minutes back at most', () => {
    expect(PRESS_WINDOW_MS).toBe(120_000);
  });

  it('holds both sides since the last answer, oldest first, with speakers and times', () => {
    const lines = [
      line('t0', 'them', 'What did you work on before this?', 5, 8),
      line('t1', 'them', 'Can you hear me?', 40, 41.5),
      line('y1', 'you', 'Yes, I can hear you fine.', 42, 44),
      line('t2', 'them', 'Great. Tell me about yourself.', 45, 48),
    ];
    // The last answer covered speech up to second 10.
    const press = toPressContext(pressWindow(lines, at(10), at(49)), undefined, START);
    expect(press.recent).toEqual([
      { speaker: 'them', text: 'Can you hear me?', at: 40 },
      { speaker: 'you', text: 'Yes, I can hear you fine.', at: 42 },
      { speaker: 'them', text: 'Great. Tell me about yourself.', at: 45 },
    ]);
  });

  it('keeps several questions asked together in one window', () => {
    const lines = [
      line('t1', 'them', 'What is your notice period?', 60, 62),
      line('t2', 'them', 'And why are you leaving? When could you start?', 63, 67),
    ];
    const press = toPressContext(pressWindow(lines, null, at(68)), undefined, START);
    expect(press.recent?.map((item) => item.text).join(' ')).toBe(
      'What is your notice period? And why are you leaving? When could you start?',
    );
  });

  it('stays bounded: at most MAX_PRESS_WINDOW_ITEMS lines and MAX_PRESS_WINDOW_WORDS words', () => {
    const lines: Utterance[] = [];
    for (let i = 0; i < 80; i += 1) {
      lines.push(
        line(
          `l${i}`,
          i % 2 === 0 ? 'them' : 'you',
          'one two three four five six seven eight',
          i * 1.4,
          i * 1.4 + 1.2,
        ),
      );
    }
    const press = toPressContext(pressWindow(lines, null, at(115)), undefined, START);
    expect(press.recent!.length).toBeLessThanOrEqual(MAX_PRESS_WINDOW_ITEMS);
    const words = press.recent!.flatMap((item) => item.text.split(/\s+/).filter(Boolean)).length;
    expect(words).toBeLessThanOrEqual(MAX_PRESS_WINDOW_WORDS);
  });

  it('keeps the newest words of a line longer than the line limit (a long turn ends with its question)', () => {
    const long = `${'Consolidated infrastructure migrations happened throughout quarterly planning. '.repeat(44)}So what would you do first?`;
    const press = toPressContext(
      pressWindow([line('t1', 'them', long, 1, 100)], null, at(101)),
      undefined,
      START,
    );
    const text = press.recent![0]!.text;
    expect(text.length).toBeLessThanOrEqual(MAX_LINE_CHARS);
    expect(text.endsWith('So what would you do first?')).toBe(true);
  });

  it('sends no lines without the call start (the old press context)', () => {
    const press = toPressContext(pressWindow([line('t1', 'them', 'Why?', 1, 2)], null, at(3)));
    expect(press.recent).toBeUndefined();
  });
});

describe('the prompt tail of a key press with the window (ADR-0157)', () => {
  const REQUEST: AnswerRequest = {
    mode: 'answer',
    session: SESSION,
    question: 'Great. Tell me about yourself.',
    press: {
      speaking: false,
      recent: [
        { speaker: 'them', text: 'Can you hear me?', at: 40 },
        { speaker: 'you', text: 'Yes, I can hear you fine.', at: 42 },
        { speaker: 'them', text: 'Great. Tell me about yourself.', at: 45 },
      ],
    },
  };

  it('sends the window with speaker labels and the instruction, instead of one extracted question', () => {
    const tail = tailOf(REQUEST);
    expect(tail).toContain(
      `${RECENT_HEADING}\n<since_last_answer>\n[00:40] Them: Can you hear me?\n[00:42] You: Yes, I can hear you fine.\n[00:45] Them: Great. Tell me about yourself.\n</since_last_answer>\n${RECENT_INSTRUCTION}`,
    );
    expect(tail).not.toContain('Question to answer:');
    // The end reminder still comes after it.
    expect(tail.indexOf(RECENT_INSTRUCTION)).toBeLessThan(tail.indexOf('Reminder from the app'));
  });

  it('asks for one answer to the real question, several questions combined, follow-ups from the newest topic', () => {
    expect(RECENT_INSTRUCTION).toContain('work out what the other person is really asking now');
    expect(RECENT_INSTRUCTION).toContain(
      '"Can you hear me? Tell me about yourself", a short yes, then the full answer',
    );
    expect(RECENT_INSTRUCTION).toContain('cover all of them in one natural answer');
    expect(RECENT_INSTRUCTION).toContain('from the newest topic, never an older one');
    // ADR-0107 / ADR-0133: nothing in the tail talks about the hidden lines.
    expect(RECENT_INSTRUCTION.toLowerCase()).not.toContain('hidden');
    expect(RECENT_HEADING.toLowerCase()).not.toContain('hidden');
  });

  it("uses the other person's name as their label when the session has one", () => {
    const tail = tailOf({ ...REQUEST, session: { ...SESSION, themName: 'Dana' } });
    expect(tail).toContain('[00:40] Dana: Can you hear me?');
  });

  it('keeps the extracted question for a press without a window, a typed question and a screenshot', () => {
    expect(tailOf({ ...REQUEST, press: { speaking: false } })).toContain(
      'Question to answer: Great. Tell me about yourself.',
    );
    const typed = tailOf({ mode: 'chat', session: SESSION, question: 'What is a B-tree?' });
    expect(typed).toContain('Question typed by the user: What is a B-tree?');
    expect(typed).not.toContain(RECENT_HEADING);
  });
});

describe('validation of the window (ADR-0157)', () => {
  const recent = [{ speaker: 'them', text: 'Can you hear me?', at: 40 }];

  it('accepts the window with an answer to the call', () => {
    const result = parseAnswerRequest({
      mode: 'answer',
      session: SESSION,
      press: { speaking: false, recent },
    });
    expect(result.ok).toBe(true);
  });

  it('refuses it with a typed question, and refuses more lines than the limit', () => {
    expect(
      parseAnswerRequest({
        mode: 'chat',
        session: SESSION,
        question: 'Why?',
        press: { speaking: false, recent },
      }).ok,
    ).toBe(false);
    const many = Array.from({ length: MAX_PRESS_WINDOW_ITEMS + 1 }, (_, i) => ({
      speaker: 'them',
      text: 'Why?',
      at: i,
    }));
    expect(
      parseAnswerRequest({
        mode: 'answer',
        session: SESSION,
        press: { speaking: false, recent: many },
      }).ok,
    ).toBe(false);
  });
});
