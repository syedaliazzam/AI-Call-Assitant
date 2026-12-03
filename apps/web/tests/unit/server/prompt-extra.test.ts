/**
 * Tests the second try's line (ADR-0173) and the extra context of a question to the assistant (ADR-0166): src/server/prompt.ts extraContextLines() and its
 * place in the tail, its validation in src/server/validate.ts, and that a request without it keeps its bytes.
 */
import { describe, expect, it } from 'vitest';
import { MAX_EXTRA_CONTEXT_CHARS, type AnswerRequest } from '@kite/shared';
import { buildPrompt, extraContextLines, MUST_REPLY_LINE, mustReplyLines } from '@/server/prompt';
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

describe('the second try of an empty reply on one’s own (ADR-0173)', () => {
  it('says that a reply is waited for, after the reminder; every other request keeps its bytes', () => {
    const first = tail(REQUEST);
    expect(first).not.toContain('waits for your reply');
    const second = tail({ ...REQUEST, mustReply: true });
    expect(second).toContain(JSON.stringify(MUST_REPLY_LINE).slice(1, -1));
    expect(second.indexOf('waits for your reply')).toBeGreaterThan(
      second.indexOf('Reminder from the app'),
    );
    expect(tail({ ...REQUEST, mustReply: false })).toBe(first);
    expect(mustReplyLines({ ...REQUEST, mode: 'answer', mustReply: true })).toEqual([]);
  });

  it('ADR-0175: its reminder no longer asks for the two hidden lines alone; every other reminder keeps its bytes', () => {
    const plain = tail(REQUEST);
    const must = tail({ ...REQUEST, mustReply: true });
    expect(plain).toContain('for garbled speech or none, write only those two lines');
    expect(must).not.toContain('write only those two lines');
    expect(must).toContain('this time always write the reply between them (never garbled or none)');
    // Only that clause changes.
    expect(
      must
        .replace('this time always write the reply between them (never garbled or none)', '')
        .replace(JSON.stringify(`\n${MUST_REPLY_LINE}`).slice(1, -1), ''),
    ).toBe(plain.replace('for garbled speech or none, write only those two lines', ''));
    // A key press (mode answer) never gets it, even if the field is sent.
    const press = tail({ ...REQUEST, mode: 'answer', mustReply: true });
    expect(press).toContain('for garbled speech or none, write only those two lines');
  });

  it('is a checked field of the request', () => {
    expect(parseAnswerRequest({ ...REQUEST, mustReply: true }).ok).toBe(true);
    expect(parseAnswerRequest({ ...REQUEST, mustReply: 'yes' }).ok).toBe(false);
  });
});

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
