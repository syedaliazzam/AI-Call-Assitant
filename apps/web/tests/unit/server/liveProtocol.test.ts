/**
 * Tests apps/web/src/server/liveProtocol.ts (ADR-0193, ADR-0194): the KITE_LIVE_PROTOCOL allowlist, the plan made
 * before the answer, the narrow protocol-word backstop, and withLiveProtocol()'s reply reader (the label before the
 * first word, the trailing machine line taken out, leading talk dropped, the final label and the card's line). The
 * classifier is always the test seam.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AnswerMeta, AnswerRequest, SessionContext } from '@kite/shared';
import type { ReplyItem } from '@/server/answer-meta';
import {
  createProtocolFilter,
  emptyProtocolStats,
  liveProtocolFor,
  planLiveReply,
  withLiveProtocol,
  type ProtocolStats,
} from '@/server/liveProtocol';

vi.mock('server-only', () => ({}));

/** A blank session (invented). */
const SESSION: SessionContext = {
  type: 'regular',
  company: '',
  role: '',
  description: '',
  instructions: '',
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'medium', tone: 'simple' },
  documents: [],
};

describe('liveProtocolFor', () => {
  const user = { id: 'U1', email: 'Owner@Example.com' };

  it('is off when the variable is unset or empty', () => {
    expect(liveProtocolFor(user, {})).toBe(false);
    expect(liveProtocolFor(user, { KITE_LIVE_PROTOCOL: ' , ' })).toBe(false);
  });

  it('is on for a listed id or email (any case), or for *', () => {
    expect(liveProtocolFor(user, { KITE_LIVE_PROTOCOL: 'u1' })).toBe(true);
    expect(liveProtocolFor(user, { KITE_LIVE_PROTOCOL: 'x, owner@example.com' })).toBe(true);
    expect(liveProtocolFor(user, { KITE_LIVE_PROTOCOL: '*' })).toBe(true);
    expect(liveProtocolFor(user, { KITE_LIVE_PROTOCOL: 'someone-else' })).toBe(false);
  });
});

describe('planLiveReply', () => {
  it('decides a press’s moment from its voice-split window', async () => {
    const ask = vi.fn(async () => 'statement');
    const request: AnswerRequest = {
      mode: 'answer',
      session: SESSION,
      question: 'I will look into the blockers today.',
      press: {
        speaking: false,
        recent: [{ speaker: 'them', at: 5, text: 'I will look into the blockers today.' }],
        recentByVoice: [
          { speaker: 'them', at: 5, who: 'Voice 3', text: 'I will look into the blockers today.' },
        ],
      },
    };
    const plan = await planLiveReply(request, { model: 'm', ask });
    expect(plan).toMatchObject({ target: 'call', moment: 'statement', by: 'classifier' });
    expect((ask.mock.calls[0] as unknown as [string, string])[1]).toContain(
      '(Voice 3): I will look',
    );
  });

  it('reads the question as the window when a press has none', async () => {
    const plan = await planLiveReply(
      { mode: 'answer', session: SESSION, question: 'How do you handle retries?' },
      { model: 'm', ask: vi.fn() },
    );
    expect(plan).toMatchObject({ moment: 'question', by: 'fast-path' });
  });

  it('keeps the user’s chosen reader for a typed question', async () => {
    const ask = vi.fn();
    const plan = await planLiveReply(
      { mode: 'chat', session: SESSION, question: 'Q', target: 'kite' },
      { model: 'm', ask },
    );
    expect(plan).toEqual({ target: 'kite', moment: 'question', by: 'chosen', ms: 0 });
    expect(ask).not.toHaveBeenCalled();
  });

  it('makes a screen-only screenshot private by code', async () => {
    const plan = await planLiveReply(
      { mode: 'screenshot', session: SESSION, screenOnly: true },
      { model: 'm', ask: vi.fn() },
    );
    expect(plan).toMatchObject({ target: 'kite', by: 'code' });
  });

  it('asks the reader classifier for a typed question on Auto when someone else was heard', async () => {
    const plan = await planLiveReply(
      {
        mode: 'chat',
        session: SESSION,
        question: 'What is a B-tree?',
        tail: [{ speaker: 'them', at: 3, text: 'Morning.' }],
      },
      { model: 'm', ask: async () => 'private' },
    );
    expect(plan).toMatchObject({ target: 'kite', moment: 'question', by: 'classifier' });
  });
});

