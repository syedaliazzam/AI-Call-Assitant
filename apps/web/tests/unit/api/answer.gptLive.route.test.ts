/**
 * Tests apps/web/app/api/answer/route.ts with the GPT live choices (ADR-0191, ADR-0192: every account while the
 * live key is set), with sign-in, the Anthropic SDK and OpenAI's endpoint (global fetch) faked:
 * - off (no live key, whatever KITE_ANSWER_MODELS_USERS says): a GPT request in every mode is answered by
 *   Claude Haiku with exactly the prompt bytes a Haiku request gets, counted as before, and nothing leaves for
 *   OpenAI; Compass's key alone never turns them on;
 * - on for an account outside the rollout list too; ADR-0195: a request that names no model, Claude Haiku, Claude
 *   Sonnet or a retired GPT id is answered by GPT-6 Luna, GPT-6.1 Sol is offered (reasoning low), and the other
 *   measured ids are refused;
 * - on: the answer streams from OpenAI with the same prompt text Claude gets, the choice's model and reasoning,
 *   store: false and a hashed cache key (never the account id); its done event names the choice; it is counted as
 *   an OpenAI request; the log has counts only (reasoning and cached tokens) and never text;
 * - an OpenAI error before any text is answered by Claude Haiku and recorded; a warm-up warms both; Ask AI keeps
 *   its Claude model.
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

vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
vi.stubEnv('KITE_MODEL_FAST', 'claude-haiku-5-5');
vi.stubEnv('KITE_MODEL_SMART', 'claude-sonnet-5-5');

const { POST } = await import('../../../app/api/answer/route');
const { toOpenAIMessages } = await import('@/server/openaiLive');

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
 * OpenAI's streamed reply, as server-sent events.
 *
 * @returns The response.
 */
function openAIReply(): Response {
  const lines = [
    { choices: [{ delta: { content: '[[call|general]]\nGPT says hi.' } }] },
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
  // Compass's key is always set on the server; it must never turn the GPT live choices on.
  vi.stubEnv('OPENAI_API_KEY', 'compass-key');
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubEnv('KITE_ANSWER_MODELS_USERS', undefined);
  vi.stubEnv('OPENAI_LIVE_API_KEY', undefined);
});

/**
 * The prompt Claude was sent on its last call, as bytes.
 *
 * @returns JSON of the system prompt and the messages.
 */
function lastClaudePrompt(): string {
  const call = streamMock.mock.calls.at(-1)![0];
  return JSON.stringify({ system: call.system, messages: call.messages, model: call.model });
}

