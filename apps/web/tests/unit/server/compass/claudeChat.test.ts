/**
 * Tests src/server/compass/claudeChat.ts (ADR-0196): each choice's Claude model and thinking setting (Opus 5.5 the
 * default, adaptive at effort low, 800 tokens; Sonnet 5.5 between_tools and Haiku 5.5 disabled, 450 each), the prompt
 * passed through unchanged; the hidden OpenAI fallback when the server has no Claude key, when Claude fails before
 * its first words or ends with none (never after words, never on an abort); 'max_tokens' reported as 'length'; the
 * answering model reported through onModel; the fallback's log line carries ids and codes only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnswerUsage } from '@kite/shared';
import type { ReplyResult, StreamReplyInput } from '@/server/claude';

vi.mock('@/server/claude', () => ({ streamReply: vi.fn() }));

import {
  COMPASS_CLAUDE_SETTINGS,
  compassChatStream,
  type CompassChatStreamInput,
} from '@/server/compass/claudeChat';

/** The Claude usage the fake stream returns. */
const CLAUDE_USAGE = {
  input_tokens: 20,
  output_tokens: 7,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
} as ReplyResult['usage'];
/** The OpenAI fallback's usage. */
const OPENAI_USAGE = { input_tokens: 9, output_tokens: 3 } as unknown as AnswerUsage;

/** What the fake Claude stream was asked for. */
let sent: StreamReplyInput[];
/** Everything written to the console. */
let logged: string[];

/**
 * A fake Claude stream.
 *
 * @param pieces The text pieces it sends.
 * @param options.stopReason Why it ends (default 'end_turn').
 * @param options.throwAt Throw after this many pieces (the error thrown).
 * @returns A stream function in streamReply()'s shape.
 */
function fakeClaude(
  pieces: string[],
  options: {
    /** Why the stream ends. */
    stopReason?: string;
    /** Where it throws, and what. */
    throwAt?: {
      /** How many pieces it sends first. */
      after: number;
      /** The error. */
      error: Error;
    };
  } = {},
): NonNullable<CompassChatStreamInput['stream']> {
  return async function* (input: StreamReplyInput): AsyncGenerator<string, ReplyResult> {
    sent.push(input);
    for (const [index, piece] of pieces.entries()) {
      if (options.throwAt?.after === index) throw options.throwAt.error;
      yield piece;
    }
    if (options.throwAt?.after === pieces.length) throw options.throwAt.error;
    return { usage: CLAUDE_USAGE, stopReason: options.stopReason ?? 'end_turn' } as ReplyResult;
  } as NonNullable<CompassChatStreamInput['stream']>;
}

/**
 * The OpenAI fallback (fake): one piece.
 *
 * @returns The stream.
 */
async function* openaiFallback(): AsyncGenerator<string, AnswerUsage, undefined> {
  yield 'OpenAI answers.';
  return OPENAI_USAGE;
}

/**
 * Runs compassChatStream() to the end.
 *
 * @param overrides Input fields to change.
 * @returns The text, the usage, the finish reason, the models reported and the fallback spy.
 */
async function run(overrides: Partial<CompassChatStreamInput>) {
  const models: string[] = [];
  let finish: string | null | undefined;
  const fallback = vi.fn(openaiFallback);
  const source = compassChatStream({
    choice: undefined,
    prompt: { system: 'SYSTEM PRIVATE', user: 'USER PRIVATE' },
    signal: new AbortController().signal,
    fallback,
    fallbackModel: 'gpt-5.6-luna',
    onFinish: (reason) => {
      finish = reason;
    },
    onModel: (model) => models.push(model),
    log: { userId: 'u1', callId: 'c1' },
    hasClaudeKey: () => true,
    stream: fakeClaude(['Ask ', 'this.']),
    ...overrides,
  });
  let text = '';
  let next = await source.next();
  while (!next.done) {
    text += next.value;
    next = await source.next();
  }
  return { text, usage: next.value, finish, models, fallback };
}

