/**
 * File: apps/web/src/server/compass/openai.ts
 * Purpose: The ONLY place Paramount AI talks to OpenAI (ADR-0164; the answers stopped in ADR-0163). Sends Compass's
 *          requests to Chat Completions with a strict JSON schema, `store: false`, streaming, and the call's id as
 *          the prompt cache key, and turns failures into what Compass does about them.
 * Used by: src/server/compass/provider.ts
 * Depends on: the server's fetch
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md
 *
 * Nothing here logs prompt or reply text; errors carry an HTTP status and a short reason only, never OpenAI's
 * message (it may echo the request) or the key.
 */
import 'server-only';
import type { AnswerUsage } from '@kite/shared';
import type { CompassPrompt } from './provider';

/** OpenAI's Chat Completions endpoint. */
export const OPENAI_COMPASS_URL = 'https://api.openai.com/v1/chat/completions';

/** Input of both calls. */
export interface OpenAICompassInput {
  /** The key. Never logged. */
  apiKey: string;
  /** The model id. */
  model: string;
  /** The prompt. Never logged. */
  prompt: CompassPrompt;
  /** The strict JSON schema of the reply. */
  schema?: Readonly<Record<string, unknown>>;
  /** The schema's name. */
  schemaName?: string;
  /** The reasoning setting: 'none' for live runs. */
  reasoning: 'none' | 'low';
  /** Most output tokens. */
  maxTokens: number;
  /** The call's id (prompt cache). */
  cacheKey?: string;
  /** Aborts the request. */
  signal: AbortSignal;
  /** fetch (tests replace it). */
  fetchImpl?: typeof fetch | undefined;
  /**
   * Told why a streamed reply ended ('stop', 'length' at the token limit, …; null when OpenAI did not say), once,
   * when the stream finishes.
   */
  onFinish?: ((reason: string | null) => void) | undefined;
}

/**
 * A failed request. `disabled`: the key is refused or out of credit (asking again cannot help); otherwise it may
 * clear by itself.
 */
export class CompassProviderError extends Error {
  /** True when Compass is unavailable until someone fixes the key or the credit. */
  readonly disabled: boolean;
  /** OpenAI's HTTP status, when there was one. */
  readonly status: number | undefined;

  /**
   * @param reason   A short code for logs: 'key', 'credit', 'http', 'no_body', 'stream', 'refused', 'cut_off'.
   * @param disabled See the field.
   * @param status   OpenAI's HTTP status.
   */
  constructor(reason: string, disabled: boolean, status?: number) {
    super(reason);
    this.name = 'CompassProviderError';
    this.disabled = disabled;
    this.status = status;
  }
}

/** OpenAI's token counts. */
interface Usage {
  /** Input tokens, cached ones included. */
  prompt_tokens?: number;
  /** Output tokens. */
  completion_tokens?: number;
  /** Cached input tokens. */
  prompt_tokens_details?: {
    /** Input tokens read from the prompt cache. */
    cached_tokens?: number;
  } | null;
}

/** The parts of a reply or a streamed chunk that are read. */
interface Chunk {
  /** The one choice. */
  choices?: {
    /** The new part (streamed). */
    delta?: {
      /** Text. */
      content?: string | null;
      /** OpenAI declined. */
      refusal?: string | null;
    };
    /** The whole message (not streamed). */
    message?: {
      /** Text. */
      content?: string | null;
      /** OpenAI declined. */
      refusal?: string | null;
    };
    /** Why it ended. */
    finish_reason?: string | null;
  }[];
  /** Usage, on the last chunk. */
  usage?: Usage | null;
  /** An error event. */
  error?: unknown;
}

/**
 * OpenAI's usage in Kite's shape (input is the uncached part).
 *
 * @param usage OpenAI's usage, if any.
 * @returns The usage.
 * Called from: openaiStream(), openaiJson()
 */
function toUsage(usage: Usage | null | undefined): AnswerUsage {
  const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    input_tokens: Math.max(0, (usage?.prompt_tokens ?? 0) - cached),
    output_tokens: usage?.completion_tokens ?? 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: cached,
  };
}

