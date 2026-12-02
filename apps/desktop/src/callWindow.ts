/**
 * File: apps/desktop/src/callWindow.ts
 * Purpose: ADR-0160: the call window opened ahead of Connect. While the home panel shows a session's Connect card,
 *          main.ts opens that session's live page in a window that is not shown yet, so the page, the on-device
 *          speech model and the Deepgram token are ready at the Connect click. This keeps at most one such window,
 *          hands it over once (take), and destroys it when the card is left, when another session is chosen, and
 *          after PREPARED_KEEP_MS (it holds a loaded speech model). It captures nothing and holds no shortcuts.
 * Used by: src/main.ts; tests/unit/callWindow.test.ts
 * Depends on: nothing (the window is passed in; timers are injectable)
 * Architecture: docs/decisions/ADR-0160-capture-from-the-connect-click.md
 */

/** A window opened ahead is closed after this long without a Connect, ms. */
export const PREPARED_KEEP_MS = 15 * 60_000;

/**
 * The query that tells the live page it was opened ahead: what costs money (the prompt-cache warm-up, the documents
 * summary) then waits for the Connect click (apps/web/src/features/live/LiveSession.tsx).
 */
export const PREPARE_QUERY = 'prepare=1';

/**
 * The page a window opened ahead loads.
 *
 * @param sessionId The session, already checked to be a UUID.
 * @returns The path.
 * Called from: main.ts prepareCallWindow(); tests
 */
export function preparedPage(sessionId: string): string {
  return `/live/${sessionId}?${PREPARE_QUERY}`;
}

/**
 * Whether two addresses are the same page, whatever their query (a window opened ahead has PREPARE_QUERY).
 *
 * @param a One address.
 * @param b The other.
 * @returns True for the same origin and path.
 * Called from: main.ts openCallWindow(); tests
 */
export function samePage(a: string, b: string): boolean {
  try {
    const one = new URL(a);
    const other = new URL(b);
    return one.origin === other.origin && one.pathname === other.pathname;
  } catch {
    return false;
  }
}

/** The part of a window used here. */
export interface PreparedWindow {
  /** Whether it is gone. */
  isDestroyed(): boolean;
  /** Closes it at once. */
  destroy(): void;
}

/** Keeps the window opened ahead. */
export interface CallWindowPreparer<W extends PreparedWindow> {
  /**
   * Opens a session's window ahead, unless it already is. Another session's window is destroyed first.
   *
   * @param sessionId The session.
   * @param open      Creates the window.
   */
  prepare(sessionId: string, open: () => W): void;
  /**
   * Hands over the window opened ahead for a session (once); one for another session is destroyed.
   *
   * @param sessionId The session Connect was clicked for.
   * @returns The window, or null.
   */
  take(sessionId: string): W | null;
  /** Destroys the window opened ahead, if any. */
  release(): void;
}

/** Timers (tests pass fakes). */
export interface PreparerTimers {
  /** Starts a timer. */
  setTimeout: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  /** Stops it. */
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => void;
}

/**
 * Creates the keeper of the window opened ahead.
 *
 * @param timers Timers (tests only).
 * @returns The keeper.
 * Called from: main.ts; tests
 */
export function createCallWindowPreparer<W extends PreparedWindow>(
  timers: PreparerTimers = {
    setTimeout: (run, ms) => setTimeout(run, ms),
    clearTimeout: (timer) => clearTimeout(timer),
  },
): CallWindowPreparer<W> {
  let held: { sessionId: string; window: W; timer: ReturnType<typeof setTimeout> } | null = null;

  /**
   * Lets go of the window without destroying it.
   *
   * @returns The window, or null when there is none (or it is gone).
   */
  const drop = (): W | null => {
    if (!held) return null;
    const { window, timer } = held;
    held = null;
    timers.clearTimeout(timer);
    return window.isDestroyed() ? null : window;
  };

  return {
    prepare(sessionId, open) {
      if (held && held.sessionId === sessionId && !held.window.isDestroyed()) return;
      drop()?.destroy();
      const window = open();
      const timer = timers.setTimeout(() => drop()?.destroy(), PREPARED_KEEP_MS);
      // Never keeps the app running by itself.
      (timer as { unref?: () => void }).unref?.();
      held = { sessionId, window, timer };
    },
    take(sessionId) {
      const wanted = held?.sessionId === sessionId;
      const window = drop();
      if (wanted) return window;
      window?.destroy();
      return null;
    },
    release() {
      drop()?.destroy();
    },
  };
}
