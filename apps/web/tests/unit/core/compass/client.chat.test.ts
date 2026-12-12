/**
 * Tests streamCompassChat() in apps/web/src/core/compass/client.ts (ADR-0180 fixes, 8 Dec 2026): each way a reply
 * can end has its own result: the whole text (and whether it was cut), the server's code, 'timeout' when no data
 * arrives within the idle limit, 'network' when the request fails or the stream breaks, 'empty' for a reply with no
 * words. ADR-0187: a 'status' event is checked and returned with the reply; a status-only reply (no words) is not
 * 'empty'; a malformed status is dropped. fetch is a fake. Invented content only.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CompassChatRequest } from '@kite/shared';
import { streamCompassChat } from '@/core/compass/client';

/** A request (its content does not matter here). */
const BODY = {} as CompassChatRequest;

/**
 * A server response made of SSE events.
 *
 * @param events The events' names and data.
 * @returns A fake fetch.
 */
const sse =
  (...events: [string, unknown][]): typeof fetch =>
  async () =>
    new Response(
      events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(''),
    );

const run = (fetchImpl: typeof fetch, idleMs?: number) =>
  streamCompassChat(BODY, () => undefined, new AbortController().signal, fetchImpl, idleMs);

describe('streamCompassChat', () => {
  it('returns the whole text and whether it was cut', async () => {
    const onText = vi.fn();
    const result = await streamCompassChat(
      BODY,
      onText,
      new AbortController().signal,
      sse(['delta', { text: 'Ask ' }], ['delta', { text: 'now.' }], ['done', { ms: 9, cut: true }]),
    );
    expect(result).toEqual({ ok: true, text: 'Ask now.', cut: true, ms: 9 });
    expect(onText).toHaveBeenLastCalledWith('Ask now.');
  });

  it('says empty for a reply with no words, and passes the server’s code on', async () => {
    expect(await run(sse(['done', { ms: 1 }]))).toEqual({ ok: false, failure: 'empty' });
    expect(await run(sse(['error', { code: 'limit' }]))).toEqual({ ok: false, failure: 'limit' });
    const refused: typeof fetch = async () =>
      Response.json({ code: 'bad_request', message: 'Invalid: lines' }, { status: 400 });
    expect(await run(refused)).toEqual({ ok: false, failure: 'bad_request' });
  });

  it('returns a valid status with the reply, drops a malformed one, and accepts a status-only reply', async () => {
    const status = { level: 'attention', confidence: 'low', reason: 'Budget not discussed' };
    expect(
      await run(sse(['delta', { text: 'Ask.' }], ['status', status], ['done', { ms: 3 }])),
    ).toEqual({ ok: true, text: 'Ask.', cut: false, ms: 3, status });
    expect(
      await run(
        sse(['delta', { text: 'Ask.' }], ['status', { level: '90%' }], ['done', { ms: 3 }]),
      ),
    ).toEqual({ ok: true, text: 'Ask.', cut: false, ms: 3 });
    expect(await run(sse(['status', status], ['done', { ms: 2 }]))).toEqual({
      ok: true,
      text: '',
      cut: false,
      ms: 2,
      status,
    });
  });

  it('says network when the request fails or the stream ends early', async () => {
    const offline: typeof fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await run(offline)).toEqual({ ok: false, failure: 'network' });
    expect(await run(sse(['delta', { text: 'Half' }]))).toEqual({ ok: false, failure: 'network' });
  });

  it('says timeout when no data arrives within the idle limit', async () => {
    // A server that answers and then sends nothing more: the read waits until the request is aborted.
    const silent: typeof fetch = async (_url, init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
          },
        }),
      );
    expect(await run(silent, 20)).toEqual({ ok: false, failure: 'timeout' });
  });
});
