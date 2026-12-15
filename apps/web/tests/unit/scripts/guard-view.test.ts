/**
 * Tests guardCheck() and pipeReply() in apps/web/scripts/lib/guard-view.ts (ADR-0112, the evaluation's
 * --guard check): what the user sees for a raw reply after the live route's tolerant reader (ADR-0143: hidden
 * lines out of order and copied templates are taken out, the answer shown) and the page's silent retry. The
 * second request is a mock here; no Claude call is made. 15 Dec 2026: and hasProtocolWords(), the narrow check
 * for the app's protocol named in shown text.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  cardText,
  guardCheck,
  hasProtocolWords,
  pipeReply,
  pipeReplyV2,
} from '../../../scripts/lib/guard-view';

/** A compliant reply. */
const GOOD =
  '[[sales|call|docs]]\nOur notice period is 30 days.\n[[question|What is the notice period?]]';

describe('pipeReply', () => {
  it('passes a compliant reply as the page receives it', async () => {
    const piped = await pipeReply(GOOD);
    expect(piped.text.trim()).toBe('Our notice period is 30 days.');
    expect(piped.meta?.type).toBe('sales');
    expect(piped.templated).toBe(false);
  });

  it('takes a copied template out and shows the answer after the real line (ADR-0143)', async () => {
    const piped = await pipeReply('[[type|for|source]]\nHmm.\n[[sales|call|docs]]\nAnswer.');
    expect(piped).toMatchObject({
      text: 'Answer.',
      meta: { type: 'sales', target: 'call', source: 'docs' },
      templated: false,
    });
  });
});

describe('guardCheck', () => {
  it('shows a compliant reply without a second request', async () => {
    const again = vi.fn(async () => GOOD);
    const check = await guardCheck(GOOD, again);
    expect(check).toMatchObject({ outcome: 'card', retried: false, templateVisible: false });
    expect(again).not.toHaveBeenCalled();
  });

  it('shows the answer after a templated first line, with no second request (ADR-0143)', async () => {
    const again = vi.fn(async () => GOOD);
    const check = await guardCheck('[[type|for|source]]\nThe notice is 30 days.', again);
    expect(again).not.toHaveBeenCalled();
    expect(check).toMatchObject({ firstTemplated: false, retried: false, outcome: 'card' });
  });

  it('asks again after an empty reply, and shows the notice when the retry is empty too', async () => {
    const empty = '[[sales|call|docs]]\n[[question|What is the notice period?]]';
    const again = vi.fn(async () => empty);
    const check = await guardCheck(empty, again);
    expect(again).toHaveBeenCalledTimes(1);
    expect(check).toMatchObject({ firstEmpty: true, retried: true, outcome: 'notice' });
  });

  it('leaves garbled and none replies to the page (no card, no retry)', async () => {
    const again = vi.fn(async () => GOOD);
    const check = await guardCheck('[[garbled|call|call]]\n[[question|?]]', again);
    expect(check.outcome).toBe('dropped');
    expect(again).not.toHaveBeenCalled();
  });

  it('marks a card shown without its own hidden line', async () => {
    const check = await guardCheck('Our notice period is 30 days.', async () => GOOD);
    expect(check).toMatchObject({ outcome: 'card', cardWithoutMeta: true, retried: false });
  });
});

describe('hasProtocolWords', () => {
  it('finds the hidden lines named, a hidden line opening and the tail wording', () => {
    for (const text of [
      'The hidden line says this is a sales question.',
      'Per the hidden type line, this is technical.',
      'The question line is missing.',
      'Sure. [[sales|call|docs]]',
      'Since the user typed this, here is the answer.',
      'The machine line goes first.',
    ]) {
      expect(hasProtocolWords(text), text).toBe(true);
    }
  });

  it("leaves ordinary meeting words alone (the contract, the reminder, the app's)", () => {
    for (const text of [
      'The contract renews in March, so the reminder goes out in February.',
      "The app's sign-in page is ready; the type of plan is Team.",
      'I typed up the notes after the call.',
      'Our main product line is the Team plan.',
    ]) {
      expect(hasProtocolWords(text), text).toBe(false);
    }
  });

  it('skips a line that opens with "[[", which the card never shows (format.ts HIDDEN_LINE)', () => {
    expect(cardText('Yes, I can own it.\n[[Would you own the service?]]')).toBe(
      'Yes, I can own it.',
    );
    expect(hasProtocolWords('Yes, I can own it.\n[[Would you own the service?]]')).toBe(false);
    expect(hasProtocolWords('Yes. [[question|Would you own it?]]')).toBe(true);
  });

  it('marks a shown card that names the protocol', async () => {
    const check = await guardCheck(
      '[[sales|call|docs]]\nThe hidden line says sales. Our notice period is 30 days.',
      async () => GOOD,
    );
    expect(check).toMatchObject({ outcome: 'card', protocolWords: true });
    expect(await guardCheck(GOOD, async () => GOOD)).toMatchObject({ protocolWords: false });
  });
});

describe('pipeReplyV2 and guardCheck with protocol v2 (ADR-0194)', () => {
  const plan = { target: 'call' as const, moment: 'statement' as const };

  it('shows the text without the machine line and keeps the final label', async () => {
    const piped = await pipeReplyV2('Agreed. One risk is cost.\n[[meta|other|general|Plan]]', plan);
    expect(piped.text.trim()).toBe('Agreed. One risk is cost.');
    expect(piped.meta).toMatchObject({ type: 'other', moment: 'statement' });
    expect(piped.missingMeta).toBe(false);
  });

  it('asks again for a reply with no words, through the v2 pipe', async () => {
    const again = vi.fn(async () => 'Sounds good.\n[[meta|other|general|Plan]]');
    const check = await guardCheck('[[meta|other|general|Plan]]', again, (raw) =>
      pipeReplyV2(raw, plan),
    );
    expect(again).toHaveBeenCalledOnce();
    expect(check.outcome).toBe('card');
  });
});
