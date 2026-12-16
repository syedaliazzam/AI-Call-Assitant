/**
 * File: apps/web/scripts/lib/live-stream.ts
 * Purpose: The evaluations' live answer stream, as app/api/answer/route.ts makes it (16 Dec 2026, ADR-0193 and
 *          ADR-0194's measurements): the fast Claude model, or a GPT live choice (ADR-0191, reasoning 'none') with
 *          the route's 4 s first-token fallback to Claude Haiku; then the route's pipeline for the shown text
 *          (protocol v1: withAnswerMeta + withContractFallback; v2: withLiveProtocol), so the first shown word is
 *          timed where the page would see it. Each request's tokens go to the spend meter under the model that
 *          answered.
 * Used by: scripts/eval-no-context.ts, scripts/eval-answers.ts, scripts/eval-press.ts
 * Depends on: src/server/claude.ts (streamReply), src/server/openaiLive.ts, src/server/providerStream.ts,
 *             src/server/answer-meta.ts, src/server/liveProtocol.ts, src/server/env.ts, ./spend.ts
 * Architecture: docs/testing/answer-eval.md ("Protocol v2"); docs/decisions/ADR-0194-live-answer-protocol-v2.md
 *
 * Text only flows through; nothing here logs or saves it.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { GPT_LIVE_MODELS, type GptLiveModel } from '@kite/shared';
import {
  withAnswerMeta,
  withContractFallback,
  type ContractStats,
  type ReplyItem,
} from '@/server/answer-meta';
import { streamReply, type ReplyResult } from '@/server/claude';
import { getClaudeEnv, getOpenAILiveEnv } from '@/server/env';
import { emptyProtocolStats, withLiveProtocol, type LivePlan } from '@/server/liveProtocol';
import { GPT_LIVE_SETTINGS, streamOpenAILiveReply } from '@/server/openaiLive';
import { withFirstTokenFallback } from '@/server/providerStream';
import type { SpendMeter } from './spend';

/** Which model answers in an evaluation: the fast Claude model, or a GPT live choice. */
export type EvalLiveModel = 'fast' | GptLiveModel;

/**
 * Reads the --model option.
 *
 * @param value The option's text ('' or 'fast' for the fast Claude model).
 * @returns The model.
 * @throws Error('--model …') for anything else.
 * Called from: main() of the evaluation scripts; tests
 */
export function parseLiveModel(value: string): EvalLiveModel {
  if (value === '' || value === 'fast') return 'fast';
  if ((GPT_LIVE_MODELS as readonly string[]).includes(value)) return value as GptLiveModel;
  throw new Error(`--model must be fast or one of ${GPT_LIVE_MODELS.join(', ')}`);
}

/** A built prompt's two parts (server/prompt.ts buildPrompt()). */
export interface LivePrompt {
  /** The system blocks. */
  system: string | Anthropic.TextBlockParam[];
  /** The messages. */
  messages: Anthropic.MessageParam[];
}

/** What one answer stream ends with. */
export interface LiveStreamResult extends ReplyResult {
  /** The model that answered (Claude Haiku after a GPT fallback). */
  answeredBy: string;
  /** True when a GPT choice fell back to Claude Haiku. */
  fellBack: boolean;
}

/**
 * Streams one live answer from the chosen model, as the route does (a GPT choice gets its own wait, GPT_LIVE_SETTINGS firstTokenMs, to send its
 * first text before Claude Haiku answers instead), and counts its tokens.
 *
 * @param model     The chosen model.
 * @param prompt    The built prompt.
 * @param maxTokens The answer's token limit.
 * @param meter     Counts the spend.
 * @returns The raw text pieces, finishing with the result.
 * @throws Error('--model …') when a GPT choice is asked for without the live OpenAI key.
 * Called from: answerOnce()
 */
