/**
 * File: apps/web/src/server/compass/provider.ts
 * Purpose: Compass's one interface to its AI provider (ADR-0164): liveTurn (streamed), plan, digestDocs and
 *          results. The provider and the models are settings (src/server/compass/env.ts); OpenAI is the only one.
 *          There is no fallback to any other provider: without the key Compass is unavailable.
 * Used by: app/api/compass/{live,plan,digest,results}/route.ts
 * Depends on: src/server/compass/env.ts, src/server/compass/openai.ts
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md
 *
 * Nothing here may import the answers' provider code (a unit test checks the folder's imports).
 */
import 'server-only';
import type { AnswerUsage } from '@kite/shared';
import { getCompassEnv, type CompassEnv } from './env';
import { openaiJson, openaiStream, type OpenAICompassInput } from './openai';

/** The text a request sends, in cache order: the fixed part first, the changing part last. */
export interface CompassPrompt {
  /** The fixed part (contract, company, playbook, brief): the same bytes for a whole call. */
  system: string;
  /** The changing part. */
  user: string;
}

/** A finished reply. */
export interface CompassReply {
  /** The reply's JSON text. Never logged. */
  text: string;
  /** Token usage. */
  usage: AnswerUsage;
  /** The model that answered. */
  model: string;
}

/** What a provider does for Compass. */
export interface CompassProvider {
  /** The live model's id (for the usage record). */
  liveModel: string;
  /** The model used by the manual private side chat. */
  chatModel: string;
  /** The results model's id. */
  resultsModel: string;
  /**
   * One live run, streamed as pieces of JSON text.
   * @param prompt   The prompt.
   * @param schema   The strict JSON schema.
   * @param cacheKey The call's id.
   * @param signal   Aborts the request.
   */
  liveTurn(
    prompt: CompassPrompt,
    schema: Readonly<Record<string, unknown>>,
    cacheKey: string,
    signal: AbortSignal,
  ): AsyncGenerator<string, AnswerUsage, undefined>;
  /**
   * One plain-text manual Compass reply, streamed as soon as words arrive.
   * @param prompt   The prompt.
   * @param cacheKey The call's id.
   * @param signal   Aborts the request.
   * @param onFinish Told why the reply ended ('length': it stopped at COMPASS_MAX_TOKENS.chat).
   */
  chatTurn(
    prompt: CompassPrompt,
    cacheKey: string,
    signal: AbortSignal,
    onFinish?: (reason: string | null) => void,
  ): AsyncGenerator<string, AnswerUsage, undefined>;
  /**
   * The planner.
   * @param prompt The prompt.
   * @param schema The strict JSON schema.
   * @param signal Aborts the request.
   */
  plan(
    prompt: CompassPrompt,
    schema: Readonly<Record<string, unknown>>,
    signal: AbortSignal,
  ): Promise<CompassReply>;
  /**
   * The documents' digest.
   * @param prompt The prompt.
   * @param schema The strict JSON schema.
   * @param signal Aborts the request.
   */
  digestDocs(
    prompt: CompassPrompt,
    schema: Readonly<Record<string, unknown>>,
    signal: AbortSignal,
  ): Promise<CompassReply>;
  /**
   * The after-call results.
   * @param prompt   The prompt.
   * @param schema   The strict JSON schema.
   * @param cacheKey The call's id.
   * @param signal   Aborts the request.
   */
  results(
    prompt: CompassPrompt,
    schema: Readonly<Record<string, unknown>>,
    cacheKey: string,
    signal: AbortSignal,
  ): Promise<CompassReply>;
}

/** Output limits, tokens. */
export const COMPASS_MAX_TOKENS = {
  /**
   * A live run. ADR-0175: 300 (was 2,000): the developer's practice test had replies of up to 640 tokens taking up to
   * 10 s; the contract now asks for changes only, short notes, two alternatives and a short summary, so a reply
   * usually needs 100 to 250. A reply cut here keeps every part that arrived whole (core/compass/loop.ts).
   * 3 Dec 2026: 600. In the developer's call log 11 of 18 runs stopped at exactly 300 tokens and ended as bad JSON,
   * so 300 cut real replies short. 600 leaves room for them; the fast settings (reasoning off, 8 new lines, 8 s
   * device limit) are unchanged, and a reply only uses what it needs.
   */
  live: 600,
  /** A manual side-chat reply (ADR-0180): about 80 words asked for; a reply cut here is marked as cut. */
  chat: 300,
  /** A plan. */
  plan: 4_500,
  /** A digest (1,500 tokens, with room for the JSON around it). */
  digest: 2_200,
  /** Results. */
  results: 8_000,
} as const;

/**
 * The OpenAI provider.
 *
 * @param env       Compass's settings (with a key).
 * @param apiKey    The key.
 * @param fetchImpl fetch (tests replace it).
 * @returns The provider.
 * Called from: compassProvider()
 */
function openaiProvider(
  env: CompassEnv,
  apiKey: string,
  fetchImpl?: typeof fetch,
): CompassProvider {
  const base = { apiKey, fetchImpl };
  const json = async (input: Omit<OpenAICompassInput, 'apiKey' | 'fetchImpl'>) => ({
    ...(await openaiJson({ ...base, ...input })),
    model: input.model,
  });
  return {
    liveModel: env.modelLive,
    chatModel: env.modelLive,
    resultsModel: env.modelResults,
    liveTurn: (prompt, schema, cacheKey, signal) =>
      openaiStream({
        ...base,
        model: env.modelLive,
        prompt,
        schema,
        schemaName: 'compass_live',
        reasoning: 'none',
        maxTokens: COMPASS_MAX_TOKENS.live,
        cacheKey,
        signal,
      }),
    chatTurn: (prompt, cacheKey, signal, onFinish) =>
      openaiStream({
        ...base,
        model: env.modelLive,
        prompt,
        reasoning: 'none',
        maxTokens: COMPASS_MAX_TOKENS.chat,
        cacheKey,
        signal,
        onFinish,
      }),
    plan: (prompt, schema, signal) =>
      json({
        model: env.modelLive,
        prompt,
        schema,
        schemaName: 'compass_plan',
        reasoning: 'none',
        maxTokens: COMPASS_MAX_TOKENS.plan,
        signal,
      }),
    digestDocs: (prompt, schema, signal) =>
      json({
        model: env.modelLive,
        prompt,
        schema,
        schemaName: 'compass_digest',
        reasoning: 'none',
        maxTokens: COMPASS_MAX_TOKENS.digest,
        signal,
      }),
    results: (prompt, schema, cacheKey, signal) =>
      json({
        model: env.modelResults,
        prompt,
        schema,
        schemaName: 'compass_results',
        reasoning: 'low',
        maxTokens: COMPASS_MAX_TOKENS.results,
        cacheKey,
        signal,
      }),
  };
}

/**
 * The provider in force.
 *
 * @param env       Compass's settings (default: the server's).
 * @param fetchImpl fetch (tests replace it).
 * @returns The provider, or null when Compass is unavailable (an unknown provider, or no key).
 * Called from: app/api/compass/*; tests
 */
export function compassProvider(
  env: CompassEnv = getCompassEnv(),
  fetchImpl?: typeof fetch,
): CompassProvider | null {
  if (env.provider !== 'openai' || env.apiKey === null) return null;
  return openaiProvider(env, env.apiKey, fetchImpl);
}
