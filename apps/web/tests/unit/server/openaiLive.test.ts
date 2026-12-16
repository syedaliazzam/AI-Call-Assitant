/**
 * Tests apps/web/src/server/openaiLive.ts (ADR-0191): the Claude-shaped prompt becomes OpenAI messages with the
 * same text in the same order (no word added or removed), a screenshot as an image part; a streamed reply yields
 * its text and finishes with the usage (cached tokens as cache reads), the stop reason and the reasoning tokens;
 * the request carries the choice's model and reasoning setting, store: false, the cache key and usage in the
 * stream, with the key in a header only; an HTTP error is a ProviderError with the status only; the warm-up asks
 * for OPENAI_WARM_MAX_TOKENS; each GPT live choice maps to one model and one setting (ADR-0195: GPT-6.1 Sol reasoning
 * low with an 8 s fallback wait). fetch is faked: no network.
 */
import { describe, expect, it, vi } from 'vitest';
import { GPT_LIVE_MODELS } from '@kite/shared';

vi.mock('server-only', () => ({}));

import {
  GPT_LIVE_SETTINGS,
  OPENAI_CHAT_URL,
  OPENAI_WARM_MAX_TOKENS,
  SLOW_GPT_FIRST_TOKEN_MS,
  streamOpenAILiveReply,
  toOpenAIMessages,
  warmOpenAILive,
} from '@/server/openaiLive';
import { FIRST_TOKEN_MS, ProviderError } from '@/server/providerStream';

/**
 * A fetch whose reply streams the given server-sent-events lines.
 *
 * @param lines  The body's lines ("data: …").
 * @param status The HTTP status.
 * @returns The fake fetch, and its calls.
 */
function sseFetch(lines: string[], status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const line of lines) controller.enqueue(encoder.encode(`${line}\n\n`));
        controller.close();
      },
    });
    return new Response(body, { status });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

/**
 * Reads a generator to the end.
 *
 * @param source The generator.
 * @returns The pieces and the return value.
 */
async function drain<T, R>(
  source: AsyncGenerator<T, R, undefined>,
): Promise<{ items: T[]; result: R }> {
  const items: T[] = [];
  for (;;) {
    const next = await source.next();
    if (next.done) return { items, result: next.value };
    items.push(next.value);
  }
}

/** The system blocks and messages every test sends (Claude's shape, with a cache marker). */
const PROMPT = {
  system: [
    {
      type: 'text' as const,
      text: 'LOCKED CONTRACT',
      cache_control: { type: 'ephemeral' as const },
    },
    { type: 'text' as const, text: 'GLOBAL PROMPT' },
  ],
  messages: [
    {
      role: 'user' as const,
      content: [
        { type: 'text' as const, text: 'SESSION', cache_control: { type: 'ephemeral' as const } },
        { type: 'text' as const, text: 'TAIL AND REMINDER' },
      ],
    },
  ],
};

/**
 * One streamed chunk line.
 *
 * @param value The chunk.
 * @returns Its "data: …" line.
 */
const chunk = (value: unknown) => `data: ${JSON.stringify(value)}`;

/** A three-chunk reply with usage on the last chunk. */
const REPLY_LINES = [
  chunk({ choices: [{ delta: { content: '[[call|general]]\nHello' } }] }),
  chunk({ choices: [{ delta: { content: ' there.' }, finish_reason: 'stop' }] }),
  chunk({
    choices: [],
    usage: {
      prompt_tokens: 5400,
      completion_tokens: 120,
      prompt_tokens_details: { cached_tokens: 5300 },
      completion_tokens_details: { reasoning_tokens: 40 },
    },
  }),
  'data: [DONE]',
];

describe('toOpenAIMessages', () => {
  it('keeps every text in order and drops only the cache markers', () => {
    expect(toOpenAIMessages(PROMPT.system, PROMPT.messages)).toEqual([
      { role: 'system', content: 'LOCKED CONTRACT\n\nGLOBAL PROMPT' },
      { role: 'user', content: 'SESSION\n\nTAIL AND REMINDER' },
    ]);
  });

  it('sends a screenshot as an image part, in place', () => {
    const [, user] = toOpenAIMessages('S', [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
          { type: 'text', text: 'What is on screen?' },
        ],
      },
    ]);
    expect(user!.content).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
      { type: 'text', text: 'What is on screen?' },
    ]);
  });
});

