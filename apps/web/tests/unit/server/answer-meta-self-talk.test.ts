/**
 * Tests for ADR-0189, the self-talk rule of withAnswerMeta({ tolerant: true }) in apps/web/src/server/answer-meta.ts
 * (isSelfTalk()), with the two leaks measured on web-searched live answers on 14 Dec 2026 (answer content invented):
 * - after the label: "Hmm, I need to format per contract.", "Here's what I'd say.", "Hmm, I'll write it properly
 *   now." are dropped, and the answer shows from its real first line;
 * - with no label: "Wait, that was wrong; here is the correct reply:" is dropped (a retraction before the reply);
 * - curly apostrophes count the same;
 * - an ordinary first line is passed on at once, also one that starts like an opener ("Here are…");
 * - answers that only look like self-talk are kept whole: "Wait times…", "That was wrong of them…", "Here is the
 *   correct answer: …", "Okay, per contract terms…", "Let me walk you through…", a long line.
 */
import type { AnswerMeta } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import {
  isSelfTalk,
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
 * Runs pieces through the tolerant live pipeline, as the answer route does.
 *
 * @param pieces The model's pieces.
 * @returns The text shown and the stats.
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
  return { text: text.trim(), stats };
}

describe('self-talk before the answer (ADR-0189)', () => {
  it('drops the measured self-talk lines after the label, and shows the answer from its first line', async () => {
    const { text, stats } = await run([
      '[[news|call|general]]\n',
      'Hmm, I need to format per contract.\n\n\n\n',
      "Here's what I'd say.\n\nHmm, I'll write it properly now.\n\n\n",
      'Example Labs released Model Nine this week, as of 14 December 2026.\n- It is faster.',
    ]);
    expect(text).toBe(
      'Example Labs released Model Nine this week, as of 14 December 2026.\n- It is faster.',
    );
    expect(stats.droppedLeadingText).toBe(true);
  });

  it('drops a retraction before the reply when there is no label', async () => {
    const { text } = await run([
      'Wait, that was wrong; here is the correct reply:\n\n\n',
      'Jane Doe is the chief executive of Example Labs, as of 14 December 2026.\n- She co-founded it.',
    ]);
    expect(text).toBe(
      'Jane Doe is the chief executive of Example Labs, as of 14 December 2026.\n- She co-founded it.',
    );
  });

  it('drops interjection-led self-talk about the search (measured on the local check)', async () => {
    const { text } = await run([
      '[[concept|call|general]]\n',
      "Hmm, I'll check the web results for you.\n\n",
      'Wait, let me correct that. The web search shows a clear answer, so here it is.\n\n',
      'Example Labs released Model Nine on 11 December 2026.\n- It reads audio directly.',
    ]);
    expect(text).toBe(
      'Example Labs released Model Nine on 11 December 2026.\n- It reads audio directly.',
    );
  });

  it('drops self-talk written with curly apostrophes, in small pieces', async () => {
    const { text } = await run([
      '[[news|call|general]]\nHere’s what',
      ' I’d say.\nModel Nine is the newest.',
    ]);
    expect(text).toBe('Model Nine is the newest.');
  });

  it('passes an ordinary first line on at once, also one that starts like an opener', async () => {
    for (const first of ['Model ', 'Here are ']) {
      const stats: ContractStats = { missingMeta: false, missingQuestion: false, strippedTags: 0 };
      const reply = withAnswerMeta<null>(
        source(['[[concept|call|general]]\n' + first, 'the rest.']),
        stats,
        {
          tolerant: true,
        },
      );
      expect((await reply.next()).value).toEqual({
        meta: { type: 'concept', target: 'call', source: 'general' },
      });
      // The first words come out before the second piece is read: the line is not held.
      expect((await reply.next()).value).toBe(first);
      await reply.return(null);
    }
  });

  it('keeps answers that only look like self-talk', async () => {
    const answers = [
      'Wait times fell by a fifth this quarter, as of 14 December 2026.',
      'That was wrong of them, and the correct figure is 12.',
      'Here is the correct answer: the capital is Paris.',
      'Okay, per contract terms the fee is 12,000 a year.',
      'Let me walk you through the pricing.',
      "Actually, here's what I'd say to the board first: we hold the price, keep the scope, and move the launch date.",
    ];
    for (const answer of answers) {
      const { text } = await run(['[[concept|call|general]]\n', `${answer}\n- One more point.`]);
      expect(text).toBe(`${answer}\n- One more point.`);
    }
  });
});

describe('isSelfTalk (ADR-0189)', () => {
  it('says yes to the measured lines and no to answers', () => {
    for (const line of [
      'Hmm, I need to format per contract.',
      "Here's what I'd say.",
      'Hmm, I’ll write it properly now.',
      'Wait, that was wrong; here is the correct reply:',
      'Okay, scratch that.',
      'Correction:',
      // Measured on the local check of 14 Dec 2026.
      "Hmm, I'll check the web results for you.",
      'Wait, let me correct that. The web search shows a clear answer, so here it is.',
    ]) {
      expect(isSelfTalk(line)).toBe(true);
    }
    for (const line of [
      'Model Nine is the newest model, as of 14 December 2026.',
      'Here are the top stories as of 14 December 2026.',
      'Wait, the deadline moved to Friday.',
      'Correction: the price is 12, not 21.',
      "Hmm, I'll be honest: we missed the date.",
      'Wait times fell by a fifth this quarter.',
    ]) {
      expect(isSelfTalk(line)).toBe(false);
    }
  });
});
