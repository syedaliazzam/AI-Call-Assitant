/**
 * File: apps/web/src/server/openModels.ts
 * Purpose: The ONLY place live answers talk to the open models' providers (ADR-0204): OpenRouter (Kimi K3.1 Pro,
 *          DeepSeek V4.1 Flash, Qwen4 35B). Streams a live answer from the same prompt the Claude and GPT answers
 *          use, turned into OpenAI-style messages. Alibaba Model Studio speaks the same format and can serve a
 *          choice by its `provider` alone; none uses it today (its account could not be activated).
 *          Also the table of what each choice sends and whether it is offered (OPEN_LIVE_SETTINGS).
 * Used by: app/api/answer/route.ts (through withFirstTokenFallback() in server/providerStream.ts),
 *          src/server/modelAccess.ts (which are offered), scripts/measure-open-models.ts
 * Depends on: the server's fetch, src/server/providerStream.ts, src/server/openaiLive.ts (toOpenAIMessages(), the longer wait),
 *             src/server/claude.ts (ReplyResult), @anthropic-ai/sdk (prompt types only), @kite/shared (OpenLiveModel)
 * Architecture: docs/decisions/ADR-0204-open-models-for-live-answers.md; architecture §6.1, §7.2
 *
 * Plain fetch with the shared server-sent-events reader, so no new dependency. Nothing here logs prompt or answer
 * text; errors carry an HTTP status only, never a provider's message or a key.
 */
import 'server-only';
import type Anthropic from '@anthropic-ai/sdk';
import type { OpenLiveModel } from '@kite/shared';
import type { ReplyResult } from './claude';
import { SLOW_GPT_FIRST_TOKEN_MS, toOpenAIMessages } from './openaiLive';
import { FIRST_TOKEN_MS, postJson, readSseJson, toStopReason } from './providerStream';

/** ADR-0204: what one open-model choice sends. */
export interface OpenLiveSetting {
  /** Who serves it. */
  provider: 'openrouter' | 'alibaba';
  /** The provider's exact model id. */
  model: string;
  /** The request fields only this choice needs: the lowest reasoning it takes and, on OpenRouter, the routing. */
  extra: Readonly<Record<string, unknown>>;
  /** How long it has to send its first text before Claude Haiku answers instead (ms), as for the GPT models. */
  firstTokenMs: number;
  /** True: listed for the accounts in KITE_OPEN_MODELS_USERS. False: in no list, and never answered by it. */
  offered: boolean;
}

/**
 * How OpenRouter may route a live answer. Call content goes only to hosts that do not store it for their own use or
 * train on it (`data_collection: 'deny'`) and that keep nothing after the reply (`zdr`: zero data retention).
 * `require_parameters` keeps out hosts that would ignore the reasoning setting. `sort: 'latency'` picks the quickest
 * host to the first word: OpenRouter's default picks mostly by price.
 */
export const OPENROUTER_ROUTING = {
  data_collection: 'deny',
  zdr: true,
  require_parameters: true,
  sort: 'latency',
} as const;

/**
 * ADR-0204: each choice's exact model and settings, fixed here (as GPT_LIVE_SETTINGS) because each stored choice
 * names one exact model and setting. All three are offered by the owner's decisions of 29 Dec 2026, for testing on
 * live calls: Kimi and DeepSeek did not pass the ADR's gate, and Qwen was never measured against it.
 */
export const OPEN_LIVE_SETTINGS: Readonly<Record<OpenLiveModel, OpenLiveSetting>> = {
  'kimi-k3.1-pro': {
    provider: 'openrouter',
    model: 'moonshotai/kimi-k3.1-pro',
    // Not 'none': with it Kimi wrote its private reasoning into 6 of 85 answers. With 'low' the reasoning arrives in
    // its own field, which is never read (0 of 15 leaked), but the first word takes up to 6.2 s: so the 8 s wait.
    extra: { reasoning: { effort: 'low' }, provider: OPENROUTER_ROUTING },
    firstTokenMs: SLOW_GPT_FIRST_TOKEN_MS,
    offered: true,
  },
  'deepseek-v4.1-flash': {
    provider: 'openrouter',
    model: 'deepseek/deepseek-v4.1-flash-1214',
    extra: { reasoning: { effort: 'none' }, provider: OPENROUTER_ROUTING },
    firstTokenMs: FIRST_TOKEN_MS,
    offered: true,
  },
  'qwen4-35b': {
    provider: 'openrouter',
    model: 'qwen/qwen4-35b-a3b',
    // Qwen4 thinks unless told not to (OpenRouter lists its default effort as 'high').
    extra: { reasoning: { effort: 'none' }, provider: OPENROUTER_ROUTING },
    firstTokenMs: FIRST_TOKEN_MS,
    offered: true,
  },
};

