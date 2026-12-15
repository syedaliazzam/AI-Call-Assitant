/**
 * Tests apps/web/src/server/moment.ts (ADR-0194): the fast path for a clear question to the user, the rules-based
 * fallback, the classifier's reply reading, its 1.5 s deadline, and the reader decision for typed questions. The
 * classifier call is always the test seam (no request leaves the test).
 */
import { describe, expect, it, vi } from 'vitest';
import type { CallLine } from '@kite/shared';
import {
  CLASSIFY_LINES,
  CLASSIFY_TIMEOUT_MS,
  clearQuestion,
  decideMoment,
  decideReader,
  fallbackMoment,
  firstWord,
  MOMENT_SYSTEM,
  READER_SYSTEM,
} from '@/server/moment';

vi.mock('server-only', () => ({}));

/**
 * A line from the other side.
 *
 * @param text Its words.
 * @param who  Its voice label, if any.
 * @returns The line.
 */
const them = (text: string, who?: string): CallLine => ({
  speaker: 'them',
  at: 10,
  text,
  ...(who ? { who } : {}),
});

/**
 * A line from the user.
 *
 * @param text Its words.
 * @returns The line.
 */
const you = (text: string): CallLine => ({ speaker: 'you', at: 12, text });

/**
 * Labels as prompt.ts speakerLabel() does for an unnamed other side.
 *
 * @param line The line.
 * @returns Its label.
 */
const label = (line: CallLine) => (line.speaker === 'you' ? 'You' : (line.who ?? 'Them'));

describe('clearQuestion', () => {
  it('is true for a direct question at the end of the other side’s turn', () => {
    expect(clearQuestion([them('Thanks for joining. How would you design rate limiting?')])).toBe(
      true,
    );
  });

  it('is false when the user spoke last', () => {
    expect(clearQuestion([them('How would you design it?'), you('Good question.')])).toBe(false);
  });

  it('is false for a question to the room or an invitation', () => {
    expect(clearQuestion([them('Does anybody recall what this is called?')])).toBe(false);
    expect(clearQuestion([them('That is the plan. Any questions?')])).toBe(false);
  });

  it('is false for a statement', () => {
    expect(clearQuestion([them('We should benchmark against standard formats.')])).toBe(false);
  });
});

describe('fallbackMoment', () => {
  it('is a question when the other side’s last sentence asks one', () => {
    expect(fallbackMoment([them('Does anybody recall the name?')])).toBe('question');
  });

  it('is a statement otherwise, and with nothing from the other side', () => {
    expect(fallbackMoment([them('I will look into the blockers today.')])).toBe('statement');
    expect(fallbackMoment([you('Hello?')])).toBe('statement');
    expect(fallbackMoment([])).toBe('statement');
  });

  it('is garbled when the other side’s newest line is noise by the page’s rule, even with a "?"', () => {
    expect(fallbackMoment([them('KQX ZRT PLM BRT VNX?')])).toBe('garbled');
    expect(fallbackMoment([them('the the the the the the')])).toBe('garbled');
  });
});

describe('MOMENT_SYSTEM (16 Dec 2026)', () => {
  it('offers garbled for noise and keeps unclear for a half-heard name or term', () => {
    expect(MOMENT_SYSTEM).toContain('\ngarbled: the newest words make no sense');
    expect(MOMENT_SYSTEM).toContain(
      '\nunclear: the words hinge on a misheard or half-remembered name or term and ask nothing else.',
    );
  });
});

describe('firstWord', () => {
  it('reads the first word, lower case, without punctuation', () => {
    expect(firstWord(' Statement.')).toBe('statement');
    expect(firstWord('**invite**')).toBe('invite');
    expect(firstWord('')).toBe('');
  });
});

