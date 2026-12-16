/**
 * Tests app/api/answer/route.ts with KITE_LIVE_PROTOCOL off (ADR-0193, ADR-0194), per answer model: for Claude Haiku
 * (the SDK's whole request), GPT-6 Luna and GPT-5.6 Sol (reasoning none; OpenAI's whole request body), a key press
 * with a statement, a key press with a question and a typed question send exactly the bytes main sent at c1a5ba7
 * (SHA-256 recorded by running this same test on main), with the flag unset and with another account listed, and
 * whether or not the page sends the new voice-split window (press.recentByVoice). The Claude SDK and OpenAI's fetch
 * are mocked; no request leaves the test. ADR-0195: Claude Haiku now answers only without the live OpenAI key, so its
 * rows run without it; with the key, a request that names no model (or Claude Haiku) sends GPT-6 Luna's exact bytes.
 */
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeMessageStream } from '../../helpers/fakeClaude';

// Every request here is allowed, and the web search's daily count is at its cap, so none searches.
vi.mock('@/server/usage', () => ({
  countRequest: vi.fn(async () => ({ allowed: true, count: 1, limit: 300, ms: 0 })),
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
vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@anthropic-ai/sdk')>();
  class FakeAnthropic extends actual.default {
    override messages = { stream: streamMock, create: createMock } as never;
  }
  return { ...actual, default: FakeAnthropic, Anthropic: FakeAnthropic };
});
vi.mock('@/server/auth', () => ({
  getCachedSession: async () => ({
    session: { user: { id: 'acct-u1', role: 'user', mustChangePassword: false } },
    setCookies: [],
  }),
}));

vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
vi.stubEnv('KITE_MODEL_FAST', 'claude-haiku-5-5');
vi.stubEnv('KITE_MODEL_SMART', 'claude-sonnet-5-5');
vi.stubEnv('OPENAI_LIVE_API_KEY', 'live-key');

const { POST } = await import('../../../app/api/answer/route');

/** An invented session with a little of everything the prompt reads. */
const SESSION = {
  type: 'regular',
  company: 'Acme',
  role: 'Engineer',
  description: 'Weekly build review.',
  instructions: '',
  keyTerms: ['CI'],
  style: { format: 'headline+bullets', length: 'medium', tone: 'simple' },
  documents: [],
};

/** The voice-split window the page now sends with a press (protocol v2 reads it; v1 must not). */
const BY_VOICE = [
  { speaker: 'them', at: 60, who: 'Voice 1', text: 'Dev, start?' },
  { speaker: 'them', at: 62, who: 'Voice 3', text: 'I will look into the blockers after lunch.' },
];

/** The requests, as main's page sent them (no press.recentByVoice). Invented text. */
const REQUESTS: Record<string, Record<string, unknown>> = {
  'press-statement': {
    mode: 'answer',
    session: SESSION,
    question: 'I will look into the blockers after lunch.',
    tail: [
      { speaker: 'them', at: 60, text: 'Dev, start?' },
      { speaker: 'them', at: 62, text: 'I will look into the blockers after lunch.' },
    ],
    press: {
      speaking: false,
      recent: [
        { speaker: 'them', at: 60, text: 'Dev, start? I will look into the blockers after lunch.' },
      ],
    },
  },
  'press-question': {
    mode: 'answer',
    session: SESSION,
    question: 'How would you design rate limiting?',
    tail: [{ speaker: 'them', at: 10, text: 'How would you design rate limiting?' }],
    press: {
      speaking: false,
      recent: [{ speaker: 'them', at: 10, text: 'How would you design rate limiting?' }],
    },
  },
  'typed-question': {
    mode: 'chat',
    session: SESSION,
    question: 'What is a B-tree?',
    tail: [{ speaker: 'you', at: 4, text: 'Let me check one thing.' }],
  },
};

/** The answer models: the request's model field (none = the default: ADR-0195, Claude Haiku without the key). */
const MODELS = { haiku: undefined, 'gpt-6-luna': 'gpt-6-luna', 'gpt-5.6-sol': 'gpt-5.6-sol' };

/**
 * SHA-256 of the whole request main sent at c1a5ba7, per model and request (recorded by running this test on main).
 */
const GOLDEN: Record<string, string> = {
  'haiku/press-statement': 'aef20c3e4e75e0cb9348d7a530ec61204bcc80b69b30f5bc52725f6ab711ae92',
  'haiku/press-question': '01af28e70e9e19d7cdfde67459c0d159b3624a8e4a38758ae4b0870906c9a0aa',
  'haiku/typed-question': 'a4f4b34fe18ee1e2e9b8fd3912f25489217e22dcf4a09f1f87dd64b7710e4868',
  'gpt-6-luna/press-statement': 'd44d5bf5bcb611fb7405c6c785e2b917f6b731fec9dd737dc2863605463312e9',
  'gpt-6-luna/press-question': '2faf9ec84f02867639ebcad1b0d4e7e6965fe97bdc534dcd6f06511b53cfdb9d',
  'gpt-6-luna/typed-question': 'e4debfeb6c77e790d28a8a0545e3d8b413f7b28dc18707c1644784df3419032a',
  'gpt-5.6-sol/press-statement': 'fe02711a3ca088167e026ae3d19dc238651a44e0d7b136a80e6da83470449c10',
  'gpt-5.6-sol/press-question': '37db100d622bfabbd91b0b4e0edcb7656b227e8deabaa6dd8ac0ee419e80fc7e',
  'gpt-5.6-sol/typed-question': 'f4ed1b9e2acd7a77a0f535f1cba7a0bdce6df5ced5191b0c4ae17d819280e101',
};

/** OpenAI's fetch, mocked: a short reply with the hidden first line. */
const fetchSpy = vi.fn(async () => {
  const lines = [
    { choices: [{ delta: { content: '[[other|call|general]]\nSure.' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 100, completion_tokens: 5 } },
  ];
  return new Response(
    lines.map((line) => `data: ${JSON.stringify(line)}\n\n`).join('') + 'data: [DONE]\n\n',
    { status: 200 },
  );
});

/**
 * Sends one request and returns the SHA-256 of what reached the model.
 *
 * @param model The request's model field (undefined = the default).
 * @param body  The request body.
 * @returns The hex digest of the SDK's request (Claude) or the fetch body (GPT).
 */
async function sentHash(model: string | undefined, body: Record<string, unknown>): Promise<string> {
  streamMock.mockClear();
  fetchSpy.mockClear();
  const response = await POST(
    new Request('http://localhost:3000/api/answer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(model ? { ...body, model } : body),
    }),
  );
  await response.text();
  const bytes = model
    ? String((fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1].body)
    : JSON.stringify(streamMock.mock.calls[0]![0]);
  return createHash('sha256').update(bytes).digest('hex');
}

beforeAll(() => {
  // One fixed clock, so the date line the prompt's tail names is always the same.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
});
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  streamMock.mockImplementation(() =>
    fakeMessageStream({ pieces: ['[[other|call|general]]\n', 'Sure.'] }),
  );
  createMock.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubEnv('KITE_LIVE_PROTOCOL', undefined);
  vi.stubEnv('OPENAI_LIVE_API_KEY', 'live-key');
});

