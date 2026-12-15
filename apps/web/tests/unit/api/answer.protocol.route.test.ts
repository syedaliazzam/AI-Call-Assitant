/**
 * Tests app/api/answer/route.ts with KITE_LIVE_PROTOCOL (ADR-0193, ADR-0194): with the flag off (unset, or another
 * account listed) a live request sends today's prompt bytes and no classifier request; with it on for the account,
 * a press is planned first (the fast path for a clear question, else one classifier request), the card's label with
 * its moment comes before the first word, the trailing machine line never reaches the page, a classifier failure
 * falls back by rules and is logged by name only, and a GPT live choice gets the same v2 prompt. The Claude SDK and
 * OpenAI's fetch are mocked; no request leaves the test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeMessageStream } from '../../helpers/fakeClaude';

/** Spy standing in for countRequest(): allows every request. */
const countRequestMock = vi.hoisted(() =>
  vi.fn(async () => ({ allowed: true, count: 1, limit: 300, ms: 0 })),
);
// The web search's daily count is at its cap, so no request here ever searches.
vi.mock('@/server/usage', () => ({
  countRequest: countRequestMock,
  searchesToday: async () => 1_000_000,
  countSearches: async () => undefined,
}));
vi.mock('@/server/db', () => ({ db: {} }));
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
const { MOMENT_SYSTEM } = await import('@/server/moment');

/** The signed-in account. */
const SIGNED_IN = { user: { id: 'acct-u1', role: 'user', mustChangePassword: false } };

/** An invented blank session. */
const SESSION = {
  type: 'regular',
  company: '',
  role: '',
  description: '',
  instructions: '',
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'medium', tone: 'simple' },
  documents: [],
};

/** A meeting press whose newest moment is a statement (two voices; invented). */
const STATEMENT_PRESS = {
  mode: 'answer',
  session: SESSION,
  question: 'SECRET-STATEMENT I will look into the blockers after lunch.',
  tail: [
    {
      speaker: 'them',
      at: 62,
      text: 'SECRET-STATEMENT I will look into the blockers after lunch.',
    },
  ],
  press: {
    speaking: false,
    recent: [
      {
        speaker: 'them',
        at: 60,
        text: 'Dev, start? SECRET-STATEMENT I will look into the blockers after lunch.',
      },
    ],
    recentByVoice: [
      { speaker: 'them', at: 60, who: 'Voice 1', text: 'Dev, start?' },
      {
        speaker: 'them',
        at: 62,
        who: 'Voice 3',
        text: 'SECRET-STATEMENT I will look into the blockers after lunch.',
      },
    ],
  },
};

/** A press that ends with a clear question to the user (invented). */
const QUESTION_PRESS = {
  mode: 'answer',
  session: SESSION,
  question: 'How would you design rate limiting?',
  tail: [{ speaker: 'them', at: 10, text: 'How would you design rate limiting?' }],
  press: {
    speaking: false,
    recent: [{ speaker: 'them', at: 10, text: 'How would you design rate limiting?' }],
    recentByVoice: [{ speaker: 'them', at: 10, text: 'How would you design rate limiting?' }],
  },
};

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
 * The prompt Claude was sent on its last streamed call, as bytes.
 *
 * @returns JSON of the system prompt and the messages.
 */
function lastPrompt(): string {
  const call = streamMock.mock.calls.at(-1)![0];
  return JSON.stringify({ system: call.system, messages: call.messages });
}

/**
 * The events of a response, in order.
 *
 * @param text The response's text.
 * @returns Each event's type and data.
 */
function events(text: string): { type: string; data: Record<string, unknown> }[] {
  return text
    .split('\n\n')
    .filter((block) => block.startsWith('event: '))
    .map((block) => {
      const [first, second] = block.split('\n');
      return {
        type: first!.slice('event: '.length),
        data: JSON.parse(second!.slice('data: '.length)) as Record<string, unknown>,
      };
    });
}

/**
 * A classifier reply from the SDK's messages.create().
 *
 * @param word The reply's one word.
 * @returns The message.
 */
const classifierReply = (word: string) => ({
  content: [{ type: 'text', text: word }],
  stop_reason: 'end_turn',
  usage: {
    input_tokens: 200,
    output_tokens: 2,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  },
});

beforeEach(() => {
  for (const mock of [streamMock, createMock]) mock.mockReset();
  getSessionMock.mockResolvedValue(SIGNED_IN);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubEnv('KITE_LIVE_PROTOCOL', undefined);
  vi.stubEnv('OPENAI_LIVE_API_KEY', undefined);
});

