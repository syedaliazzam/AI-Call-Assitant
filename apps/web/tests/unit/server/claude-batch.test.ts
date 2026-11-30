/**
 * Tests for jsonBatch() in apps/web/src/server/claude.ts (30 Nov 2026, the evaluations' cheap gate), with
 * the Anthropic SDK's messages.batches faked: each input becomes one batch request with the same body
 * jsonReply() sends (structured output, the tier's thinking setting); it waits until the batch has ended;
 * results are matched to inputs by custom_id, not by their order; a refused, cut-off, errored or expired
 * request comes back as an Error in its own place while the others are parsed; an empty list sends nothing.
 */
import Anthropic from '@anthropic-ai/sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Spy standing in for client.messages.batches.create(). */
const createBatch = vi.fn();
/** Spy standing in for client.messages.batches.retrieve(). */
const retrieveBatch = vi.fn();
/** Spy standing in for client.messages.batches.results(). */
const batchResults = vi.fn();

vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@anthropic-ai/sdk')>();
  // Subclass the real client so its static error classes stay real for instanceof.
  class FakeAnthropic extends actual.default {
    override messages = {
      batches: { create: createBatch, retrieve: retrieveBatch, results: batchResults },
    } as unknown as Anthropic['messages'];
  }
  return { ...actual, default: FakeAnthropic, Anthropic: FakeAnthropic };
});

vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
vi.stubEnv('KITE_MODEL_FAST', 'claude-haiku-5-5');
vi.stubEnv('KITE_MODEL_SMART', 'claude-sonnet-5-5');

const { jsonBatch, ReplyCutOffError, ReplyRefusedError } = await import('@/server/claude');

/** A grader-style input (invented). */
const INPUT = {
  model: 'claude-haiku-5-5',
  tier: 'fast' as const,
  system: 'RUBRIC',
  prompt: 'GRADE THIS',
  schema: { type: 'object' },
  maxTokens: 300,
};

/**
 * A finished message as a batch result holds it.
 *
 * @param text        The reply text.
 * @param stop_reason Why it stopped.
 * @returns The message.
 */
function message(text: string, stop_reason = 'end_turn') {
  return {
    content: [{ type: 'text', text }],
    usage: { input_tokens: 40, output_tokens: 8 },
    stop_reason,
  };
}

/**
 * The SDK's results() stream for a list of entries.
 *
 * @param entries The entries, in the order the API sends them.
 * @returns An async iterable of them.
 */
async function* stream(entries: unknown[]) {
  for (const entry of entries) yield entry;
}

beforeEach(() => {
  createBatch.mockReset();
  retrieveBatch.mockReset();
  batchResults.mockReset();
});

describe('jsonBatch', () => {
  it('sends one request per input, waits for the end, and matches results by custom_id', async () => {
    createBatch.mockResolvedValue({ id: 'b1', processing_status: 'in_progress' });
    retrieveBatch
      .mockResolvedValueOnce({ id: 'b1', processing_status: 'in_progress' })
      .mockResolvedValueOnce({ id: 'b1', processing_status: 'ended' });
    // Results arrive out of order.
    batchResults.mockResolvedValue(
      stream([
        { custom_id: 'r1', result: { type: 'succeeded', message: message('{"n":2}') } },
        { custom_id: 'r0', result: { type: 'succeeded', message: message('{"n":1}') } },
      ]),
    );
    const results = await jsonBatch([INPUT, { ...INPUT, prompt: 'SECOND' }], 0);
    const body = createBatch.mock.calls[0]![0] as {
      requests: { custom_id: string; params: Record<string, unknown> }[];
    };
    expect(body.requests.map((request) => request.custom_id)).toEqual(['r0', 'r1']);
    expect(body.requests[1]!.params).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 300,
      thinking: { type: 'disabled' },
      output_config: { format: { type: 'json_schema', schema: { type: 'object' } } },
      messages: [{ role: 'user', content: 'SECOND' }],
    });
    expect(retrieveBatch).toHaveBeenCalledTimes(2);
    expect(results.map((result) => (result as { value: unknown }).value)).toEqual([
      { n: 1 },
      { n: 2 },
    ]);
  });

  it('returns an Error in place of each request that did not give a whole reply', async () => {
    createBatch.mockResolvedValue({ id: 'b2', processing_status: 'ended' });
    batchResults.mockResolvedValue(
      stream([
        { custom_id: 'r0', result: { type: 'succeeded', message: message('', 'refusal') } },
        { custom_id: 'r1', result: { type: 'succeeded', message: message('{"n"', 'max_tokens') } },
        { custom_id: 'r2', result: { type: 'errored', error: { type: 'api_error' } } },
        { custom_id: 'r3', result: { type: 'expired' } },
        { custom_id: 'r4', result: { type: 'succeeded', message: message('{"n":5}') } },
      ]),
    );
    const results = await jsonBatch([INPUT, INPUT, INPUT, INPUT, INPUT], 0);
    expect(retrieveBatch).not.toHaveBeenCalled();
    expect(results[0]).toBeInstanceOf(ReplyRefusedError);
    expect(results[1]).toBeInstanceOf(ReplyCutOffError);
    expect((results[2] as Error).message).toBe('BATCH_ERRORED');
    expect((results[3] as Error).message).toBe('BATCH_EXPIRED');
    expect((results[4] as { value: unknown }).value).toEqual({ n: 5 });
  });

  it('sends nothing for an empty list', async () => {
    expect(await jsonBatch([], 0)).toEqual([]);
    expect(createBatch).not.toHaveBeenCalled();
  });
});
