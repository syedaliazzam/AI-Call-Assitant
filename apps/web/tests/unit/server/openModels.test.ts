/**
 * Tests apps/web/src/server/openModels.ts, openModelsFor() in src/server/modelAccess.ts and getOpenProviderEnv() in
 * src/server/env.ts (ADR-0204): each open model sends its exact id with thinking off, and OpenRouter's privacy routing;
 * a streamed reply yields its text only (never reasoning) and finishes with the usage; an error carries the HTTP
 * status only; a model is offered only to a listed account, while it is marked offered and its provider's key is
 * set. fetch is faked: no network.
 */
import { describe, expect, it, vi } from 'vitest';
import { OPEN_LIVE_MODELS } from '@kite/shared';

vi.mock('@/server/db', () => ({ db: {} }));

import { getOpenProviderEnv, OPENROUTER_BASE_URL } from '@/server/env';
import { allowedModel, openModelsFor } from '@/server/modelAccess';
import { OPEN_LIVE_SETTINGS, OPENROUTER_ROUTING, streamOpenModelReply } from '@/server/openModels';
import { ProviderError } from '@/server/providerStream';

/** Every provider key, as the server's environment. */
const KEYS = {
  OPENROUTER_API_KEY: 'or-key',
  DASHSCOPE_API_KEY: 'ds-key',
  DASHSCOPE_BASE_URL: 'https://workspace.example/compatible-mode/v1/',
};

/** The models marked offered now, in list order. */
const OFFERED = OPEN_LIVE_MODELS.filter((model) => OPEN_LIVE_SETTINGS[model].offered);

/**
 * A fetch that streams these events.
 *
 * @param events The events' JSON.
 * @param status The HTTP status.
 * @returns The fake fetch.
 */
function sse(events: unknown[], status = 200) {
  const text = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
  return vi.fn(
    async (_url: string, _init: RequestInit) => new Response(`${text}data: [DONE]\n\n`, { status }),
  );
}

/**
 * Asks one model through a fake fetch and reads the whole reply.
 *
 * @param choice    The model.
 * @param fetchImpl The fake fetch.
 * @returns The text pieces, the result and the request sent.
 */
async function ask(choice: (typeof OPEN_LIVE_MODELS)[number], fetchImpl: ReturnType<typeof sse>) {
  const env = getOpenProviderEnv(OPEN_LIVE_SETTINGS[choice].provider, KEYS)!;
  const stream = streamOpenModelReply({
    ...env,
    choice,
    system: [{ type: 'text', text: 'RULES' }],
    messages: [{ role: 'user', content: 'QUESTION' }],
    maxTokens: 700,
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  const pieces: string[] = [];
  let next = await stream.next();
  for (; !next.done; next = await stream.next()) pieces.push(next.value);
  const [url, init] = fetchImpl.mock.calls[0]!;
  return { pieces, result: next.value, url, init, body: JSON.parse(String(init.body)) };
}

describe('streamOpenModelReply', () => {
  const reply = () =>
    sse([
      { choices: [{ delta: { reasoning: 'SECRET THINKING', content: '' } }] },
      { choices: [{ delta: { content: 'Hello' } }] },
      { choices: [{ delta: { content: ' there.' }, finish_reason: 'stop' }] },
      {
        choices: [],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 7,
          prompt_tokens_details: { cached_tokens: 60 },
          completion_tokens_details: { reasoning_tokens: 0 },
        },
      },
    ]);

  it('yields the answer text only and finishes with the usage and stop reason', async () => {
    const { pieces, result } = await ask('kimi-k3.1-pro', reply());
    expect(pieces).toEqual(['Hello', ' there.']);
    expect(result).toEqual({
      usage: {
        input_tokens: 40,
        output_tokens: 7,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 60,
      },
      stopReason: 'end_turn',
      reasoningTokens: 0,
    });
  });

  it.each([
    ['kimi-k3.1-pro', 'moonshotai/kimi-k3.1-pro', 'low'],
    ['deepseek-v4.1-flash', 'deepseek/deepseek-v4.1-flash-1214', 'none'],
  ] as const)(
    'sends %s to OpenRouter with its reasoning setting and the privacy routing',
    async (choice, id, effort) => {
      const { url, init, body } = await ask(choice, reply());
      expect(url).toBe(`${OPENROUTER_BASE_URL}/chat/completions`);
      expect((init.headers as Record<string, string>).authorization).toBe('Bearer or-key');
      expect(body).toMatchObject({
        model: id,
        max_tokens: 700,
        stream: true,
        reasoning: { effort },
        provider: { data_collection: 'deny', zdr: true },
        messages: [
          { role: 'system', content: 'RULES' },
          { role: 'user', content: 'QUESTION' },
        ],
      });
      expect(body.provider).toEqual(OPENROUTER_ROUTING);
      // The key is in the header only.
      expect(String(init.body)).not.toContain('or-key');
    },
  );

  it('sends Qwen to the workspace address with thinking off and no OpenRouter fields', async () => {
    const { url, body } = await ask('qwen4-35b', reply());
    expect(url).toBe('https://workspace.example/compatible-mode/v1/chat/completions');
    expect(body).toMatchObject({ model: 'qwen4-35b-a3b', enable_thinking: false });
    expect(body.provider).toBeUndefined();
    expect(body.reasoning).toBeUndefined();
  });

  it('throws a ProviderError with the status only', async () => {
    const failure = await ask('kimi-k3.1-pro', sse([{ error: 'QUESTION echoed' }], 429)).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ProviderError);
    expect(failure).toMatchObject({ provider: 'openrouter', status: 429, message: 'http' });
  });
});

