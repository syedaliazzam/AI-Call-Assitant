/**
 * Tests for the live answer's honesty and helpfulness rules (ADR-0158), in
 * apps/web/src/server/prompts/contract.ts (PERSONAL_FACTS_RULE, GENERAL_KNOWLEDGE_RULE, NO_PROMISE_RULE,
 * CLEAR_MEANING_RULE, in the automatic end reminder) and apps/web/src/server/prompts/defaults.ts (the default
 * prompt's "Two kinds of facts" section). They replace ADR-0088's "I'll confirm and send it after the call"
 * promise: personal and company facts stay strict (never invented); everything else is answered from general
 * knowledge; nothing commits the user to a follow-up; a missing fact gets one plain sentence. Also checks that a
 * rollback (v-previous) keeps its own bytes. ADR-0181: a question nothing covers is answered in the user's voice
 * (UNCOVERED_QUESTION_RULE), and the first line is always the opening sentence to say. All session text is invented.
 */
import type { AnswerRequest } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import { buildPrompt } from '@/server/prompt';
import {
  CLEAR_MEANING_RULE,
  GENERAL_KNOWLEDGE_RULE,
  LIVE_CONTRACT,
  NO_PROMISE_RULE,
  PERSONAL_FACTS_RULE,
  UNCOVERED_QUESTION_RULE,
} from '@/server/prompts/contract';
import { DEFAULT_LIVE_PROMPT } from '@/server/prompts/defaults';
import { CALL_REMINDER_PREVIOUS } from '@/server/prompts/rules-previous';

/** An invented answer request. */
const REQUEST: AnswerRequest = {
  mode: 'answer',
  session: {
    type: 'interview',
    company: 'Northwind (invented)',
    role: 'Backend engineer',
    description: '',
    instructions: 'Speak as a calm senior engineer.',
    keyTerms: [],
    style: { format: 'paragraph', length: 'short', tone: 'simple' },
    documents: [],
  },
  question: 'Which were the biggest wars of the last century?',
};

/**
 * The uncached tail's text (the last block of the user turn).
 *
 * @param request The request.
 * @returns The tail.
 */
function tailOf(request: AnswerRequest): string {
  const content = buildPrompt(request).messages[0]!.content;
  const blocks = Array.isArray(content) ? content : [];
  const last = blocks.at(-1);
  return last && last.type === 'text' ? last.text : '';
}

/**
 * Everything the model reads, as one text.
 *
 * @param request The request.
 * @returns The system blocks and the user turn, joined.
 */
function allText(request: AnswerRequest): string {
  const prompt = buildPrompt(request);
  const content = prompt.messages[0]!.content;
  const blocks = Array.isArray(content) ? content : [];
  return [
    ...prompt.system.map((block) => block.text),
    ...blocks.map((block) => (block.type === 'text' ? block.text : '')),
  ].join('\n');
}

