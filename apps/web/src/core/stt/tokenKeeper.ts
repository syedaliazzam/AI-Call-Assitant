/**
 * File: apps/web/src/core/stt/tokenKeeper.ts
 * Purpose: ADR-0160: keeps a fresh Deepgram token ready while a session's call page is open before Connect, so
 *          Connect does not wait for the server (0.9–2.4 s, once 8 s on a slow moment). The token lives 60 s: it is
 *          fetched again REFRESH_BEFORE_MS before it ends, for at most KEEP_MS (a page left open for hours stops
 *          asking; Connect then fetches one). get() never hands out a token with less than MIN_LEFT_MS left. The
 *          token stays in this page's memory only; it is never stored or logged.
 * Used by: src/features/live/LivePage.tsx; tests/unit/core/stt/tokenKeeper.test.ts
 * Depends on: src/core/stt/sttToken.ts
 * Architecture: docs/decisions/ADR-0160-capture-from-the-connect-click.md; ADR-0076 (tokens)
 */
import { fetchSttToken, type FetchedSttToken } from './sttToken';

/** A kept token is fetched again this long before it ends, ms. */
export const REFRESH_BEFORE_MS = 20_000;

/** A token with less than this left is never handed out (the sockets' handshakes need a few seconds), ms. */
export const MIN_LEFT_MS = 15_000;

/** How long the kept token is refreshed for after start(), ms. */
export const KEEP_MS = 10 * 60_000;

/** After a failed fetch, how long until the next try while keeping, ms. */
export const RETRY_AFTER_MS = 10_000;

/** What the keeper uses (tests pass fakes). */
export interface TokenKeeperDeps {
  /** Asks the server for a token. */
  fetchToken: () => Promise<FetchedSttToken>;
  /** Unix ms. */
  now: () => number;
  /** Starts a timer. */
  setTimeout: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  /** Stops it. */
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => void;
}

/** A keeper of one page's token. */
export interface TokenKeeper {
  /** Fetches a token now (if none is fresh) and keeps it fresh until stop(), at most KEEP_MS. */
  start(): void;
  /** Stops refreshing (a call runs, or the page closes). A token still fresh may be used by get(). */
  stop(): void;
  /**
   * The kept token, or a new one when none is fresh enough.
   *
   * @returns The token, with when it was fetched.
   * @throws SttTokenError when it had to be fetched and that failed.
   */
  get(): Promise<FetchedSttToken>;
}

/**
 * Creates a keeper. Nothing is fetched until start() or get().
 *
 * @param given Replacements for the real fetch, clock and timers (tests).
 * @returns The keeper.
 * Called from: LivePage.tsx; tests
 */
export function createTokenKeeper(given: Partial<TokenKeeperDeps> = {}): TokenKeeper {
  const deps: TokenKeeperDeps = {
    fetchToken: () => fetchSttToken(),
    now: () => Date.now(),
    setTimeout: (run, ms) => setTimeout(run, ms),
    clearTimeout: (timer) => clearTimeout(timer),
    ...given,
  };
  let kept: { reply: FetchedSttToken; endsAt: number } | null = null;
  let running: Promise<FetchedSttToken> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let keepUntil: number | null = null;

  /**
   * Fetches a token (joining a fetch under way) and remembers it.
   *
   * @returns The token.
   */
  const load = (): Promise<FetchedSttToken> => {
    if (running) return running;
    const askedAt = deps.now();
    const request = deps
      .fetchToken()
      .then((reply) => {
        // Counted from before the request: the token cannot be older than that.
        const fetched = { ...reply, fetchedAt: askedAt };
        kept = { reply: fetched, endsAt: askedAt + reply.expiresIn * 1000 };
        return fetched;
      })
      .finally(() => {
        running = null;
      });
    running = request;
    return request;
  };

  /** Stops the refresh timer. */
  const clearTimer = () => {
    if (timer !== null) deps.clearTimeout(timer);
    timer = null;
  };

  /**
   * Plans the next refresh.
   *
   * @param ms From now.
   */
  const plan = (ms: number) => {
    clearTimer();
    if (keepUntil === null || deps.now() + ms > keepUntil) return;
    timer = deps.setTimeout(refresh, Math.max(0, ms));
  };

  /** Fetches a token and plans the next one. Never throws: Connect fetches its own after a failure. */
  function refresh(): void {
    timer = null;
    load().then(
      () => {
        // At least a second, so a token that is already short never makes a tight loop.
        if (kept) plan(Math.max(1_000, kept.endsAt - REFRESH_BEFORE_MS - deps.now()));
      },
      () => plan(RETRY_AFTER_MS),
    );
  }

  return {
    start() {
      if (keepUntil !== null) return;
      keepUntil = deps.now() + KEEP_MS;
      const left = kept ? kept.endsAt - deps.now() : 0;
      if (left > REFRESH_BEFORE_MS) plan(left - REFRESH_BEFORE_MS);
      else refresh();
    },
    stop() {
      keepUntil = null;
      clearTimer();
    },
    get() {
      if (kept && kept.endsAt - deps.now() >= MIN_LEFT_MS) return Promise.resolve(kept.reply);
      return load();
    },
  };
}
