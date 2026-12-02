/**
 * Tests for apps/web/src/core/stt/tokenKeeper.ts (ADR-0160): the Deepgram token is fetched while the Connect card is
 * open and fetched again before it ends, for a bounded time; get() hands out a fresh one only, joins a fetch under
 * way, and fetches after a failure. The fetch is a fake: no server and no Deepgram.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SttTokenError, type FetchedSttToken } from '@/core/stt/sttToken';
import {
  createTokenKeeper,
  KEEP_MS,
  MIN_LEFT_MS,
  REFRESH_BEFORE_MS,
  RETRY_AFTER_MS,
} from '@/core/stt/tokenKeeper';

/** How many tokens the fake server has given. */
let given = 0;

/**
 * A keeper with a fake server whose tokens live 60 s.
 *
 * @param fail Makes a request fail (given the request's number).
 * @returns The keeper and the fake.
 */
function setup(fail: (request: number) => boolean = () => false) {
  let requests = 0;
  const fetchToken = vi.fn(async (): Promise<FetchedSttToken> => {
    requests += 1;
    if (fail(requests)) throw new SttTokenError('network', 'no');
    given += 1;
    return {
      token: `token-${given}`,
      expiresIn: 60,
      host: 'api.eu.deepgram.com',
      models: { them: 'flux-general-en', you: 'nova-3' },
    };
  });
  return { keeper: createTokenKeeper({ fetchToken }), fetchToken };
}

beforeEach(() => {
  given = 0;
  vi.useFakeTimers({ now: 1_700_000_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createTokenKeeper (ADR-0160)', () => {
  it('fetches at start, so Connect gets the token without asking again', async () => {
    const { keeper, fetchToken } = setup();
    keeper.start();
    await vi.advanceTimersByTimeAsync(5_000);
    const token = await keeper.get();
    expect(token.token).toBe('token-1');
    // Its real age goes with it.
    expect(Date.now() - token.fetchedAt!).toBe(5_000);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    keeper.stop();
  });

  it('refreshes before the token ends, and never hands out one about to end', async () => {
    const { keeper, fetchToken } = setup();
    keeper.start();
    await vi.advanceTimersByTimeAsync(60_000 - REFRESH_BEFORE_MS + 100);
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect((await keeper.get()).token).toBe('token-2');
    keeper.stop();
    // Nothing refreshes it now; once too little is left a new one is fetched.
    await vi.advanceTimersByTimeAsync(60_000 - MIN_LEFT_MS + 1_000);
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect((await keeper.get()).token).toBe('token-3');
  });

  it('stops refreshing at stop() and after KEEP_MS', async () => {
    const { keeper, fetchToken } = setup();
    keeper.start();
    await vi.advanceTimersByTimeAsync(KEEP_MS + 120_000);
    const during = fetchToken.mock.calls.length;
    // About one each 40 s for ten minutes, then none.
    expect(during).toBeLessThanOrEqual(KEEP_MS / (60_000 - REFRESH_BEFORE_MS) + 1);
    await vi.advanceTimersByTimeAsync(KEEP_MS);
    expect(fetchToken.mock.calls.length).toBe(during);
    const other = setup();
    other.keeper.start();
    await vi.advanceTimersByTimeAsync(0);
    other.keeper.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(other.fetchToken).toHaveBeenCalledTimes(1);
  });

  it('joins a fetch under way, and Connect fetches its own after a failed one', async () => {
    const { keeper, fetchToken } = setup((request) => request === 1);
    keeper.start();
    const joined = keeper.get();
    await expect(joined).rejects.toBeInstanceOf(SttTokenError);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    expect((await keeper.get()).token).toBe('token-1');
    keeper.stop();
  });

  it('tries again by itself after a failure while the card is open', async () => {
    const { keeper, fetchToken } = setup((request) => request === 1);
    keeper.start();
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS + 100);
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect((await keeper.get()).token).toBe('token-1');
    expect(fetchToken).toHaveBeenCalledTimes(2);
    keeper.stop();
  });
});