describe('streamOpenAILiveReply', () => {
  it('streams the text and finishes with usage, stop reason and reasoning tokens', async () => {
    const { fetchImpl, calls } = sseFetch(REPLY_LINES);
    const opened = vi.fn();
    const { items, result } = await drain(
      streamOpenAILiveReply({
        apiKey: 'live-key',
        model: 'gpt-5.6-sol',
        reasoning: 'none',
        ...PROMPT,
        maxTokens: 700,
        cacheKey: 'abc123',
        onStreamOpen: opened,
        fetchImpl,
      }),
    );
    expect(items.join('')).toBe('[[call|general]]\nHello there.');
    expect(result).toEqual({
      usage: {
        input_tokens: 100,
        output_tokens: 120,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 5300,
      },
      stopReason: 'end_turn',
      reasoningTokens: 40,
    });
    expect(opened).toHaveBeenCalledOnce();
    expect(calls[0]!.url).toBe(OPENAI_CHAT_URL);
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(
      'Bearer live-key',
    );
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body).toMatchObject({
      model: 'gpt-5.6-sol',
      reasoning_effort: 'none',
      store: false,
      max_completion_tokens: 700,
      prompt_cache_key: 'abc123',
      stream: true,
      stream_options: { include_usage: true },
    });
    // The key travels in the header only.
    expect(calls[0]!.init.body).not.toContain('live-key');
  });

  it('turns an HTTP error into a ProviderError with the status only', async () => {
    const { fetchImpl } = sseFetch(['{"error":{"message":"echoes SECRET text"}}'], 429);
    const error = await drain(
      streamOpenAILiveReply({
        apiKey: 'k',
        model: 'gpt-6-luna',
        reasoning: 'none',
        ...PROMPT,
        maxTokens: 10,
        fetchImpl,
      }),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).status).toBe(429);
    expect((error as ProviderError).message).not.toContain('SECRET');
  });

  it('sends no cache key when there is none', async () => {
    const { fetchImpl, calls } = sseFetch(REPLY_LINES);
    await drain(
      streamOpenAILiveReply({
        apiKey: 'k',
        model: 'gpt-6-luna',
        reasoning: 'none',
        ...PROMPT,
        maxTokens: 10,
        fetchImpl,
      }),
    );
    expect(JSON.parse(calls[0]!.init.body as string)).not.toHaveProperty('prompt_cache_key');
  });
});

describe('warmOpenAILive', () => {
  it('asks for a few tokens, not streamed, and returns the cache usage', async () => {
    const calls: RequestInit[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(init);
      return Response.json({
        choices: [{ finish_reason: 'length' }],
        usage: { prompt_tokens: 5338, completion_tokens: 16 },
      });
    }) as unknown as typeof fetch;
    const result = await warmOpenAILive({
      apiKey: 'k',
      model: 'gpt-6-luna',
      reasoning: 'none',
      ...PROMPT,
      maxTokens: 1,
      cacheKey: 'abc',
      fetchImpl,
    });
    const body = JSON.parse(calls[0]!.body as string);
    expect(body.max_completion_tokens).toBe(OPENAI_WARM_MAX_TOKENS);
    expect(body.store).toBe(false);
    expect(body.stream).toBeUndefined();
    expect(result.stopReason).toBe('max_tokens');
    expect(result.usage.input_tokens).toBe(5338);
  });
});

describe('GPT_LIVE_SETTINGS', () => {
  it('maps every GPT live choice to one model, its lowest reasoning and its fallback wait (ADR-0191, ADR-0195)', () => {
    expect(Object.keys(GPT_LIVE_SETTINGS).sort()).toEqual([...GPT_LIVE_MODELS].sort());
    for (const setting of Object.values(GPT_LIVE_SETTINGS)) expect(setting.model).toMatch(/^gpt-/);
    // The fast two: reasoning none and the usual 4 s wait.
    for (const id of ['gpt-6-luna', 'gpt-5.6-sol'] as const) {
      expect(GPT_LIVE_SETTINGS[id]).toMatchObject({
        reasoning: 'none',
        firstTokenMs: FIRST_TOKEN_MS,
      });
    }
    // GPT-6.1 Sol refuses 'none', and its measured p95 first word (3.6 s) is near 4 s: 8 s.
    expect(GPT_LIVE_SETTINGS['gpt-6.1-sol']).toMatchObject({
      model: 'gpt-6.1-sol',
      reasoning: 'low',
      firstTokenMs: SLOW_GPT_FIRST_TOKEN_MS,
    });
    expect(FIRST_TOKEN_MS).toBe(4_000);
    expect(SLOW_GPT_FIRST_TOKEN_MS).toBe(8_000);
  });
});
