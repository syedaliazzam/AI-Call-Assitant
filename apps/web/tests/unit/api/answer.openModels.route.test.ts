/**
 * Tests apps/web/app/api/answer/route.ts with the open models (ADR-0204), with sign-in, the Anthropic SDK and the
 * providers' endpoints (global fetch) faked:
 * - an account outside KITE_OPEN_MODELS_USERS that asks for one is answered by the default GPT model, and nothing
 *   leaves for OpenRouter; so is a listed account once the provider's key is removed;
 * - a listed account's questions, presses and screenshots go to OpenRouter with thinking off and the privacy
 *   routing, the done event names the choice, and nothing in the request or the log names the account or the text;
 * - an error before any text is answered by Claude Haiku and recorded; a warm-up warms Claude Haiku only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeMessageStream } from '../../helpers/fakeClaude';

/** Spy standing in for countRequest(): allows every request. */
const countRequestMock = vi.hoisted(() =>
  vi.fn(async (_userId: string, _now?: Date, _options?: { provider?: string }) => ({
    allowed: true,
    count: 1,
    limit: 300,
    ms: 0,
  })),
);
vi.mock('@/server/usage', () => ({ countRequest: countRequestMock }));
vi.mock('@/server/db', () => ({ db: {} }));
// Every open model counts as measured here, whatever the real table says today.
vi.mock('@/server/openModels', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/server/openModels')>();
  for (const setting of Object.values(actual.OPEN_LIVE_SETTINGS)) {
    (setting as { offered: boolean }).offered = true;
  }
  return actual;
});
// The real getGptLiveEnabled() reads the environment; the database switches are stubbed.
vi.mock('@/server/modelAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/modelAccess')>()),
  getDeepModelEnabled: async () => true,
  getGroqEnabled: async () => false,
  getProviderEnabled: async () => false,
}));
vi.mock('@/server/aiInstructions', async () => {
  const { DEFAULT_PROMPTS } = await import('@/server/prompts/defaults');
  return {
    companySettings: async (block: 'live' | 'notes' | 'ask') => ({
      globalPrompt: DEFAULT_PROMPTS[block],
      isDefault: true,
    }),
  };
});

/** Spies standing in for the Claude SDK. */
const streamMock = vi.fn();
const createMock = vi.fn();
const getSessionMock = vi.fn();
vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@anthropic-ai/sdk')>();
  class FakeAnthropic extends actual.default {
    override messages = { stream: streamMock, create: createMock } as never;
  }
  return { ...actual, default: FakeAnthropic, Anthropic: FakeAnthropic };
});
vi.mock('@/server/auth', () => ({
  getCachedSession: async () => ({ session: await getSessionMock(), setCookies: [] }),
}));

/** The settings every test starts from: Claude, the GPT live key and both open-model providers. */
function stubBase(): void {
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
  vi.stubEnv('KITE_MODEL_FAST', 'claude-haiku-5-5');
  vi.stubEnv('KITE_MODEL_SMART', 'claude-sonnet-5-5');
  vi.stubEnv('OPENAI_LIVE_API_KEY', 'live-key');
  vi.stubEnv('OPENROUTER_API_KEY', 'or-key');
  vi.stubEnv('KITE_LIVE_PROTOCOL', undefined);
  vi.stubEnv('KITE_OPEN_MODELS_USERS', undefined);
}
stubBase();

const { POST } = await import('../../../app/api/answer/route');

/** The signed-in account. */
const SIGNED_IN = { user: { id: 'acct-u1', role: 'user', mustChangePassword: false } };

/** An invented session. */
const SESSION = {
  type: 'regular',
  company: 'Northwind Logistics',
  role: 'Account review',
  description: 'SECRET-DESCRIPTION-TEXT',
  instructions: '',
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
  documents: [],
};

/** A tiny "JPEG" data URL. */
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAADSECRETPIXELS';

/**
 * A POST /api/answer request.
 *
 * @param body The JSON body.
 * @returns The request.
 */
