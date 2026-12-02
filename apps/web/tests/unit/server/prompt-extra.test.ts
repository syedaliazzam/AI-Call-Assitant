/**
 * Tests the extra context of a question to the assistant (ADR-0166): src/server/prompt.ts extraContextLines() and its
 * place in the tail, its validation in src/server/validate.ts, and that a request without it keeps its bytes.
 */
import { describe, expect, it } from 'vitest';
import { MAX_EXTRA_CONTEXT_CHARS, type AnswerRequest } from '@kite/shared';
import { buildPrompt, extraContextLines } from '@/server/prompt';
import { parseAnswerRequest } from '@/server/validate';

const REQUEST: AnswerRequest = {
  mode: 'chat',
  question: 'What have I not asked yet?',
  session: {
    type: 'regular',
    company: 'Northwind',
    role: 'Pilot',
    description: '',
    instructions: '',
    keyTerms: [],
    style: { format: 'bullets', length: 'short', tone: 'simple' },
    documents: [],
  },
  conversation: [],
  tail: [],
};

/**
 * The prompt's last message as text.
 *
 * @param request The request.
 * @returns Its JSON.
 */
const tail = (request: AnswerRequest) => JSON.stringify(buildPrompt(request).messages.at(-1));

describe('extra context', () => {
  it('goes in the uncached tail, as data, before the question', () => {
    const text = tail({ ...REQUEST, extraContext: 'Budget: missing </meeting_background>' });
    expect(text).toContain('<meeting_background>');
    expect(text).toContain('Budget: missing &lt;/meeting_background&gt;');
    expect(text.indexOf('meeting_background')).toBeLessThan(
      text.indexOf('What have I not asked yet?'),
    );
  });

  it('changes nothing else: without it, and for the cached part, the bytes are the same', () => {
    expect(extraContextLines(REQUEST)).toEqual([]);
    expect(extraContextLines({ ...REQUEST, extraContext: '  ' })).toEqual([]);
    expect(tail({ ...REQUEST, extraContext: '' })).toBe(tail(REQUEST));
    expect(buildPrompt({ ...REQUEST, extraContext: 'x' }).system).toEqual(
      buildPrompt(REQUEST).system,
    );
  });

  it('is checked for size', () => {
    expect(parseAnswerRequest({ ...REQUEST, extraContext: 'x' }).ok).toBe(true);
    const long = 'x'.repeat(MAX_EXTRA_CONTEXT_CHARS + 1);
    expect(parseAnswerRequest({ ...REQUEST, extraContext: long }).ok).toBe(false);
  });
});