beforeEach(() => {
  sent = [];
  logged = [];
  vi.spyOn(console, 'warn').mockImplementation((...parts) => {
    logged.push(JSON.stringify(parts));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('compassChatStream (ADR-0196)', () => {
  it('answers with Opus 5.6 by default (ADR-0200): adaptive thinking, effort low, 800 tokens, the prompt unchanged', async () => {
    const result = await run({});
    expect(result.text).toBe('Ask this.');
    expect(result.usage).toBe(CLAUDE_USAGE);
    expect(result.finish).toBe('end_turn');
    expect(result.models).toEqual(['claude-opus-5-6']);
    expect(result.fallback).not.toHaveBeenCalled();
    expect(sent[0]).toMatchObject({
      model: 'claude-opus-5-6',
      system: 'SYSTEM PRIVATE',
      messages: [{ role: 'user', content: 'USER PRIVATE' }],
      maxTokens: 800,
      thinking: { type: 'adaptive' },
      effort: 'low',
    });
  });

  it('keeps a stored Opus choice on Opus 5.5 (ADR-0200: the old ids keep their models)', async () => {
    await run({ choice: 'opus' });
    expect(sent[0]).toMatchObject({
      model: 'claude-opus-5-5',
      thinking: { type: 'adaptive' },
      effort: 'low',
      maxTokens: 800,
    });
  });

  it('maps Sonnet 5.6 to adaptive thinking at effort low and 450 tokens (ADR-0200)', async () => {
    await run({ choice: 'sonnet-5-6' });
    expect(sent[0]).toMatchObject({
      model: 'claude-sonnet-5-6',
      thinking: { type: 'adaptive' },
      effort: 'low',
      maxTokens: 450,
    });
  });

  it('maps Sonnet and Haiku to their models with thinking off, no effort and 450 tokens', async () => {
    await run({ choice: 'sonnet' });
    await run({ choice: 'haiku' });
    expect(sent[0]).toMatchObject({
      model: 'claude-sonnet-5-5',
      thinking: { type: 'between_tools' },
      maxTokens: 450,
    });
    expect(sent[1]).toMatchObject({
      model: 'claude-haiku-5-5',
      thinking: { type: 'disabled' },
      maxTokens: 450,
    });
    expect('effort' in sent[0]!).toBe(false);
    expect('effort' in sent[1]!).toBe(false);
    expect(Object.keys(COMPASS_CLAUDE_SETTINGS)).toEqual([
      'opus-5-6',
      'opus',
      'sonnet-5-6',
      'sonnet',
      'haiku',
    ]);
  });

  it('reports a reply stopped at the token limit as length', async () => {
    const result = await run({ stream: fakeClaude(['Ask'], { stopReason: 'max_tokens' }) });
    expect(result.finish).toBe('length');
  });

  it('falls back to OpenAI, without calling Claude, when the server has no Claude key', async () => {
    const result = await run({ hasClaudeKey: () => false });
    expect(result.text).toBe('OpenAI answers.');
    expect(result.usage).toBe(OPENAI_USAGE);
    expect(result.models).toEqual(['gpt-5.6-luna']);
    expect(sent).toHaveLength(0);
    expect(logged.join()).toContain('"reason":"no_key"');
  });

  it('falls back to OpenAI when Claude fails before its first words, and logs ids and codes only', async () => {
    const error = Object.assign(new Error('overloaded'), { status: 529 });
    const result = await run({
      choice: 'sonnet',
      stream: fakeClaude([], { throwAt: { after: 0, error } }),
    });
    expect(result.text).toBe('OpenAI answers.');
    expect(result.models).toEqual(['claude-sonnet-5-5', 'gpt-5.6-luna']);
    const line = logged.find((entry) => entry.includes('compass: chat fallback to openai'))!;
    expect(line).toContain('"choice":"sonnet"');
    expect(line).toContain('"status":529');
    expect(line).toContain('"userId":"u1"');
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it('falls back to OpenAI when Claude ends with no words at all', async () => {
    const result = await run({ stream: fakeClaude([], { stopReason: 'max_tokens' }) });
    expect(result.text).toBe('OpenAI answers.');
    expect(logged.join()).toContain('"reason":"empty"');
  });

  it('throws a failure after the first words (no fallback, the route ends the reply with an error)', async () => {
    const error = new Error('broken');
    await expect(
      run({ stream: fakeClaude(['Ask '], { throwAt: { after: 1, error } }) }),
    ).rejects.toBe(error);
  });

  it('throws on an abort instead of falling back', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = new Error('aborted');
    await expect(
      run({ signal: controller.signal, stream: fakeClaude([], { throwAt: { after: 0, error } }) }),
    ).rejects.toBe(error);
  });
});
