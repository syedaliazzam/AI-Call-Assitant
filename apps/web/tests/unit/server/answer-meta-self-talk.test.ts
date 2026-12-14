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

/** ADR-0190: the three leaks measured with the trusted-site search on 14 Dec 2026, as the model wrote them. */
const LABEL_LEAKS = [
  "Hmm, wait — the type should reflect the question. This is a general knowledge question about OpenAI's latest model, so source is general/web. Correcting:",
  'Hmm, wait — this is a typed factual question, so the type should be concept and for should be kite (the user is asking for themselves). Correcting:',
  "Hmm, wait: this is a typed question from the user, not a call, and it's general knowledge with web results. So type should be concept, for kite, source general... but web results support it, so source docs? Source is where facts mainly come from: the web results are a source of the facts, closest to docs. I'll use docs.",
];

describe('talk about the hidden label before the answer (ADR-0190)', () => {
  it('says yes to the three measured leaks, whatever their length', () => {
    for (const line of LABEL_LEAKS) {
      expect(line.length).toBeGreaterThan(100);
      expect(isSelfTalk(line)).toBe(true);
    }
    // Shorter forms of the same talk.
    expect(
      isSelfTalk('Hmm, wait — the type should reflect the question… so source docs? … Correcting:'),
    ).toBe(true);
    expect(isSelfTalk('Wait, the type should be concept. Correcting:')).toBe(true);
    expect(isSelfTalk('Actually, type = concept, source = general.')).toBe(true);
    expect(isSelfTalk('Let me fix the label: for should be kite, source docs.')).toBe(true);
    expect(isSelfTalk('I need to correct the header: type is concept, for call.')).toBe(true);
  });

  it('says no to answers that name a type or a source', () => {
    for (const line of [
      'The source is the company blog, as of 14 December 2026.',
      'Actually, the source of the delay was the supplier, and the type of contract matters too.',
      'Okay, the source is general industry data, so treat it as a rough guide.',
      'Wait, what type should we pick? For most teams, the standard plan.',
      'Hmm, the open source docs say version 26 is the long-term release, and the type should be set to module.',
      'Actually, for call centres the best type is the Pro plan.',
      'So the type of model you want depends on the budget; the general rule is to start small.',
      'Correcting the earlier figure: revenue was 12 million, not 21.',
      'Wait times fell by a fifth this quarter, and the source is the annual report.',
      'Here is the correct answer: Paris.',
      'Type 2 diabetes is the most common form; the source is the WHO.',
    ]) {
      expect(isSelfTalk(line)).toBe(false);
    }
  });

  it('drops each measured leak after the label, with a second label after it, and shows the answer', async () => {
    const answer =
      'Example Labs released Model Nine on 11 December 2026.\n- It reads audio directly.';
    for (const leak of LABEL_LEAKS) {
      // In small pieces, as the model streams.
      const pieces = (
        `[[concept|kite|general]]\n${leak}\n\n[[concept|kite|general]]\n` + answer
      ).match(/[\s\S]{1,7}/g)!;
      const { text, stats } = await run(pieces);
      expect(text).toBe(answer);
      expect(stats.droppedLeadingText).toBe(true);
    }
  });

  it('drops a leak with no label before it', async () => {
    const answer = 'Jane Doe is the chief executive of Example Labs, as of 14 December 2026.';
    const { text } = await run([`${LABEL_LEAKS[1]!}\n\n\n`, answer]);
    expect(text).toBe(answer);
  });

  it('holds a leak past 500 characters to its end, and drops it', async () => {
    const long = `${LABEL_LEAKS[2]!} ${'The web results are the main source of the facts here. '.repeat(10)}`;
    expect(long.length).toBeGreaterThan(500);
    const answer = 'Model Nine is the newest, as of 14 December 2026.';
    const pieces = `[[concept|kite|general]]\n${long}\n\n${answer}`.match(/[\s\S]{1,9}/g)!;
    const { text } = await run(pieces);
    expect(text).toBe(answer);
  });

  it('keeps an answer that names a type or a source, and sends its first words at once', async () => {
    const answers = [
      'The source is the company blog, as of 14 December 2026.',
      'Actually, the source of the delay was the supplier, and the type of contract matters too.',
      'Okay, the source is general industry data, so treat it as a rough guide.',
    ];
    for (const answer of answers) {
      const { text } = await run(['[[concept|call|general]]\n', `${answer}\n- One more point.`]);
      expect(text).toBe(`${answer}\n- One more point.`);
    }
    const stats: ContractStats = { missingMeta: false, missingQuestion: false, strippedTags: 0 };
    const reply = withAnswerMeta<null>(
      source(['[[concept|call|general]]\nThe source ', 'is the blog.']),
      stats,
      { tolerant: true },
    );
    expect((await reply.next()).value).toEqual({
      meta: { type: 'concept', target: 'call', source: 'general' },
    });
    // The first words come out before the second piece is read: the line is not held.
    expect((await reply.next()).value).toBe('The source ');
    await reply.return(null);
  });
});
