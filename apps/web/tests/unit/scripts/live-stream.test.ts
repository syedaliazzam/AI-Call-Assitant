/**
 * Tests apps/web/scripts/lib/live-stream.ts (the evaluations' live stream, 16 Dec 2026): reading --model, and
 * answerOnce() timing the first shown word through the route's pipeline (v1 and v2) with the Claude stream mocked
 * (no request leaves the test).
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/server/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/claude')>()),
  streamReply: vi.fn(async function* () {
    yield 'Agreed. ';
    yield 'One risk is cost.\n[[meta|other|general|Plan]]';
    return {
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
      stopReason: 'end_turn',
    };
  }),
}));
vi.mock('@/server/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/env')>()),
  getClaudeEnv: () => ({ modelFast: 'claude-haiku-test', modelSmart: 'claude-sonnet-test' }),
  getOpenAILiveEnv: () => null,
}));

const { answerOnce, parseLiveModel } = await import('../../../scripts/lib/live-stream');

/**
 * A meter that only counts.
 *
 * @returns The meter, with the models it was given.
 */
const meter = () => {
  const added: string[] = [];
  return {
    added,
    add: (model: string) => {
      added.push(model);
    },
    spent: () => 0,
    finish: () => '',
  };
};

describe('parseLiveModel', () => {
  it('reads fast and the GPT live choices, and refuses anything else', () => {
    expect(parseLiveModel('')).toBe('fast');
    expect(parseLiveModel('fast')).toBe('fast');
    expect(parseLiveModel('gpt-6-luna')).toBe('gpt-6-luna');
    expect(parseLiveModel('gpt-5.6-sol')).toBe('gpt-5.6-sol');
    expect(() => parseLiveModel('gpt-6.3-astra')).toThrow(/--model/);
  });
});

describe('answerOnce', () => {
  it('times the first shown word and counts the tokens under the model that answered (v2)', async () => {
    const spend = meter();
    const result = await answerOnce(
      'fast',
      { system: 'S', messages: [{ role: 'user', content: 'Q' }] },
      100,
      spend,
      { target: 'call', moment: 'statement' },
      performance.now(),
    );
    expect(result.raw).toContain('[[meta|');
    expect(result.firstWordMs).not.toBeNull();
    expect(result.answeredBy).toBe('claude-haiku-test');
    expect(spend.added).toEqual(['claude-haiku-test']);
  });

  it('refuses a GPT choice without the live OpenAI key', async () => {
    await expect(
      answerOnce(
        'gpt-6-luna',
        { system: 'S', messages: [] },
        100,
        meter(),
        null,
        performance.now(),
      ),
    ).rejects.toThrow(/live OpenAI key/);
  });
});