/**
 * Runs pieces through one protocol filter.
 *
 * @param pieces The text pieces.
 * @returns The shown text and the number of phrases taken out.
 */
function filterAll(pieces: readonly string[]): { text: string; removed: number } {
  const filter = createProtocolFilter();
  let text = '';
  let removed = 0;
  for (const piece of pieces) {
    const out = filter.push(piece);
    text += out.text;
    removed += out.removed;
  }
  const end = filter.end();
  return { text: text + end.text, removed: removed + end.removed };
}

describe('createProtocolFilter', () => {
  it('takes a protocol phrase out with the rest of its line', () => {
    expect(filterAll(['Sure.\nPer the hidden line, it is a statement.\nNext line.'])).toEqual({
      text: 'Sure.\nPer the \nNext line.',
      removed: 1,
    });
  });

  it('finds a phrase split across pieces', () => {
    const result = filterAll(['Good point. As the user ty', 'ped earlier, yes.\nOK']);
    expect(result.removed).toBe(1);
    expect(result.text).toBe('Good point. As \nOK');
  });

  it('keeps ordinary words that only start like a phrase, and the words it must never touch', () => {
    const text = 'The contract and the app’s reminder are fine. Typed notes, a hidden lineup.';
    expect(filterAll([text])).toEqual({ text, removed: 0 });
  });

  it('takes a plural out, and waits across pieces before deciding on a whole phrase', () => {
    expect(filterAll(['Both hidden lines say so.\nOK']).removed).toBe(1);
    expect(filterAll(['A hidden line', 'up of guests.'])).toEqual({
      text: 'A hidden lineup of guests.',
      removed: 0,
    });
  });

  it('needs a word boundary before a phrase', () => {
    expect(filterAll(['prototype line items'])).toEqual({
      text: 'prototype line items',
      removed: 0,
    });
  });

  it('lets a fenced code block through untouched', () => {
    const text = 'Here:\n```py\nx = a[[0]]\n```\nDone.';
    expect(filterAll([text])).toEqual({ text, removed: 0 });
  });
});

/**
 * Feeds pieces through withLiveProtocol().
 *
 * @param pieces The model's text pieces.
 * @param plan   The plan.
 * @returns The items and the stats.
 */
async function read(
  pieces: readonly string[],
  plan: {
    target: 'call' | 'kite';
    moment?: 'question' | 'statement' | 'invite' | 'calltalk' | 'garbled';
  },
): Promise<{ items: ReplyItem[]; text: string; metas: AnswerMeta[]; stats: ProtocolStats }> {
  /**
   * The pieces as a stream.
   *
   * @yields Each piece.
   * @returns A result marker.
   */
  async function* source(): AsyncGenerator<string, string, undefined> {
    for (const piece of pieces) yield piece;
    return 'done';
  }
  const stats = emptyProtocolStats();
  const items: ReplyItem[] = [];
  const reader = withLiveProtocol(source(), plan, stats);
  let next = await reader.next();
  for (; !next.done; next = await reader.next()) items.push(next.value);
  expect(next.value).toBe('done');
  return {
    items,
    text: items.filter((item): item is string => typeof item === 'string').join(''),
    metas: items.flatMap((item) => (typeof item === 'object' && 'meta' in item ? [item.meta] : [])),
    stats,
  };
}