export async function* liveStream(
  model: EvalLiveModel,
  prompt: LivePrompt,
  maxTokens: number,
  meter: SpendMeter,
): AsyncGenerator<string, LiveStreamResult, undefined> {
  const haiku = getClaudeEnv().modelFast;
  /**
   * The Claude answer (the fast model, as the route's claudeReply()).
   *
   * @returns The stream.
   */
  const claude = () =>
    streamReply({
      model: haiku,
      tier: 'fast',
      system: prompt.system,
      messages: prompt.messages,
      maxTokens,
    });
  if (model === 'fast') {
    const result = yield* claude();
    meter.add(haiku, result.usage);
    return { ...result, answeredBy: haiku, fellBack: false };
  }
  const env = getOpenAILiveEnv();
  // The repo root's .env.local holds the live OpenAI key (ADR-0191): run with --env-file=../../.env.local as well.
  if (!env)
    throw new Error(
      `--model=${model} needs the live OpenAI key (server/env.ts getOpenAILiveEnv())`,
    );
  const setting = GPT_LIVE_SETTINGS[model];
  let fellBack = false;
  const result = yield* withFirstTokenFallback<ReplyResult>(
    (stop) =>
      streamOpenAILiveReply({
        apiKey: env.apiKey,
        model: setting.model,
        reasoning: setting.reasoning,
        system: prompt.system,
        messages: prompt.messages,
        maxTokens,
        signal: stop,
      }),
    claude,
    {
      // ADR-0195: each GPT model's own wait (4 s, or 8 s for a slower one), as the route does.
      firstTokenMs: setting.firstTokenMs,
      onFallback: () => {
        fellBack = true;
      },
    },
  );
  const answeredBy = fellBack ? haiku : setting.model;
  meter.add(answeredBy, result.usage);
  return { ...result, answeredBy, fellBack };
}

/** One answer through the route's pipeline. */
export interface PipedAnswer {
  /** The model's whole raw reply (for the page's retry check, guard-view.ts). */
  raw: string;
  /** Request start (planning included, for protocol v2) → first shown text, ms; null when none was shown. */
  firstWordMs: number | null;
  /** The model that answered. */
  answeredBy: string;
  /** True when a GPT choice fell back to Claude Haiku. */
  fellBack: boolean;
}

/**
 * Collects a stream's raw text while passing its pieces on.
 *
 * @param source The stream.
 * @param raw    Receives each piece.
 * @returns The same stream.
 */
async function* tap<R>(
  source: AsyncGenerator<string, R, undefined>,
  raw: (piece: string) => void,
): AsyncGenerator<string, R, undefined> {
  let next = await source.next();
  for (; !next.done; next = await source.next()) {
    raw(next.value);
    yield next.value;
  }
  return next.value;
}

/**
 * Streams one answer and times its first shown word through the route's pipeline: v1 (no plan) through
 * withAnswerMeta + withContractFallback, v2 (a plan) through withLiveProtocol.
 *
 * @param model     The chosen model.
 * @param prompt    The built prompt.
 * @param maxTokens The answer's token limit.
 * @param meter     Counts the spend.
 * @param plan      Protocol v2's plan (absent for v1).
 * @param startedAt When the request started (performance.now(); before planning for v2).
 * @returns The raw reply, the timing and who answered.
 * Called from: the evaluation scripts
 */
export async function answerOnce(
  model: EvalLiveModel,
  prompt: LivePrompt,
  maxTokens: number,
  meter: SpendMeter,
  plan: Pick<LivePlan, 'target' | 'moment'> | null,
  startedAt: number,
): Promise<PipedAnswer> {
  let raw = '';
  const source = tap(liveStream(model, prompt, maxTokens, meter), (piece) => {
    raw += piece;
  });
  const stats: ContractStats = { missingMeta: false, missingQuestion: false, strippedTags: 0 };
  const items: AsyncGenerator<ReplyItem, LiveStreamResult, undefined> = plan
    ? withLiveProtocol(source, plan, emptyProtocolStats())
    : withContractFallback(
        withAnswerMeta(source, stats, { tolerant: true }),
        { type: 'other', target: 'call', source: 'general' },
        stats,
      );
  let firstWordMs: number | null = null;
  let next = await items.next();
  for (; !next.done; next = await items.next()) {
    if (firstWordMs === null && typeof next.value === 'string' && next.value.trim() !== '') {
      firstWordMs = Math.round(performance.now() - startedAt);
    }
  }
  return { raw, firstWordMs, answeredBy: next.value.answeredBy, fellBack: next.value.fellBack };
}