describe('KITE_LIVE_PROTOCOL off: the bytes main sent, per answer model', () => {
  for (const [modelName, model] of Object.entries(MODELS)) {
    for (const [requestName, body] of Object.entries(REQUESTS)) {
      const key = `${modelName}/${requestName}`;
      it(`${key}: unset, another account listed, and with the voice-split window`, async () => {
        // ADR-0195: Claude Haiku answers live questions only while the server has no live OpenAI key.
        if (!model) vi.stubEnv('OPENAI_LIVE_API_KEY', undefined);
        const unset = await sentHash(model, body);
        expect(unset).toBe(GOLDEN[key]);
        vi.stubEnv('KITE_LIVE_PROTOCOL', 'acct-someone-else');
        expect(await sentHash(model, body)).toBe(unset);
        const press = body.press as Record<string, unknown> | undefined;
        if (press) {
          expect(
            await sentHash(model, { ...body, press: { ...press, recentByVoice: BY_VOICE } }),
          ).toBe(unset);
        }
        // No classifier request with the flag off.
        expect(createMock).not.toHaveBeenCalled();
      });
    }
  }
  for (const [requestName, body] of Object.entries(REQUESTS)) {
    it(`ADR-0195: ${requestName} naming no model, or Claude Haiku, sends GPT-6 Luna's bytes`, async () => {
      for (const model of [undefined, 'fast']) {
        streamMock.mockClear();
        fetchSpy.mockClear();
        const response = await POST(
          new Request('http://localhost:3000/api/answer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(model ? { ...body, model } : body),
          }),
        );
        await response.text();
        expect(streamMock).not.toHaveBeenCalled();
        const sent = String((fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1].body);
        expect(createHash('sha256').update(sent).digest('hex')).toBe(
          GOLDEN[`gpt-6-luna/${requestName}`],
        );
      }
    });
  }
});
