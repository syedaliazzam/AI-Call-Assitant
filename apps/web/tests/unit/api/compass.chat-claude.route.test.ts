/**
 * Tests app/api/compass/chat/route.ts with Claude (ADR-0196), with sign-in, the usage records, the coach's instruction
 * and src/server/claude.ts's streamReply() mocked, and OpenAI a fake fetch: a request that names no model is
 * answered by Claude Opus 5.5 (adaptive thinking at effort low, 800 tokens, the same prompt the OpenAI path gets) and
 * recorded under that model; a picked model is used; a model outside the offered three is refused (400) before any
 * model call; a Claude failure before any words falls back to OpenAI (gpt-5.6-luna) unseen, with its usage recorded
 * under OpenAI's model (still 300 tokens); a reply stopped at the token limit is marked cut, never shows the start
 * of a status line, sends no status and is logged as "compass: truncated" without text; nothing of the call's text
 * is logged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReplyResult, StreamReplyInput } from '@/server/claude';

/** The signed-in account. */
const account = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
/** The fake Claude stream: what it sends, or the error it throws before any words. */
const claude = vi.hoisted(() => ({
  pieces: [] as string[],
  stopReason: 'end_turn' as string,
  error: null as Error | null,
  calls: [] as unknown[],
}));

vi.mock('@/server/auth', () => ({
  getCachedSession: async () => ({
    session: account.user ? { user: account.user } : null,
    setCookies: ['s=1'],
  }),
}));
vi.mock('@/server/compass/usage', () => ({
  countCompassRun: vi.fn(async () => ({ allowed: true })),
  recordCompassUsage: vi.fn(async () => undefined),
}));
vi.mock('@/server/compass/signals', () => ({ recordSignals: vi.fn(async () => true) }));
vi.mock('@/server/compass/company', () => ({
  getCompanyInstructions: async () => 'Company rule',
  companyTemplate: async () => null,
  listCompanyTemplates: async () => [],
}));
vi.mock('@/server/compass/coach', () => ({ getCoachInstruction: async () => 'Coach rule' }));
vi.mock('@/server/claude', () => ({
  /**
   * The fake streamReply(): records its input, then sends the pieces or throws.
   *
   * @param input What the route asked for.
   * @returns The pieces, then the usage.
   */
  streamReply: async function* (input: StreamReplyInput): AsyncGenerator<string, ReplyResult> {
    claude.calls.push(input);
    if (claude.error) throw claude.error;
    for (const piece of claude.pieces) yield piece;
    return {
      usage: {
        input_tokens: 20,
        output_tokens: 7,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
      stopReason: claude.stopReason,
    } as ReplyResult;
  },
}));

import { POST as chat } from '../../../app/api/compass/chat/route';
import { recordCompassUsage } from '@/server/compass/usage';

/** A short chat request (invented). */
const CHAT = {
  callId: 'call-1',
  brief: {
    meetingType: 'general',
    company: 'PRIVATE CO',
    role: '',
    description: '',
    instructions: '',
  },
  lines: [{ id: 'u1', speaker: 'them', text: 'PRIVATE WORDS', at: 1 }],
  messages: [],
  question: 'PRIVATE QUESTION',
};

/**
 * A POST request.
 *
 * @param body The body.
 * @returns The request.
 */
const post = (body: unknown) =>
  new Request('https://kite.test/api/compass/chat', { method: 'POST', body: JSON.stringify(body) });

/** Everything written to the console. */
let logged: string[];
/** OpenAI's fake fetch (the fallback). */
let openai: ReturnType<typeof vi.fn>;

beforeEach(() => {
  account.user = { id: 'a1', email: 'a@x.test', role: 'admin', mustChangePassword: false };
  claude.pieces = ['Ask about ', 'the budget.'];
  claude.stopReason = 'end_turn';
  claude.error = null;
  claude.calls = [];
  logged = [];
  vi.stubEnv('KITE_COMPASS_ENABLED', 'true');
  vi.stubEnv('KITE_COMPASS_USERS', '');
  vi.stubEnv('OPENAI_API_KEY', 'test-key');
  // The Claude settings, so the route takes the Claude path.
  vi.stubEnv('ANTHROPIC_API_KEY', 'claude-key');
  vi.stubEnv('KITE_MODEL_FAST', 'claude-haiku-5-5');
  vi.stubEnv('KITE_MODEL_SMART', 'claude-sonnet-5-5');
  openai = vi.fn(
    async () =>
      new Response(
        [
          { choices: [{ delta: { content: 'OpenAI answers.' }, finish_reason: 'stop' }] },
          { choices: [], usage: { prompt_tokens: 9, completion_tokens: 3 } },
        ]
          .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
          .join(''),
      ),
  );
  vi.stubGlobal('fetch', openai);
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => {
      logged.push(JSON.stringify(parts));
    });
  }
  vi.mocked(recordCompassUsage).mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the Compass side chat on Claude (ADR-0196)', () => {
  it('answers a request that names no model with Opus 5.6, thinking low, 800 tokens, and records it', async () => {
    const text = await (await chat(post(CHAT))).text();
    expect(text).toContain('event: delta\ndata: {"text":"Ask about"}');
    expect(text).toContain('event: delta\ndata: {"text":" the budget."}');
    expect(text).toContain('"cut":false');
    expect(openai).not.toHaveBeenCalled();
    const sent = claude.calls[0] as StreamReplyInput;
    expect(sent).toMatchObject({
      model: 'claude-opus-5-6',
      thinking: { type: 'adaptive' },
      effort: 'low',
      maxTokens: 800,
    });
    // The same prompt the OpenAI path gets: the coach's instruction in the fixed part, the question in the rest.
    expect(sent.system).toContain('Coach rule');
    expect(JSON.stringify(sent.messages)).toContain('PRIVATE QUESTION');
    expect(recordCompassUsage).toHaveBeenCalledWith('a1', 'claude-opus-5-6', expect.anything());
    expect(logged.join()).toContain('"model":"claude-opus-5-6"');
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it.each([
    ['opus', 'claude-opus-5-5', 800],
    ['opus-5-6', 'claude-opus-5-6', 800],
    ['sonnet-5-6', 'claude-sonnet-5-6', 450],
  ])(
    'uses the picked model (%s) with adaptive thinking at effort low (ADR-0200)',
    async (model, id, maxTokens) => {
      await (await chat(post({ ...CHAT, model }))).text();
      const sent = claude.calls[0] as StreamReplyInput;
      expect(sent).toMatchObject({
        model: id,
        thinking: { type: 'adaptive' },
        effort: 'low',
        maxTokens,
      });
      expect(recordCompassUsage).toHaveBeenCalledWith('a1', id, expect.anything());
    },
  );

  it.each([
    ['sonnet', 'claude-sonnet-5-5', { type: 'between_tools' }, 450],
    ['haiku', 'claude-haiku-5-5', { type: 'disabled' }, 450],
  ])(
    'uses the picked model (%s) with thinking off and no effort',
    async (model, id, thinking, maxTokens) => {
      await (await chat(post({ ...CHAT, model }))).text();
      const sent = claude.calls[0] as StreamReplyInput;
      expect(sent).toMatchObject({ model: id, thinking, maxTokens });
      expect(sent.effort).toBeUndefined();
      expect(recordCompassUsage).toHaveBeenCalledWith('a1', id, expect.anything());
    },
  );

  it('refuses a model outside the offered three before any model call', async () => {
    for (const model of ['opus-4', 'claude-opus-5-5', 'gpt-5.6-luna']) {
      expect((await chat(post({ ...CHAT, model }))).status).toBe(400);
    }
    expect(claude.calls).toHaveLength(0);
    expect(openai).not.toHaveBeenCalled();
  });

  it('falls back to OpenAI, unseen, when Claude fails before any words', async () => {
    claude.error = Object.assign(new Error('overloaded'), { status: 529 });
    const text = await (await chat(post(CHAT))).text();
    expect(text).toContain('OpenAI answers.');
    expect(text).not.toContain('event: error');
    expect(JSON.parse((openai.mock.calls[0] as [string, { body: string }])[1].body)).toMatchObject({
      model: 'gpt-5.6-luna',
      reasoning_effort: 'none',
      max_completion_tokens: 300,
    });
    expect(recordCompassUsage).toHaveBeenCalledWith('a1', 'gpt-5.6-luna', expect.anything());
    const warned = logged.find((line) => line.includes('compass: chat fallback to openai'))!;
    expect(warned).toContain('"status":529');
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it('falls back to OpenAI when Claude ends with no words at all', async () => {
    claude.pieces = [];
    claude.stopReason = 'max_tokens';
    const text = await (await chat(post(CHAT))).text();
    expect(text).toContain('OpenAI answers.');
    expect(logged.join()).toContain('"reason":"empty"');
  });

  it('marks a reply stopped at its limit as cut, and still removes the status line', async () => {
    claude.pieces = ['Ask about the budget.\n', '[[status|on_track|Covered the goals]]'];
    claude.stopReason = 'max_tokens';
    const text = await (await chat(post(CHAT))).text();
    expect(text).toContain('"cut":true');
    expect(text).not.toContain('[[status');
  });

  it('a reply cut inside its status line shows no "[[", sends no status, logs "compass: truncated" only', async () => {
    claude.pieces = ['Ask about the budget.', '\n\n[['];
    claude.stopReason = 'max_tokens';
    const text = await (await chat(post(CHAT))).text();
    expect(text).not.toContain('[[');
    expect(text).not.toContain('event: status');
    expect(text).toContain('"cut":true');
    const line = logged.find((entry) => entry.includes('compass: truncated'))!;
    expect(line).toContain('"model":"claude-opus-5-6"');
    expect(line).toContain('"status":false');
    expect(logged.join()).not.toContain('PRIVATE');
    expect(logged.join()).not.toContain('budget');
  });

  it('logs no truncation for a whole reply', async () => {
    await (await chat(post(CHAT))).text();
    expect(logged.join()).not.toContain('compass: truncated');
  });
});
