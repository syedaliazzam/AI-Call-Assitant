/**
 * Tests for apps/web/src/core/auth/desktopLink.ts requestLinkCode() (ADR-0184): a code on 200, and for
 * each failure the reason the page words its message by (404 not_found, 429 too_many, 401/403
 * signed_out, a network failure offline, anything else failed). Never throws.
 */
import { describe, expect, it, vi } from 'vitest';
import { requestLinkCode } from '@/core/auth/desktopLink';

/**
 * A fetch that answers with one status.
 *
 * @param status The HTTP status.
 * @param body   The JSON body.
 * @returns The fake fetch.
 */
function answering(status: number, body: object = {}): typeof fetch {
  return vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch;
}

describe('requestLinkCode', () => {
  it('returns the code and posts the session id', async () => {
    const link = { code: 'c'.repeat(43), expiresAt: 123 };
    const fetchImpl = answering(200, link);
    await expect(requestLinkCode('s1', fetchImpl)).resolves.toEqual({ ok: true, link });
    const [url, init] = vi.mocked(fetchImpl).mock.calls[0]!;
    expect(url).toBe('/api/desktop/link-code');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({ sessionId: 's1' });
  });

  it.each([
    [404, 'not_found'],
    [429, 'too_many'],
    [401, 'signed_out'],
    [403, 'signed_out'],
    [500, 'failed'],
    [400, 'failed'],
  ] as const)('maps %i to %s', async (status, problem) => {
    await expect(requestLinkCode('s1', answering(status))).resolves.toEqual({ ok: false, problem });
  });

  it('says offline when the request does not reach the server', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(requestLinkCode('s1', fetchImpl)).resolves.toEqual({
      ok: false,
      problem: 'offline',
    });
  });
});