describe('openModelsFor', () => {
  it('offers nothing to an unlisted account or with no list', () => {
    expect(openModelsFor('u1', KEYS)).toEqual([]);
    expect(openModelsFor('u1', { ...KEYS, KITE_OPEN_MODELS_USERS: '' })).toEqual([]);
    expect(openModelsFor('u1', { ...KEYS, KITE_OPEN_MODELS_USERS: 'u2,u3' })).toEqual([]);
  });

  it('offers the measured models to a listed account, and to everyone with *', () => {
    expect(openModelsFor('u1', { ...KEYS, KITE_OPEN_MODELS_USERS: 'u2, u1' })).toEqual(OFFERED);
    expect(openModelsFor('u9', { ...KEYS, KITE_OPEN_MODELS_USERS: '*' })).toEqual(OFFERED);
  });

  it("takes a provider's models away with its key", () => {
    const listed = { KITE_OPEN_MODELS_USERS: 'u1' };
    expect(openModelsFor('u1', listed)).toEqual([]);
    const only = openModelsFor('u1', { ...listed, OPENROUTER_API_KEY: 'or-key' });
    expect(only.every((model) => OPEN_LIVE_SETTINGS[model].provider === 'openrouter')).toBe(true);
    // Alibaba needs its address as well as its key.
    expect(getOpenProviderEnv('alibaba', { DASHSCOPE_API_KEY: 'k' })).toBeNull();
  });

  it('offers Kimi and DeepSeek (the owner’s decision, 29 Dec 2026) and not Qwen, which cannot be called', () => {
    expect(OFFERED).toEqual(['kimi-k3.1-pro', 'deepseek-v4.1-flash']);
  });

  it('gives Kimi low reasoning, which kept its reasoning out of the answer, and the longer wait', () => {
    const { extra, firstTokenMs } = OPEN_LIVE_SETTINGS['kimi-k3.1-pro'];
    expect(extra).toMatchObject({ reasoning: { effort: 'low' } });
    expect(firstTokenMs).toBe(8_000);
    expect(OPEN_LIVE_SETTINGS['deepseek-v4.1-flash'].firstTokenMs).toBe(4_000);
  });
});

describe('allowedModel with the open models', () => {
  const base = { smart: true, groq: false, gemini: false, openai: true };

  it('keeps an open model only for an account that may use it, else the GPT default', () => {
    expect(allowedModel('kimi-k3.1-pro', { ...base, open: ['kimi-k3.1-pro'] })).toBe(
      'kimi-k3.1-pro',
    );
    expect(allowedModel('kimi-k3.1-pro', { ...base, open: ['deepseek-v4.1-flash'] })).toBe(
      'gpt-6-luna',
    );
    expect(allowedModel('kimi-k3.1-pro', base)).toBe('gpt-6-luna');
    expect(allowedModel('kimi-k3.1-pro', { ...base, openai: false })).toBe('fast');
  });

  it('does not change what any other choice becomes', () => {
    const open = OPEN_LIVE_MODELS;
    for (const model of ['fast', 'smart', 'gpt-6-luna', 'gpt-6.1-sol', 'gemini-lite'] as const) {
      expect(allowedModel(model, { ...base, open })).toBe(allowedModel(model, base));
    }
  });
});