describe('the two kinds of facts (ADR-0158)', () => {
  it('keeps personal and company facts strict: only from the session, never invented', () => {
    for (const fact of [
      'employers',
      'projects',
      'clients',
      'numbers',
      'salary',
      'dates',
      'commitments',
    ]) {
      expect(PERSONAL_FACTS_RULE).toContain(fact);
    }
    expect(PERSONAL_FACTS_RULE).toContain('never invent, guess, round or add to one');
    expect(PERSONAL_FACTS_RULE).toContain('keep every real CV project exactly as the CV states it');
  });

  it('answers everything else confidently from general knowledge, never refusing', () => {
    for (const subject of [
      'history',
      'technology',
      'well-known companies',
      'industries',
      'markets',
      'opinions',
    ]) {
      expect(GENERAL_KNOWLEDGE_RULE).toContain(subject);
    }
    expect(GENERAL_KNOWLEDGE_RULE).toContain('fully and confidently from your own knowledge');
    expect(GENERAL_KNOWLEDGE_RULE).toContain('never refuse');
    expect(GENERAL_KNOWLEDGE_RULE).toContain('never say you are not sure what it refers to');
    // The user's instructions set tone and voice, never a limit on general knowledge.
    expect(GENERAL_KNOWLEDGE_RULE).toContain('never a limit on general knowledge');
    // A light hedge only when genuinely unsure.
    expect(GENERAL_KNOWLEDGE_RULE).toContain('"off the top of my head"');
  });

  it('puts the rules last in the reminder, in order, after the format, and not in a rollback', () => {
    const tail = tailOf(REQUEST);
    const order = [
      PERSONAL_FACTS_RULE,
      GENERAL_KNOWLEDGE_RULE,
      UNCOVERED_QUESTION_RULE,
      NO_PROMISE_RULE,
      CLEAR_MEANING_RULE,
    ].map((rule) => tail.indexOf(rule));
    const reminder = tail.indexOf('Reminder from the app');
    expect(reminder).toBeGreaterThan(0);
    expect(order.every((at) => at > reminder)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // In a regular call nothing follows them (an interview adds its experience reminder after them).
    expect(
      tailOf({ ...REQUEST, session: { ...REQUEST.session!, type: 'regular' } })
        .trimEnd()
        .endsWith(CLEAR_MEANING_RULE),
    ).toBe(true);
    const previous = tailOf({ ...REQUEST, styleVersion: 'previous' });
    expect(previous).toContain(CALL_REMINDER_PREVIOUS);
    expect(previous).not.toContain(PERSONAL_FACTS_RULE);
  });
});

describe('no promises (ADR-0158, Fix 7)', () => {
  it('forbids committing the user to anything the session does not state', () => {
    for (const promise of [
      'sending something later',
      'follow-up call',
      'meeting',
      'deadline',
      'price',
      'discount',
    ]) {
      expect(NO_PROMISE_RULE).toContain(promise);
    }
    expect(NO_PROMISE_RULE).toContain('"I don\'t know that one off the top of my head."');
    expect(NO_PROMISE_RULE).toContain('with no promise attached');
  });

  it('never asks for a promise to confirm or send something after the call, anywhere the model reads', () => {
    const text = allText(REQUEST);
    expect(text).not.toMatch(/send (?:it|them) after the call\./);
    expect(text).not.toContain('promise to confirm');
    expect(text).not.toContain("I'll confirm the price");
  });
});

describe('clear meaning, mishearings and pushback (ADR-0158, Fixes 5 and 6)', () => {
  it('answers what is reasonably clear, reads misheard words, and answers the original question on pushback', () => {
    expect(CLEAR_MEANING_RULE).toContain('never ask "do you mean…?"');
    expect(CLEAR_MEANING_RULE).toContain('"grade three wars" is the world wars');
    expect(CLEAR_MEANING_RULE).toContain('"most compliant system" is the most complex system');
    expect(CLEAR_MEANING_RULE).toContain('answer their original question properly');
    expect(CLEAR_MEANING_RULE).toContain("Mention the user's own projects only when they help");
  });

  it('keeps "none" from swallowing a real question asked with a check such as "can you hear me?"', () => {
    expect(LIVE_CONTRACT).toContain('"Can you hear me? Tell me about yourself"');
    expect(LIVE_CONTRACT).toContain("the type is that question's, never none");
  });

  it('narrows "unclear" to words that truly cannot be understood', () => {
    expect(DEFAULT_LIVE_PROMPT).toContain(
      '- unclear: only when the words truly cannot be understood, even allowing for misheard words',
    );
  });
});

describe('questions nothing covers, and the opening sentence (ADR-0181)', () => {
  it("answers a question nothing covers in the user's voice, never pointing at the CV or context", () => {
    expect(UNCOVERED_QUESTION_RULE).toContain("still answer it in the user's first-person voice");
    expect(UNCOVERED_QUESTION_RULE).toContain(
      'never say or suggest that it is not in the CV, notes, documents or context',
    );
    expect(DEFAULT_LIVE_PROMPT).toContain(
      'Never say or hint that it is not in the CV, the notes, the documents or the context.',
    );
  });

  it('gives a general answer to adapt for personal history nothing covers, with no invented facts', () => {
    expect(UNCOVERED_QUESTION_RULE).toContain('general first-person answer the user can adapt');
    expect(UNCOVERED_QUESTION_RULE).toContain(
      'no invented employer, date, number, project or result',
    );
    // The "don't know" sentence is only for a specific fact, such as a price or a date.
    expect(NO_PROMISE_RULE).toContain(
      'a specific personal or company fact that nothing gives (a price',
    );
  });

  it('makes the first line the opening sentence to say, with 2 to 4 lines after it and a Note only last', () => {
    expect(LIVE_CONTRACT).toContain(
      'The first line of an answer for the call is always the opening sentence the user says aloud first',
    );
    expect(LIVE_CONTRACT).toContain(
      'It is never a title, heading, topic name or label, and never a Note.',
    );
    expect(LIVE_CONTRACT).toContain('After it come 2 to 4 short lines');
    expect(LIVE_CONTRACT).toContain('always the very last line, never first');
    const tail = tailOf(REQUEST);
    expect(tail).toContain(
      'The first line is always the opening sentence to say aloud (never a title or label), then 2 to 4 short lines to continue with, and any Note last.',
    );
    expect(allText(REQUEST)).toContain(UNCOVERED_QUESTION_RULE);
  });
});