describe('decideMoment', () => {
  it('takes the fast path for a clear question, with no classifier call', async () => {
    const ask = vi.fn();
    const decided = await decideMoment([them('What did you build at your last job?')], label, {
      model: 'm',
      ask,
    });
    expect(decided).toEqual({ moment: 'question', by: 'fast-path', ms: 0 });
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks the classifier otherwise, with the static system prompt and the labelled newest lines', async () => {
    const ask = vi.fn(async () => 'invite');
    const lines = Array.from({ length: CLASSIFY_LINES + 3 }, (_, index) =>
      them(`Line ${index}.`, 'Voice 2'),
    );
    const decided = await decideMoment(lines, label, { model: 'm', ask });
    expect(decided.moment).toBe('invite');
    expect(decided.by).toBe('classifier');
    const [system, prompt] = ask.mock.calls[0]! as unknown as [string, string];
    expect(system).toBe(MOMENT_SYSTEM);
    expect(prompt).toContain('Voice 2: Line 14.');
    // Only the newest CLASSIFY_LINES lines.
    expect(prompt).not.toContain('Line 2.');
    expect(prompt).toContain('Line 3.');
  });

  it('takes garbled from the classifier', async () => {
    const decided = await decideMoment([them('Green of sideways is planet Monday fork.')], label, {
      model: 'm',
      ask: async () => 'garbled',
    });
    expect(decided).toMatchObject({ moment: 'garbled', by: 'classifier' });
  });

  it('falls back by rules when the reply names no moment', async () => {
    const decided = await decideMoment([them('We ship on Thursday.')], label, {
      model: 'm',
      ask: async () => 'I think',
    });
    expect(decided).toMatchObject({ moment: 'statement', by: 'fallback', fallback: 'unknown' });
  });

  it('falls back by rules on an error', async () => {
    const decided = await decideMoment([them('We ship on Thursday.')], label, {
      model: 'm',
      ask: async () => {
        throw new Error('HTTP 529');
      },
    });
    expect(decided).toMatchObject({ moment: 'statement', by: 'fallback', fallback: 'error' });
  });

  it('falls back after CLASSIFY_TIMEOUT_MS even when the call ignores its signal', async () => {
    vi.useFakeTimers();
    try {
      const pending = decideMoment([them('Any thoughts on the plan')], label, {
        model: 'm',
        ask: () => new Promise<string>(() => undefined),
      });
      await vi.advanceTimersByTimeAsync(CLASSIFY_TIMEOUT_MS + 10);
      await expect(pending).resolves.toMatchObject({ by: 'fallback', fallback: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('decideReader', () => {
  it('is private by code when nobody else was heard', async () => {
    const ask = vi.fn();
    await expect(
      decideReader('What is 2 + 2?', [], true, label, { model: 'm', ask }),
    ).resolves.toEqual({ target: 'kite', by: 'code', ms: 0 });
    expect(ask).not.toHaveBeenCalled();
  });

  it('reads the classifier’s word', async () => {
    const ask = vi.fn(async () => 'private');
    const decided = await decideReader('Explain CAP theorem', [them('Hi')], false, label, {
      model: 'm',
      ask,
    });
    expect(decided).toMatchObject({ target: 'kite', by: 'classifier' });
    expect((ask.mock.calls[0] as unknown as [string])[0]).toBe(READER_SYSTEM);
    await expect(
      decideReader('What should I say?', [them('Hi')], false, label, {
        model: 'm',
        ask: async () => 'call',
      }),
    ).resolves.toMatchObject({ target: 'call', by: 'classifier' });
  });

  it('falls back to the call on an error or an unknown word', async () => {
    await expect(
      decideReader('Q', [them('Hi')], false, label, {
        model: 'm',
        ask: async () => {
          throw new Error('x');
        },
      }),
    ).resolves.toMatchObject({ target: 'call', by: 'fallback', fallback: 'error' });
    await expect(
      decideReader('Q', [them('Hi')], false, label, { model: 'm', ask: async () => 'maybe' }),
    ).resolves.toMatchObject({ target: 'call', by: 'fallback', fallback: 'unknown' });
  });
});