describe('GPT live choices off (ADR-0192: no live key): today’s behaviour, byte for byte', () => {
  it.each([
    [
      'there is no live key (only Compass’s), the account outside any list',
      { list: undefined, key: undefined },
    ],
    [
      'there is no live key, even for an account on the rollout list',
      { list: 'acct-u1', key: undefined },
    ],
  ])('answers with Claude Haiku and the same prompt bytes when %s', async (_name, setup) => {
    vi.stubEnv('KITE_ANSWER_MODELS_USERS', setup.list);
    vi.stubEnv('OPENAI_LIVE_API_KEY', setup.key);
    streamMock.mockImplementation(() => fakeMessageStream());
    for (const [index, body] of requestsFor('gpt-6-luna').entries()) {
      // Today's request: the default model.
      const today = await POST(post({ ...requestsFor('fast')[index] }));
      expect(await today.text()).toMatch(/"model":"fast"/);
      const todayPrompt = lastClaudePrompt();
      // The same request asking for a GPT live choice.
      const response = await POST(post(body));
      expect(response.status).toBe(200);
      expect(await response.text()).toMatch(/"model":"fast"/);
      expect(lastClaudePrompt()).toBe(todayPrompt);
      expect(countRequestMock).toHaveBeenLastCalledWith('acct-u1', undefined, {
        provider: undefined,
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('warms Claude Haiku only', async () => {
    createMock.mockResolvedValue({
      stop_reason: 'max_tokens',
      usage: { input_tokens: 1, output_tokens: 0 },
    });
    const text = await (
      await POST(post({ mode: 'warm', model: 'gpt-5.6-sol', session: SESSION }))
    ).text();
    expect(createMock.mock.calls[0]![0].model).toBe('claude-haiku-5-5');
    expect(text).toMatch(/"model":"fast"/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('GPT live choices on (ADR-0191, ADR-0192)', () => {
  beforeEach(() => {
    // ADR-0192: the account is on no rollout list; the key alone turns the choices on.
    vi.stubEnv('KITE_ANSWER_MODELS_USERS', 'someone-else');
    vi.stubEnv('OPENAI_LIVE_API_KEY', 'live-key');
  });

  it.each([
    ['the rollout list names someone else', 'someone-else'],
    ['there is no rollout list', undefined],
  ])('answers from OpenAI for an account outside the rollout when %s', async (_name, list) => {
    vi.stubEnv('KITE_ANSWER_MODELS_USERS', list);
    fetchSpy.mockImplementation(async () => openAIReply());
    for (const model of ['gpt-6-luna', 'gpt-5.6-sol']) {
      const text = await (await POST(post(requestsFor(model)[1]))).text();
      expect(text).toMatch(new RegExp(`"model":"${model.replace('.', '\\.')}"`));
      expect(JSON.parse(fetchSpy.mock.calls.at(-1)![1].body).model).toBe(model);
    }
    expect(streamMock).not.toHaveBeenCalled();
  });

  it('ADR-0195: answers a request that names no model, or a Claude model, with GPT-6 Luna', async () => {
    fetchSpy.mockImplementation(async () => openAIReply());
    const { model: _model, ...noModel } = requestsFor('fast')[1]!;
    for (const body of [noModel, requestsFor('fast')[1]!, requestsFor('smart')[1]!]) {
      fetchSpy.mockClear();
      const text = await (await POST(post(body))).text();
      expect(text).toMatch(/"model":"gpt-6-luna"/);
      expect(JSON.parse(fetchSpy.mock.calls[0]![1].body).model).toBe('gpt-6-luna');
    }
    expect(streamMock).not.toHaveBeenCalled();
  });

  it("streams from OpenAI with Claude's prompt text, the choice's settings and a hashed cache key", async () => {
    // The prompt Claude Haiku would get for the same question (ADR-0195: Claude Haiku answers only without the key).
    streamMock.mockImplementation(() => fakeMessageStream());
    vi.stubEnv('OPENAI_LIVE_API_KEY', undefined);
    await (await POST(post(requestsFor('fast')[0]))).text();
    vi.stubEnv('OPENAI_LIVE_API_KEY', 'live-key');
    const claude = streamMock.mock.calls[0]![0];

    fetchSpy.mockImplementation(async () => openAIReply());
    const text = await (await POST(post(requestsFor('gpt-6-luna')[0]))).text();
    expect(text).toContain('event: delta\ndata: {"text":"GPT says hi."}');
    expect(text).toMatch(/event: done\ndata: \{[^\n]*"model":"gpt-6-luna"/);
    expect(streamMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.headers.authorization).toBe('Bearer live-key');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model: 'gpt-6-luna', reasoning_effort: 'none', store: false });
    // Exactly Claude's prompt text (no rule added, removed or reworded).
    expect(body.messages).toEqual(toOpenAIMessages(claude.system, claude.messages));
    expect(body.prompt_cache_key).toMatch(/^[0-9a-f]{32}$/);
    expect(init.body).not.toContain('acct-u1');
    expect(countRequestMock).toHaveBeenLastCalledWith('acct-u1', undefined, { provider: 'openai' });
    // The done log: counts only.
    // The last done line (the first is the Haiku request above).
    const done = vi.mocked(console.info).mock.calls.findLast((call) => call[0] === 'answer: done')!;
    expect(done[1]).toMatchObject({
      model: 'gpt-6-luna',
      answerModel: 'gpt-6-luna',
      reasoningTokens: 12,
      usage: { input_tokens: 100, cache_read_input_tokens: 5300, output_tokens: 30 },
    });
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain('SECRET');
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain('GPT says hi');
  });

  it("sends each choice's own model and reasoning setting, screenshots included", async () => {
    fetchSpy.mockImplementation(async () => openAIReply());
    await (await POST(post(requestsFor('gpt-5.6-sol')[2]))).text();
    const body = JSON.parse(fetchSpy.mock.calls[0]![1].body);
    expect(body).toMatchObject({ model: 'gpt-5.6-sol', reasoning_effort: 'none' });
    expect(JSON.stringify(body.messages)).toContain('"type":"image_url"');
  });

  it('answers with Claude Haiku when OpenAI fails before any text, and records it', async () => {
    fetchSpy.mockResolvedValue(new Response('{"error":{}}', { status: 429 }));
    streamMock.mockReturnValue(fakeMessageStream({ pieces: ['Claude answers.'] }));
    const text = await (await POST(post(requestsFor('gpt-5.6-sol')[0]))).text();
    expect(text).toContain('Claude answers.');
    expect(text).toMatch(/"model":"fast","fallback":"error"/);
    expect(streamMock.mock.calls[0]![0].model).toBe('claude-haiku-5-5');
    const warned = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(warned).toContain('openai fallback to haiku');
    expect(warned).toContain('429');
  });

  it('warms OpenAI and Claude Haiku together', async () => {
    createMock.mockResolvedValue({
      stop_reason: 'max_tokens',
      usage: { input_tokens: 1, output_tokens: 0 },
    });
    fetchSpy.mockResolvedValue(
      Response.json({
        choices: [{ finish_reason: 'length' }],
        usage: { prompt_tokens: 5338, completion_tokens: 16 },
      }),
    );
    const text = await (
      await POST(post({ mode: 'warm', model: 'gpt-6-luna', session: SESSION }))
    ).text();
    expect(createMock.mock.calls[0]![0].model).toBe('claude-haiku-5-5');
    const body = JSON.parse(fetchSpy.mock.calls[0]![1].body);
    expect(body).toMatchObject({ model: 'gpt-6-luna', store: false, max_completion_tokens: 16 });
    expect(text).toMatch(/"model":"gpt-6-luna"/);
    expect(countRequestMock).not.toHaveBeenCalled();
  });

  it('keeps Ask AI on its Claude model', async () => {
    streamMock.mockReturnValue(fakeMessageStream());
    await (await POST(post({ mode: 'kite', model: 'gpt-6-luna', question: 'Hello?' }))).text();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(streamMock.mock.calls[0]![0].model).toBe('claude-sonnet-5-5');
  });

  it('ADR-0195: offers GPT-6.1 Sol with reasoning low', async () => {
    fetchSpy.mockImplementation(async () => openAIReply());
    const text = await (await POST(post(requestsFor('gpt-6.1-sol')[0]))).text();
    expect(text).toContain('"model":"gpt-6.1-sol"');
    const body = JSON.parse(fetchSpy.mock.calls[0]![1].body);
    expect(body).toMatchObject({ model: 'gpt-6.1-sol', reasoning_effort: 'low' });
  });

  it('refuses the measured choices that were left out', async () => {
    for (const model of ['gpt-6-luna-low', 'gpt-6.1-luna', 'gpt-6.3-astra']) {
      const response = await POST(post({ ...requestsFor('fast')[0], model }));
      expect(response.status).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('ADR-0195: answers a retired GPT id with the default, GPT-6 Luna (read as the default, never sent)', async () => {
    fetchSpy.mockImplementation(async () => openAIReply());
    for (const retired of ['gpt-luna', 'gpt-terra']) {
      fetchSpy.mockClear();
      const text = await (await POST(post({ ...requestsFor(retired)[0] }))).text();
      expect(text).toMatch(/"model":"gpt-6-luna"/);
      expect(JSON.parse(fetchSpy.mock.calls[0]![1].body).model).toBe('gpt-6-luna');
    }
  });
});