/** Input for streamOpenModelReply(). */
export interface OpenModelInput {
  /** Which choice answers. */
  choice: OpenLiveModel;
  /** The provider's key, from getOpenProviderEnv() (server-only, never logged). */
  apiKey: string;
  /** The provider's base address, from getOpenProviderEnv(). */
  baseUrl: string;
  /** The system prompt, as built for Claude. */
  system: string | readonly Anthropic.TextBlockParam[];
  /** The messages, as built for Claude (a screenshot as an image block). */
  messages: readonly Anthropic.MessageParam[];
  /** Most tokens the reply may have. */
  maxTokens: number;
  /** Aborts the request. */
  signal?: AbortSignal;
  /** Called once when the provider's response headers arrive (the "stream open" timing). */
  onStreamOpen?: () => void;
  /** fetch (tests replace it). */
  fetchImpl?: typeof fetch;
}

/** The parts of a streamed chunk Kite reads. */
interface OpenModelChunk {
  /** The chunk's choices (one). */
  choices?: {
    /** The new part of the reply (its `reasoning` fields, if any, are never read). */
    delta?: {
      /** Answer text. */
      content?: string | null;
    };
    /** Why the reply ended, on its last choice chunk. */
    finish_reason?: string | null;
  }[];
  /** Usage, on the last chunk (stream_options.include_usage). */
  usage?: {
    /** Input tokens, cached ones included. */
    prompt_tokens?: number;
    /** Output tokens, reasoning tokens included. */
    completion_tokens?: number;
    /** Input details. */
    prompt_tokens_details?: {
      /** Input tokens read from a prompt cache. */
      cached_tokens?: number;
    } | null;
    /** Output details. */
    completion_tokens_details?: {
      /** Tokens spent reasoning (not shown, but billed as output). */
      reasoning_tokens?: number;
    } | null;
  } | null;
}

/**
 * Streams an open model's reply. Yields each piece of answer text as it arrives; when the reply is complete, returns
 * the token usage, the stop reason and the reasoning tokens (a count). If the caller stops reading early, the
 * request is aborted.
 *
 * @param input See OpenModelInput.
 * @returns An async generator of text pieces that finishes with a ReplyResult.
 * @throws ProviderError for an HTTP error (404 when no OpenRouter host meets the privacy routing), a missing body or
 *         a broken stream; the abort reason on abort.
 * Called from: app/api/answer/route.ts (through withFirstTokenFallback()), scripts/measure-open-models.ts; tests
 */
export async function* streamOpenModelReply(
  input: OpenModelInput,
): AsyncGenerator<string, ReplyResult, undefined> {
  const setting = OPEN_LIVE_SETTINGS[input.choice];
  const local = new AbortController();
  const signal = input.signal ? AbortSignal.any([input.signal, local.signal]) : local.signal;
  let finished = false;
  try {
    const response = await postJson({
      fetchImpl: input.fetchImpl,
      url: `${input.baseUrl}/chat/completions`,
      headers: { authorization: `Bearer ${input.apiKey}` },
      body: {
        model: setting.model,
        messages: toOpenAIMessages(input.system, input.messages),
        max_tokens: input.maxTokens,
        ...setting.extra,
        stream: true,
        stream_options: { include_usage: true },
      },
      signal,
      provider: setting.provider,
    });
    input.onStreamOpen?.();
    let usage: OpenModelChunk['usage'] = null;
    let finish: string | null = null;
    for await (const event of readSseJson(response.body, setting.provider, response.status)) {
      const chunk = event as OpenModelChunk;
      usage = chunk.usage ?? usage;
      const choice = chunk.choices?.[0];
      if (choice?.finish_reason) finish = choice.finish_reason;
      const text = choice?.delta?.content;
      if (text) yield text;
    }
    finished = true;
    const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
    return {
      usage: {
        input_tokens: Math.max(0, (usage?.prompt_tokens ?? 0) - cached),
        output_tokens: usage?.completion_tokens ?? 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: cached,
      },
      stopReason: toStopReason(finish),
      reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens ?? 0,
    };
  } finally {
    // The consumer stopped early or an error escaped: stop the provider writing (and billing) the reply.
    if (!finished) local.abort();
  }
}