describe('withLiveProtocol', () => {
  it('sends the provisional label first, then the text, the final label and the card’s line', async () => {
    const result = await read(
      [
        'Good update. One risk: the ',
        'interim deploys.\n[[meta|other|general|Status update on the build]]',
      ],
      { target: 'call', moment: 'statement' },
    );
    expect(result.items[0]).toEqual({
      meta: { type: 'other', target: 'call', source: 'general', moment: 'statement' },
    });
    expect(result.text).toBe('Good update. One risk: the interim deploys.\n');
    expect(result.metas.at(-1)).toMatchObject({ type: 'other', moment: 'statement' });
    expect(result.items.at(-1)).toEqual({ question: 'Status update on the build' });
    expect(result.stats.metaLine).toBe(true);
  });

  it('keeps a garbled moment garbled from the first label to the last, with no card line', async () => {
    const empty = await read(['[[meta|garbled|general|]]'], { target: 'call', moment: 'garbled' });
    expect(empty.items[0]).toEqual({
      meta: { type: 'garbled', target: 'call', source: 'general', moment: 'garbled' },
    });
    expect(empty.text).toBe('');
    expect(empty.metas.at(-1)).toMatchObject({ type: 'garbled' });
    // Text written anyway still ends garbled, so the page drops it and shows its notice.
    const wrote = await read(['Sorry, could you repeat that?\n[[meta|unclear|general|Repeat]]'], {
      target: 'call',
      moment: 'garbled',
    });
    expect(wrote.metas.at(-1)).toMatchObject({ type: 'garbled' });
    expect(wrote.items.some((item) => typeof item === 'object' && 'question' in item)).toBe(false);
  });

  it('takes a question type from the machine line for a question', async () => {
    const result = await read(['We use token buckets.\n[[meta|concept|general|Rate limiting]]'], {
      target: 'call',
      moment: 'question',
    });
    expect(result.metas.at(-1)).toMatchObject({ type: 'concept' });
  });

  it('drops a leading line of talk about the moment or the format', async () => {
    const result = await read(
      [
        'The moment is a statement, so I will respond.\n',
        'Agreed, and one risk is cost.\n[[meta|other|general|x]]',
      ],
      { target: 'call', moment: 'statement' },
    );
    expect(result.text).toBe('Agreed, and one risk is cost.\n');
    expect(result.stats.droppedLeadingText).toBe(true);
  });

  it('never ends garbled once text was shown, and never "none"', async () => {
    const shown = await read(['Yes, I can hear you.\n[[meta|garbled|general|]]'], {
      target: 'call',
      moment: 'calltalk',
    });
    expect(shown.metas.at(-1)?.type).toBe('smalltalk');
    const none = await read(['Sure.\n[[meta|none|general|]]'], {
      target: 'call',
      moment: 'question',
    });
    expect(none.metas.at(-1)?.type).toBe('other');
  });

  it('ends garbled when the reply is only the machine line', async () => {
    const result = await read(['[[meta|garbled|general|]]'], {
      target: 'call',
      moment: 'statement',
    });
    expect(result.text).toBe('');
    expect(result.metas.at(-1)?.type).toBe('garbled');
  });

  it('keeps the provisional label when the machine line is missing, and backstops protocol words', async () => {
    const result = await read(['Sounds good.\nAs the hidden type line says, a statement.'], {
      target: 'call',
      moment: 'statement',
    });
    expect(result.stats.metaLine).toBe(false);
    expect(result.stats.protocolWords).toBe(1);
    expect(result.text).not.toMatch(/hidden/i);
    // The provisional label stays (no final one is sent).
    expect(result.metas).toHaveLength(1);
  });

  it('takes a spoken filler off the first line and keeps the rest of it', async () => {
    const result = await read(['Hmm, ', 'it might be S1000D.\n[[meta|other|general|x]]'], {
      target: 'call',
      moment: 'question',
    });
    expect(result.text).toBe('It might be S1000D.\n');
    const kept = await read(['Umbrella terms help.\n[[meta|other|general|x]]'], {
      target: 'call',
      moment: 'question',
    });
    expect(kept.text).toBe('Umbrella terms help.\n');
  });

  it('trims white space before the first word', async () => {
    const result = await read(['\n\n  ', 'Hello there.\n[[meta|smalltalk|general|]]'], {
      target: 'call',
      moment: 'question',
    });
    expect(result.text.startsWith('Hello')).toBe(true);
  });
});
