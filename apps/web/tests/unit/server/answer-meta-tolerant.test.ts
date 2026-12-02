/**
 * Tests for ADR-0143, withAnswerMeta({ tolerant: true }) in apps/web/src/server/answer-meta.ts (live answers read
 * the reply's start tolerantly instead of stopping on a copied template), with the reply shapes measured on
 * 30 Nov 2026 (invented scenario content):
 * - the question line written first, then reasoning about the format, then the real hidden line: the question and
 *   the label are kept, the reasoning goes, the answer shows;
 * - a crossed line ("[[question|…|call|docs]]"): its question and label are kept, the answer shows;
 * - a copied "[[question|for|source]]" with chatter after it on the same line, then the real line: both go;
 * - chatter right after the label ("line: type sales, for call…", "Actually, this is a question for the call…"):
 *   dropped, while an ordinary answer line after the label is passed on at once;
 * - only hidden lines: no text, so the page asks again (ADR-0112);
 * - an answer that merely mentions a contract is shown whole; and mergedQuestionLine() reads the values.
 */
import type { AnswerMeta } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import {
  mergedQuestionLine,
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
 * Runs pieces through the tolerant live pipeline.
 *
 * @param pieces       The model's pieces.
 * @param keepOnlyText ADR-0173: the second try of an empty reply.
 * @returns The text shown, the labels and questions sent, and the stats.
 */
async function run(pieces: string[], keepOnlyText = false) {
  const stats: ContractStats = { missingMeta: false, missingQuestion: false, strippedTags: 0 };
  const items: ReplyItem[] = [];
  for await (const item of withContractFallback<null>(
    withAnswerMeta<null>(source(pieces), stats, { tolerant: true, keepOnlyText }),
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
  return { text: text.trim(), metas, questions, stats };
}

describe('withAnswerMeta, tolerant (ADR-0143)', () => {
  it('keeps the question and the real label when the question line came first, with reasoning between', async () => {
    const { text, metas, questions } = await run([
      "[[question|When's the queue migration due?]]\n\nWait, the required format says start with hidden type line. Let me produce:\n\n",
      '[[concept|call|general]]\nThe migration has no date yet, so I will confirm it after the call.',
    ]);
    expect(text).toBe('The migration has no date yet, so I will confirm it after the call.');
    expect(metas).toEqual([{ type: 'concept', target: 'call', source: 'general' }]);
    expect(questions).toEqual(["When's the queue migration due?"]);
  });

  it('reads a crossed question line: its question and label, then the answer', async () => {
    const { text, metas, questions } = await run([
      "[[question|When's the migration due?|behavioural|call|docs]]\n\nFriday 11 December, end of sprint 42.",
    ]);
    expect(text).toBe('Friday 11 December, end of sprint 42.');
    expect(metas).toEqual([{ type: 'behavioural', target: 'call', source: 'docs' }]);
    expect(questions).toEqual(["When's the migration due?"]);
  });

  it('drops a copied template with chatter on its line, then uses the real line', async () => {
    const { text, metas } = await run([
      '[[question|for|source]] — mapping: type=sales, for=call, source=call\n\n[[sales|call|call]]\nThe total is 28,000.',
    ]);
    expect(text).toBe('The total is 28,000.');
    expect(metas).toEqual([{ type: 'sales', target: 'call', source: 'call' }]);
  });

  it('drops chatter right after the label, and passes an ordinary answer line on at once', async () => {
    const chatter = await run([
      '[[sales|call|docs]]\nline: type sales, for call, source docs.\n\nPricing is not in the documents, so I will confirm it.',
    ]);
    expect(chatter.text).toBe('Pricing is not in the documents, so I will confirm it.');
    const stats: ContractStats = { missingMeta: false, missingQuestion: false, strippedTags: 0 };
    const reply = withAnswerMeta<null>(
      source(['[[concept|call|general]]\nUse ', 'an outbox']),
      stats,
      {
        tolerant: true,
      },
    );
    expect((await reply.next()).value).toEqual({
      meta: { type: 'concept', target: 'call', source: 'general' },
    });
    // The first words come out before the second piece is read: an ordinary line is not held.
    expect((await reply.next()).value).toBe('Use ');
    await reply.return(null);
  });

  it('ends with no text when the reply holds only hidden lines (the page asks again)', async () => {
    const { text, questions } = await run([
      '[[question|for|source]]\n[[question|What was the root cause again?]]',
    ]);
    expect(text).toBe('');
    expect(questions).toEqual(['What was the root cause again?']);
  });

  it('shows an answer that merely mentions a contract, whole', async () => {
    const { text } = await run([
      '[[sales|call|docs]]\nLaunch timing would hold, unless the contract slips past the 8th.\n- Then I would move the beta.',
    ]);
    expect(text).toBe(
      'Launch timing would hold, unless the contract slips past the 8th.\n- Then I would move the beta.',
    );
  });
});

describe('mergedQuestionLine (ADR-0143)', () => {
  it('reads the question and a label without a type', () => {
    expect(mergedQuestionLine(['Is it in scope?', 'call', 'docs'])).toEqual({
      question: 'Is it in scope?',
      meta: { type: 'other', target: 'call', source: 'docs' },
    });
  });

  it('reads nothing from a copied template', () => {
    expect(mergedQuestionLine(['for', 'source'])).toEqual({ question: null, meta: null });
  });
});

describe('the second try of an empty reply (ADR-0173)', () => {
  const label = '[[sales|kite|call]]\n';
  const last = '\n[[question|What does it cost?]]';

  it('shows the reply’s only text, which had been taken for talk about the format', async () => {
    // A person being played may really ask a question with its label, or speak of several questions.
    for (const [said, shown] of [
      ['Question: what does it cost per month?', 'what does it cost per month?'],
      [
        'Actually, we have several questions you would have to answer first.',
        'Actually, we have several questions you would have to answer first.',
      ],
    ] as const) {
      // This is how both tries came back empty before.
      expect((await run([label, said, last])).text.trim()).toBe('');
      expect((await run([label, said, last], true)).text.trim()).toBe(shown);
    }
  });

  it('keeps talk about the hidden lines out, and changes nothing for a reply with other text', async () => {
    expect(
      (await run([label, 'Wait, the required format says a hidden line.', last], true)).text,
    ).toBe('');
    const more = [label, 'Question: what does it cost?\nAbout twenty thousand for us.', last];
    expect((await run(more, true)).text).toBe((await run(more)).text);
  });
});
