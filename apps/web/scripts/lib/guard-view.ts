/**
 * File: apps/web/scripts/lib/guard-view.ts
 * Purpose: ADR-0112, the evaluation's --guard check: what the USER would see for a reply, not what the
 *          model wrote. A raw reply goes through the live route's pipeline (withAnswerMeta with the
 *          template stop, then withContractFallback) and the page's retry rule (finishedReplyAction());
 *          when the page would ask again, the caller's second request goes through the same way.
 *          15 Dec 2026: also whether the shown text names the app's protocol (hasProtocolWords()).
 *          16 Dec 2026 (ADR-0194): protocol v2's pipeline (withLiveProtocol) through pipeReplyV2().
 * Used by: scripts/eval-answers.ts (--guard), scripts/eval-no-context.ts, scripts/eval-press.ts
 * Depends on: src/server/answer-meta.ts, src/server/liveProtocol.ts, src/core/answer/finishedReply.ts,
 *             @kite/shared
 * Architecture: docs/decisions/ADR-0112-silent-retry-for-broken-replies.md
 */
import { containsTemplateLine, type AnswerMeta } from '@kite/shared';
import { finishedReplyAction } from '@/core/answer/finishedReply';
import { withAnswerMeta, withContractFallback, type ContractStats } from '@/server/answer-meta';
import { emptyProtocolStats, withLiveProtocol, type LivePlan } from '@/server/liveProtocol';
import type { GuardCheck } from './eval-results';

/**
 * 15 Dec 2026 (phase 0 of docs/investigations/2026-12-15-live-answer-quality.md): words that can only come from the
 * model talking about the app's protocol, never from an answer: "[[" (a hidden line's opening), the hidden lines'
 * names, and "the user typed" (the tail's wording). Kept narrow on purpose: words such as "the contract", "the
 * app's" or "the reminder" come up in ordinary meetings, and a check on them would count real answers.
 */
