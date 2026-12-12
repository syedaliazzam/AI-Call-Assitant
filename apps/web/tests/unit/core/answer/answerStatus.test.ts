/**
 * Tests ADR-0188's 'status' event in apps/web/src/core/answer/answerClient.ts: streamAnswer() passes on a
 * 'checking' status before the words (and ignores an unknown state), and the answer runner treats it as a reply: the 8 s first-reply timer stops, so a slow web search is never sent (and searched) twice.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnswerRunner, streamAnswer, type AnswerHandlers } from '@/core/answer/answerClient';
import type { AnswerRequest } from '@kite/shared';

afterEach(() => vi.useRealTimers());

/**
 * A fetch that returns this event stream text.
 *
 * @param text The server-sent events.
 * @returns The fake fetch.
 */
function fakeFetch(text: string) {
  return vi.fn(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(text));
            controller.close();
          },
        }),
        { status: 200 },
      ),
  );
}

/** A reply that checked the web first. */
const CHECKED =
  'event: status\ndata: {"state":"checking"}\n\n' +
  'event: status\ndata: {"state":"something-newer"}\n\n' +
  'event: meta\ndata: {"meta":{"type":"factual","target":"call","source":"general"}}\n\n' +
  'event: delta\ndata: {"text":"Model Nine."}\n\n' +
  'event: done\ndata: {"usage":{"input_tokens":5,"output_tokens":3,"cache_creation_input_tokens":0,"cache_read_input_tokens":0},"ms":{"toFirstText":3000,"total":3600}}\n\n';

describe('streamAnswer: the status event', () => {
  it("passes on 'checking' before the words, and ignores an unknown state", async () => {
    const order: string[] = [];
    await new Promise<void>((resolve) => {
      streamAnswer(
        { mode: 'chat', question: 'What is new?' } as AnswerRequest,
        {
          onStatus: (state) => order.push(`status:${state}`),
          onMeta: () => order.push('meta'),
          onDelta: (text) => order.push(`delta:${text}`),
          onDone: () => resolve(),
          onError: () => resolve(),
        },
        { fetchImpl: fakeFetch(CHECKED) },
      );
    });
    expect(order).toEqual(['status:checking', 'meta', 'delta:Model Nine.']);
  });
});

describe('createAnswerRunner: a status is a reply', () => {
  it('stops the first-reply timer, so the request is not sent again during a search', () => {
    vi.useFakeTimers();
    const calls: AnswerHandlers[] = [];
    const send = vi.fn((_request: AnswerRequest, handlers: AnswerHandlers) => {
      calls.push(handlers);
      return { cancel: vi.fn() };
    });
    const runner = createAnswerRunner({ send, firstReplyTimeoutMs: 8_000, now: () => 0 });
    const onRetry = vi.fn();
    const onError = vi.fn();
    const onStatus = vi.fn();
    runner.run({ mode: 'chat' } as AnswerRequest, 0, {
      onText: vi.fn(),
      onDone: vi.fn(),
      onError,
      onRetry,
      onStatus,
    });
    calls[0]!.onStatus?.('checking');
    expect(onStatus).toHaveBeenCalledWith('checking');
    vi.advanceTimersByTime(30_000);
    expect(onRetry).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