function post(body: unknown) {
  return new Request('http://localhost:3000/api/answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * Every live request shape a session with this model sends.
 *
 * @param model The session's model.
 * @returns The request bodies: chat, a press, a screenshot.
 */
function requestsFor(model: string) {
  return [
    { mode: 'chat', model, session: SESSION, question: 'SECRET-QUESTION' },
    { mode: 'answer', model, session: SESSION, tail: [{ speaker: 'them', text: 'Hi?', at: 1 }] },
    { mode: 'screenshot', model, session: SESSION, image: JPEG },
  ];
}

/**
 * A provider's streamed reply, as server-sent events (OpenAI's format).
 *
 * @returns The response.
 */
function providerReply(): Response {
  const lines = [
    { choices: [{ delta: { content: '[[call|general]]\nOpen model says hi.' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
    {
      choices: [],
      usage: {
        prompt_tokens: 5400,
        completion_tokens: 30,
        prompt_tokens_details: { cached_tokens: 5300 },
        completion_tokens_details: { reasoning_tokens: 12 },
      },
    },
  ];
  const text =
    lines.map((line) => `data: ${JSON.stringify(line)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(text, { status: 200 });
}

/** Every fetch the route makes (only OpenAI's would be real: the Claude SDK is mocked). */
const fetchSpy = vi.fn();

beforeEach(() => {
  for (const mock of [streamMock, createMock, fetchSpy]) mock.mockReset();
  countRequestMock.mockClear();
  getSessionMock.mockResolvedValue(SIGNED_IN);
  vi.stubGlobal('fetch', fetchSpy);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  stubBase();
});

/**
 * The addresses the route called.
 *
 * @returns Each fetch's URL.
 */
const called = () => fetchSpy.mock.calls.map(([url]) => String(url));

describe('open models for an account that may not use them', () => {
  it.each([
    ['is on no list', undefined, 'or-key'],
    ['is not the one listed', 'someone-else', 'or-key'],
    ['is listed, but the key was removed', 'acct-u1', undefined],
  ])('answers with the default GPT model when it %s', async (_name, list, key) => {
    vi.stubEnv('KITE_OPEN_MODELS_USERS', list);
    vi.stubEnv('OPENROUTER_API_KEY', key);
    fetchSpy.mockImplementation(async () => providerReply());
    const text = await (await POST(post(requestsFor('kimi-k3.1-pro')[1]))).text();
    expect(text).toMatch(/"model":"gpt-6-luna"/);
    expect(called()).toEqual(['https://api.openai.com/v1/chat/completions']);
  });
});

describe('open models for a listed account', () => {
  beforeEach(() => {
    vi.stubEnv('KITE_OPEN_MODELS_USERS', 'acct-u1');
  });

  it.each([
    ['kimi-k3.1-pro', 'moonshotai/kimi-k3.1-pro', 'low'],
    ['deepseek-v4.1-flash', 'deepseek/deepseek-v4.1-flash-1214', 'none'],
    ['qwen4-35b', 'qwen/qwen4-35b-a3b', 'none'],
  ])('answers questions, presses and screenshots with %s', async (choice, id, effort) => {
    fetchSpy.mockImplementation(async () => providerReply());
    for (const body of requestsFor(choice)) {
      const text = await (await POST(post(body))).text();
      expect(text).toContain('Open model says hi.');
      expect(text).toContain(`"model":"${choice}"`);
      const [url, init] = fetchSpy.mock.calls.at(-1)!;
      expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
      const sent = JSON.parse(init.body);
      expect(sent).toMatchObject({
        model: id,
        reasoning: { effort },
        provider: { data_collection: 'deny', zdr: true },
      });
      expect(init.body).not.toContain('acct-u1');
      if (body.mode === 'screenshot') expect(init.body).toContain('image_url');
    }
    expect(streamMock).not.toHaveBeenCalled();
    // Ids, timings and counts only.
    const logged = JSON.stringify(vi.mocked(console.info).mock.calls);
    expect(logged).not.toMatch(/SECRET|says hi|or-key/);
  });

  it('leaves the default and the GPT choices as they were', async () => {
    fetchSpy.mockImplementation(async () => providerReply());
    for (const [asked, answered] of [
      ['fast', 'gpt-6-luna'],
      ['gpt-5.6-sol', 'gpt-5.6-sol'],
    ]) {
      const text = await (await POST(post(requestsFor(asked!)[1]))).text();
      expect(text).toContain(`"model":"${answered}"`);
    }
    expect(new Set(called())).toEqual(new Set(['https://api.openai.com/v1/chat/completions']));
  });

  it('falls back to Claude Haiku on an error before any text, and says so', async () => {
    fetchSpy.mockImplementation(async () => new Response('SECRET echo', { status: 429 }));
    streamMock.mockImplementation(() => fakeMessageStream());
    const text = await (await POST(post(requestsFor('kimi-k3.1-pro')[1]))).text();
    expect(text).toMatch(/"model":"fast"/);
    expect(text).toMatch(/"fallback":"error"/);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).toContain('"status":429');
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('SECRET');
    // Which model was chosen, which one answered, and why.
    expect(console.warn).toHaveBeenCalledWith(
      'answer: openrouter fallback to haiku',
      expect.objectContaining({
        chosen: 'kimi-k3.1-pro',
        model: 'moonshotai/kimi-k3.1-pro',
        answeredBy: 'claude-haiku-5-5',
        reason: 'error',
      }),
    );
  });

  it.each([
    ['kimi-k3.1-pro', false],
    ['deepseek-v4.1-flash', true],
  ])('after 5 s without a word, %s has fallen back: %s', async (choice, fellBack) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      fetchSpy.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        return providerReply();
      });
      streamMock.mockImplementation(() => fakeMessageStream());
      const reading = (await POST(post(requestsFor(choice)[0]))).text();
      await vi.advanceTimersByTimeAsync(6_000);
      expect((await reading).includes('"fallback":"timeout"')).toBe(fellBack);
    } finally {
      vi.useRealTimers();
    }
  });

  it('warms Claude Haiku only (its fallback)', async () => {
    createMock.mockResolvedValue({
      stop_reason: 'max_tokens',
      usage: { input_tokens: 1, output_tokens: 0 },
    });
    await (await POST(post({ mode: 'warm', model: 'kimi-k3.1-pro', session: SESSION }))).text();
    expect(createMock.mock.calls[0]![0].model).toBe('claude-haiku-5-5');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