const PROTOCOL_WORDS =
  /\[\[|\bhidden (?:type |question |first |last )?lines?\b|\b(?:type|question|meta|machine) line\b|\bthe user typed\b/i;

/**
 * The lines the card shows of a reply's text: the card's formatter drops every line that opens with "[["
 * (core/answer/format.ts HIDDEN_LINE, the fail-safe for a hidden line that slipped through), so such a line
 * is never seen. "[[" inside a line is still shown.
 *
 * @param text The text the page received.
 * @returns The text without those lines.
 * Called from: hasProtocolWords(); scripts/eval-no-context.ts; tests
 */
export function cardText(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^\s*\[\[/.test(line))
    .join('\n')
    .trim();
}

/**
 * Whether text shown to the user names the app's protocol (PROTOCOL_WORDS), in the lines the card shows.
 *
 * @param text The text the page received.
 * @returns True when it does.
 * Called from: guardCheck(); scripts/eval-no-context.ts; tests
 */
export function hasProtocolWords(text: string): boolean {
  return PROTOCOL_WORDS.test(cardText(text));
}

/** What the page receives for one reply after the route's pipeline. */
export interface PipedReply {
  /** The answer text shown on the card. */
  text: string;
  /** The meta the page got (the reply's own, or the default when it had none), or null for none. */
  meta: AnswerMeta | null;
  /** The server stopped the reply on a copied template (done.templated). */
  templated: boolean;
  /** No hidden first line of its own: the default meta was sent. */
  missingMeta: boolean;
}

/**
 * Runs a whole raw reply through the live route's pipeline, as app/api/answer/route.ts does for a live
 * answer (the meta fallback is the route's: type other, the call, general).
 *
 * @param raw The model's whole reply.
 * @returns What the page receives.
 * Called from: guardCheck(); tests
 */
export async function pipeReply(raw: string): Promise<PipedReply> {
  /**
   * The reply as one piece.
   *
   * @yields The reply.
   * @returns Nothing.
   */
  async function* source(): AsyncGenerator<string, null, undefined> {
    yield raw;
    return null;
  }
  const stats: ContractStats = { missingMeta: false, missingQuestion: false, strippedTags: 0 };
  const items = withContractFallback<null>(
    // ADR-0143: the route's tolerant reader.
    withAnswerMeta<null>(source(), stats, { tolerant: true }),
    { type: 'other', target: 'call', source: 'general' },
    stats,
  );
  let text = '';
  let meta: AnswerMeta | null = null;
  for await (const item of items) {
    if (typeof item === 'string') text += item;
    else if ('meta' in item && meta === null) meta = item.meta;
  }
  return {
    text,
    meta,
    templated: stats.templatedReply === true,
    missingMeta: stats.missingMeta,
  };
}

/**
 * ADR-0194: runs a whole raw reply through protocol v2's pipeline (withLiveProtocol), as the route does with the
 * flag on. The page keeps the last meta it gets (the final one replaces the provisional one).
 *
 * @param raw  The model's whole reply.
 * @param plan What was decided before the answer.
 * @returns What the page receives (never templated: v2 has no template stop; missingMeta when no machine line).
 * Called from: guardCheck() callers with protocol v2; tests
 */
export async function pipeReplyV2(
  raw: string,
  plan: Pick<LivePlan, 'target' | 'moment'>,
): Promise<PipedReply> {
  /**
   * The reply as one piece.
   *
   * @yields The reply.
   * @returns Nothing.
   */
  async function* source(): AsyncGenerator<string, null, undefined> {
    yield raw;
    return null;
  }
  const stats = emptyProtocolStats();
  let text = '';
  let meta: AnswerMeta | null = null;
  for await (const item of withLiveProtocol<null>(source(), plan, stats)) {
    if (typeof item === 'string') text += item;
    else if ('meta' in item) meta = item.meta;
  }
  return { text, meta, templated: false, missingMeta: !stats.metaLine };
}

/**
 * What the user sees for a reply: an answer card, the notice, or nothing by design (garbled or none).
 * The second request is made only when the page would ask again.
 *
 * @param firstRaw The first reply.
 * @param askAgain Makes the second request and returns its raw reply.
 * @param pipe     The route's pipeline (default pipeReply(), protocol v1; pipeReplyV2() with its plan for v2).
 * @returns The check.
 * Called from: answerScenario() in scripts/eval-answers.ts (--guard); scripts/eval-no-context.ts,
 *              scripts/eval-press.ts; tests
 */
export async function guardCheck(
  firstRaw: string,
  askAgain: () => Promise<string>,
  pipe: (raw: string) => Promise<PipedReply> = pipeReply,
): Promise<GuardCheck> {
  const first = await pipe(firstRaw);
  const firstEmpty = first.text.trim() === '';
  /**
   * The check for a reply the page keeps or drops.
   *
   * @param piped   The reply.
   * @param retried Whether it was the retry.
   * @returns The check.
   */
  const outcome = (piped: PipedReply, retried: boolean): GuardCheck => {
    const base = { firstTemplated: first.templated, firstEmpty, retried };
    // The page removes a garbled or none reply's card before the guard (useLiveAnswers.ts onMeta).
    if (piped.meta?.type === 'garbled' || piped.meta?.type === 'none') {
      return { ...base, outcome: 'dropped', cardWithoutMeta: false, templateVisible: false };
    }
    const action = finishedReplyAction(
      piped.text,
      { ...(piped.templated ? { templated: true } : {}) },
      retried,
    );
    if (action !== 'show') {
      return { ...base, outcome: 'notice', cardWithoutMeta: false, templateVisible: false };
    }
    return {
      ...base,
      outcome: 'card',
      cardWithoutMeta: piped.missingMeta,
      templateVisible: containsTemplateLine(piped.text) || /\[\[\s*type\s*\|/i.test(piped.text),
      protocolWords: hasProtocolWords(piped.text),
    };
  };
  const firstAction = finishedReplyAction(
    first.text,
    { ...(first.templated ? { templated: true } : {}) },
    false,
  );
  if (first.meta?.type === 'garbled' || first.meta?.type === 'none' || firstAction === 'show') {
    return outcome(first, false);
  }
  return outcome(await pipe(await askAgain()), true);
}
