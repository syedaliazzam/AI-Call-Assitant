/**
 * Tests for ADR-0157 in apps/web/src/server/answer-meta.ts (withAnswerMeta with `tolerant`, then
 * withContractFallback) and apps/web/src/core/answer/finishedReply.ts: the reply shapes a key press can bring now
 * that it sends everything said since the last answer and the model writes one combined answer. For each shape the
 * card gets the answer text (never empty when the model wrote an answer), the label, and the model's own one-line
 * summary as the card's question; reasoning about the window or a visible "Question:" line never reaches the card;
 * a reply with no answer text is asked again once, then removed (no empty card). All content is invented.
 */
import type { AnswerMeta } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import { finishedReplyAction } from '@/core/answer/finishedReply';
import {
  withAnswerMeta,
  withContractFallback,
  type ContractStats,
  type ReplyItem,
} from '@/server/answer-meta';

/** The default label. */
const FALLBACK: AnswerMeta = { type: 'other', target: 'call', source: 'general' };

/**
 * A reply source from pieces.
 *
 * @param pieces The pieces.
 * @yields Each piece.
 * @returns A fake result.
 */
async function* source(pieces: string[]): AsyncGenerator<string, null, undefined> {
  for (const piece of pieces) yield piece;
  return null;
}

/**
 * Runs pieces through the live route's tolerant pipeline.
 *
 * @param pieces The model's pieces.
 * @returns The text shown, the labels and questions sent.
 */
async function run(pieces: string[]) {
  const stats: ContractStats = { missingMeta: false, missingQuestion: false, strippedTags: 0 };
  const items: ReplyItem[] = [];
  for await (const item of withContractFallback<null>(
    withAnswerMeta<null>(source(pieces), stats, { tolerant: true }),
    FALLBACK,
    stats,
  ))
    items.push(item);
  const text = items.filter((item): item is string => typeof item === 'string').join('');
  const metas = items.flatMap((item) =>
    typeof item === 'object' && 'meta' in item ? [item.meta] : [],
  );
  const questions = items.flatMap((item) =>
    typeof item === 'object' && 'question' in item ? [item.question] : [],
  );
  return { text: text.trim(), metas, questions };
}

/**
 * Splits a reply into pieces of a few characters, as a stream arrives.
 *
 * @param reply The whole reply.
 * @param size  Characters per piece.
 * @returns The pieces.
 */
function pieces(reply: string, size = 7): string[] {
  const out: string[] = [];
  for (let i = 0; i < reply.length; i += size) out.push(reply.slice(i, i + size));
  return out;
}

describe('combined answers through the tolerant reader (ADR-0157)', () => {
  it('reads a well-formed combined answer: label, spoken answer, and the summary as the question', async () => {
    const reply =
      '[[behavioural|call|docs]]\nYes, I can hear you clearly. I have spent five years building payment backends, most recently a ledger service for a regional bank.\n\nBefore that I worked on fraud checks.\n[[question|Can you hear me, and can you tell me about yourself?]]';
    const { text, metas, questions } = await run(pieces(reply));
    expect(metas).toEqual([{ type: 'behavioural', target: 'call', source: 'docs' }]);
    expect(text.startsWith('Yes, I can hear you clearly.')).toBe(true);
    expect(text).toContain('Before that I worked on fraud checks.');
    expect(text).not.toContain('[[');
    expect(questions).toEqual(['Can you hear me, and can you tell me about yourself?']);
  });

  it('keeps the summary and the answer when the question line came first with several questions in it', async () => {
    const { text, metas, questions } = await run(
      pieces(
        '[[question|What is your notice period, why are you leaving, and when can you start?]]\n[[behavioural|call|docs]]\nMy notice period is one month, and I am leaving to work on larger systems.',
      ),
    );
    expect(metas[0]?.type).toBe('behavioural');
    expect(questions[0]).toBe(
      'What is your notice period, why are you leaving, and when can you start?',
    );
    expect(text).toBe('My notice period is one month, and I am leaving to work on larger systems.');
  });

  it('drops a visible "Question:" line and reasoning about the window before the answer', async () => {
    for (const before of [
      'Question: Can you hear me, and tell me about yourself?',
      "They're really asking about my background, so I'll answer that.",
      'The other person is asking two things since my last answer.',
      'They asked several things, so I will cover each in order.',
      '<since_last_answer>',
    ]) {
      const { text, metas } = await run(
        pieces(
          `[[smalltalk|call|call]]\n${before}\nYes, loud and clear. I build data pipelines.\n[[question|Can you hear me?]]`,
        ),
      );
      expect(metas[0]?.type).toBe('smalltalk');
      expect(text).toBe('Yes, loud and clear. I build data pipelines.');
    }
  });

  it('never drops a first-person answer line that only looks like the start of reasoning', async () => {
    const { text } = await run(
      pieces(
        '[[behavioural|call|docs]]\nThey asked me to lead the migration, so I split it into three stages.\n[[question|Tell me about a migration you led?]]',
      ),
    );
    expect(text).toBe('They asked me to lead the migration, so I split it into three stages.');
  });

  it('leaves no empty card: a reply with only hidden lines and chatter is asked again once, then removed', async () => {
    const { text } = await run(
      pieces(
        '[[question|for|source]]\nWait, the required format says start with hidden type line.\n[[none|call|call]]\n[[question|Can you hear me?]]',
      ),
    );
    expect(text).toBe('');
    expect(finishedReplyAction(text, {}, false)).toBe('retry');
    expect(finishedReplyAction(text, {}, true)).toBe('give-up');
    expect(finishedReplyAction('Yes, I can hear you.', {}, false)).toBe('show');
  });
});
