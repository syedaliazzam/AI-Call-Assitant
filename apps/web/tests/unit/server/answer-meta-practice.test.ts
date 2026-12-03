/**
 * Tests for ADR-0175, withAnswerMeta({ tolerant: true }) in apps/web/src/server/answer-meta.ts with replies to a
 * question to the assistant in a role-play practice (the session's AI instructions make the assistant play the other
 * side). The call log keeps no text, so the five empty replies of the developer's test (3 Dec 2026) cannot be read
 * back: these samples are the reply shapes that end with no answer text, in the shapes ADR-0143, ADR-0157 and
 * ADR-0173 measured, with role-play words (invented content):
 * - a reply whose answer line says "The contract says…" (the rule for talk about the format took it, and never kept it,
 *   so it was empty on both tries); talk about the format itself still goes;
 * - an interviewer's "Question: …" line and "several questions … to cover": empty on a plain first try, shown when the
 *   request must get a reply (since ADR-0175 also the first try in practice);
 * - the two hidden lines alone: still empty (the page asks once more).
 */
import type { AnswerMeta } from '@kite/shared';
import { describe, expect, it } from 'vitest';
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
 * Runs a reply through the live pipeline, as app/api/answer/route.ts does.
 *
 * @param pieces       The model's pieces.
 * @param keepOnlyText True when the request must get a reply (mustReply).
 * @returns The text shown.
 */
async function shown(pieces: string[], keepOnlyText: boolean): Promise<string> {
  const stats: ContractStats = { missingMeta: false, missingQuestion: false, strippedTags: 0 };
  const items: ReplyItem[] = [];
  for await (const item of withContractFallback<null>(
    withAnswerMeta<null>(source(pieces), stats, { tolerant: true, keepOnlyText }),
    FALLBACK,
    stats,
  ))
    items.push(item);
  return items
    .filter((item): item is string => typeof item === 'string')
    .join('')
    .trim();
}

describe('role-play replies in practice (ADR-0175)', () => {
  it('shows a reply that says "The contract says…", on every try', async () => {
    const reply = [
      "[[sales|call|docs]]\nThe contract says you can cancel with thirty days' notice.\n",
      '[[question|Can we cancel the plan?]]',
    ];
    for (const must of [false, true]) {
      expect(await shown(reply, must)).toBe(
        "The contract says you can cancel with thirty days' notice.",
      );
    }
  });

  it('still drops talk about the format that names the contract', async () => {
    const reply = [
      '[[sales|call|general]]\nThe contract says the hidden lines come first.\nWe could start the pilot next week.\n',
      '[[question|When can we start?]]',
    ];
    expect(await shown(reply, true)).toBe('We could start the pilot next week.');
  });

  it('shows an interviewer’s question and opening when the request must get a reply', async () => {
    const question = [
      '[[smalltalk|call|general]]\nQuestion: Can you walk me through your last project?\n',
      '[[question|Hello, I am here for the interview.]]',
    ];
    expect(await shown(question, false)).toBe('');
    expect(await shown(question, true)).toBe('Can you walk me through your last project?');
    const opening = [
      "[[smalltalk|call|general]]\nWelcome! I have several questions to cover today, so let's begin with your background.\n",
      '[[question|Hi, thanks for having me.]]',
    ];
    expect(await shown(opening, true)).toBe(
      "Welcome! I have several questions to cover today, so let's begin with your background.",
    );
  });

  it('a reply of the two hidden lines alone is still empty (the page asks once more)', async () => {
    expect(await shown(['[[none|call|general]]\n[[question|Thanks.]]'], true)).toBe('');
  });
});