describe('KITE_LIVE_PROTOCOL off', () => {
  it('sends the same prompt bytes, and no classifier request, when unset or listing someone else', async () => {
    streamMock.mockImplementation(() => fakeMessageStream());
    await POST(post(STATEMENT_PRESS));
    const unset = lastPrompt();
    vi.stubEnv('KITE_LIVE_PROTOCOL', 'acct-someone-else');
    const response = await POST(post(STATEMENT_PRESS));
    const text = await response.text();
    expect(lastPrompt()).toBe(unset);
    expect(unset).not.toContain('[[meta|TYPE|SOURCE|SUMMARY]]');
    expect(createMock).not.toHaveBeenCalled();
    expect(text).not.toContain('"moment"');
  });
});

describe('KITE_LIVE_PROTOCOL on for the account', () => {
  beforeEach(() => {
    vi.stubEnv('KITE_LIVE_PROTOCOL', 'acct-u1');
  });

  it('plans a statement, sends the label first and keeps the machine line from the page', async () => {
    createMock.mockResolvedValue(classifierReply('statement'));
    streamMock.mockImplementation(() =>
      fakeMessageStream({
        pieces: [
          'Good update. One risk: ',
          'the deploys.\n[[meta|other|general|Dev status update]]',
        ],
      }),
    );
    const text = await (await POST(post(STATEMENT_PRESS))).text();
    expect(createMock).toHaveBeenCalledOnce();
    expect(JSON.stringify(createMock.mock.calls[0]![0].system)).toContain(
      MOMENT_SYSTEM.slice(0, 60),
    );
    expect(lastPrompt()).toContain('The moment to answer now: a statement');
    const list = events(text);
    const firstDelta = list.findIndex((event) => event.type === 'delta');
    const firstMeta = list.findIndex((event) => event.type === 'meta');
    expect(firstMeta).toBeGreaterThanOrEqual(0);
    expect(firstMeta).toBeLessThan(firstDelta);
    expect(list[firstMeta]!.data).toMatchObject({ meta: { moment: 'statement', type: 'other' } });
    expect(text).not.toContain('[[meta');
    expect(text).toContain('Dev status update');
  });

  it('takes the fast path for a clear question (no classifier request)', async () => {
    streamMock.mockImplementation(() =>
      fakeMessageStream({
        pieces: [
          'Token buckets per key.\n[[meta|design|general|How would you design rate limiting?]]',
        ],
      }),
    );
    const text = await (await POST(post(QUESTION_PRESS))).text();
    expect(createMock).not.toHaveBeenCalled();
    expect(text).toContain('"moment":"question"');
  });

  it('falls back by rules when the classifier fails, logging the reason by name only', async () => {
    createMock.mockRejectedValue(new Error('SECRET-STATEMENT upstream'));
    streamMock.mockImplementation(() =>
      fakeMessageStream({ pieces: ['Sounds right.\n[[meta|other|general|x]]'] }),
    );
    const text = await (await POST(post(STATEMENT_PRESS))).text();
    expect(text).toContain('"moment":"statement"');
    const warned = vi
      .mocked(console.warn)
      .mock.calls.find(([message]) => message === 'answer: moment fallback');
    expect(warned?.[1]).toMatchObject({ fallback: 'error' });
    // Nothing the call said reaches a log line.
    for (const method of ['info', 'warn', 'error'] as const) {
      expect(JSON.stringify(vi.mocked(console[method]).mock.calls)).not.toContain(
        'SECRET-STATEMENT',
      );
    }
    const done = vi.mocked(console.info).mock.calls.find(([message]) => message === 'answer: done');
    expect(done?.[1]).toMatchObject({
      protocol: { moment: 'statement', by: 'fallback', metaLine: true },
    });
  });

  it('gives a GPT live choice the same v2 prompt', async () => {
    vi.stubEnv('OPENAI_LIVE_API_KEY', 'live-key');
    createMock.mockResolvedValue(classifierReply('statement'));
    const fetchSpy = vi.fn(async () => {
      const lines = [
        { choices: [{ delta: { content: 'Agreed.\n[[meta|other|general|Plan]]' } }] },
        { choices: [{ delta: {}, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 100, completion_tokens: 5 } },
      ];
      return new Response(
        lines.map((line) => `data: ${JSON.stringify(line)}\n\n`).join('') + 'data: [DONE]\n\n',
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchSpy);
    const text = await (await POST(post({ ...STATEMENT_PRESS, model: 'gpt-6-luna' }))).text();
    const sent = JSON.parse(
      String((fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    ) as {
      messages: { content: unknown }[];
    };
    expect(JSON.stringify(sent.messages)).toContain('[[meta|TYPE|SOURCE|SUMMARY]]');
    expect(text).toContain('"moment":"statement"');
    expect(text).not.toContain('[[meta');
  });
});