/**
 * Sends a request and checks its status. A refused key (401, 403) or no credit (429 'insufficient_quota') means
 * disabled; anything else may clear by itself. Only the error's code is read from a failed body, never its message.
 *
 * @param input  See OpenAICompassInput.
 * @param stream True to stream.
 * @returns The response.
 * @throws CompassProviderError.
 * Called from: openaiStream(), openaiJson()
 */
async function send(input: OpenAICompassInput, stream: boolean): Promise<Response> {
  const response = await (input.fetchImpl ?? fetch)(OPENAI_COMPASS_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${input.apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: input.model,
      messages: [
        { role: 'system', content: input.prompt.system },
        { role: 'user', content: input.prompt.user },
      ],
      max_completion_tokens: input.maxTokens,
      reasoning_effort: input.reasoning,
      ...(input.schema && input.schemaName
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: { name: input.schemaName, strict: true, schema: input.schema },
            },
          }
        : {}),
      // Not kept in OpenAI's stored completions.
      store: false,
      ...(input.cacheKey ? { prompt_cache_key: input.cacheKey } : {}),
      ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
    }),
    signal: input.signal,
  });
  if (response.ok) return response;
  if (response.status === 401 || response.status === 403) {
    void response.body?.cancel().catch(() => undefined);
    throw new CompassProviderError('key', true, response.status);
  }
  const body = (await response.json().catch(() => null)) as {
    /** The error. */
    error?: {
      /** Its code. */
      code?: string | null;
    };
  } | null;
  if (body?.error?.code === 'insufficient_quota') {
    throw new CompassProviderError('credit', true, response.status);
  }
  throw new CompassProviderError('http', false, response.status);
}

/**
 * Streams a reply: yields each piece of JSON text and returns the usage.
 *
 * @param input See OpenAICompassInput.
 * @returns The pieces.
 * @throws CompassProviderError; the abort reason on abort.
 * Called from: src/server/compass/provider.ts (liveTurn)
 */
export async function* openaiStream(
  input: OpenAICompassInput,
): AsyncGenerator<string, AnswerUsage, undefined> {
  const response = await send(input, true);
  if (!response.body) throw new CompassProviderError('no_body', false, response.status);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let usage: Usage | null = null;
  let finishReason: string | null = null;
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '' || data === '[DONE]') continue;
        let chunk: Chunk;
        try {
          chunk = JSON.parse(data) as Chunk;
        } catch {
          throw new CompassProviderError('stream', false, response.status);
        }
        if (chunk.error) throw new CompassProviderError('stream', false, response.status);
        usage = chunk.usage ?? usage;
        finishReason = chunk.choices?.[0]?.finish_reason ?? finishReason;
        const delta = chunk.choices?.[0]?.delta;
        if (delta?.refusal) throw new CompassProviderError('refused', false, response.status);
        if (delta?.content) yield delta.content;
      }
    }
    finished = true;
    input.onFinish?.(finishReason);
    return toUsage(usage);
  } finally {
    // The reader stopped early or an error escaped: stop OpenAI writing (and billing) the reply.
    if (!finished) void reader.cancel().catch(() => undefined);
  }
}

/**
 * Asks for a whole reply.
 *
 * @param input See OpenAICompassInput.
 * @returns The JSON text and the usage.
 * @throws CompassProviderError; the abort reason on abort.
 * Called from: src/server/compass/provider.ts (plan, digestDocs, results)
 */
export async function openaiJson(
  input: OpenAICompassInput,
): Promise<{ text: string; usage: AnswerUsage }> {
  const response = await send(input, false);
  const body = (await response.json().catch(() => null)) as Chunk | null;
  const choice = body?.choices?.[0];
  if (!choice?.message?.content) {
    throw new CompassProviderError(
      choice?.message?.refusal ? 'refused' : 'no_body',
      false,
      response.status,
    );
  }
  // A reply cut at its limit is not valid JSON: nothing in it can be trusted.
  if (choice.finish_reason === 'length') {
    throw new CompassProviderError('cut_off', false, response.status);
  }
  return { text: choice.message.content, usage: toUsage(body?.usage) };
}
