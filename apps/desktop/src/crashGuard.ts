/**
 * File: apps/desktop/src/crashGuard.ts
 * Purpose: ADR-0185 (P-05): what the desktop app does when something crashes, so it recovers by itself and
 *          the shell log (src/shellLog.ts) says what happened:
 *          - the main process: an uncaught exception or an unhandled promise rejection is written to the log
 *            (error name and code only) and shows NO dialog (Electron's default is a message box, which a shared
 *            screen would show);
 *          - a window's page: when its renderer process is gone (unless it exited cleanly) or its page failed to
 *            load, the page is loaded again after a wait that grows (RELOAD_DELAYS_MS), at most MAX_RELOADS times
 *            in RELOAD_WINDOW_MS per window; every step is a log line;
 *          - the window running a live call: its renderer being gone means the call has already dropped. It is
 *            not reloaded behind the user's back: a 'call-dropped' line is written and main.ts closes the window
 *            (the same path as closing it, which ends the call for Drive and brings the panel back to reconnect).
 *          Codes, counts, page kinds and times only: never addresses, ids, messages or call content.
 * Used by: src/main.ts
 * Depends on: electron (types only)
 * Architecture: docs/decisions/ADR-0185-desktop-crash-recovery-and-update-controls.md; ADR-0149 (shell log)
 */
import type { WebContents } from 'electron';

/** The waits before reload 1, 2 and 3 of a window in RELOAD_WINDOW_MS, ms. */
export const RELOAD_DELAYS_MS = [1_000, 5_000, 15_000] as const;

/** The most reloads of one window in RELOAD_WINDOW_MS; after that the page is left as it is. */
export const MAX_RELOADS = RELOAD_DELAYS_MS.length;

/** The span the reloads are counted over, ms (10 minutes). A page that keeps crashing is not reloaded forever. */
export const RELOAD_WINDOW_MS = 10 * 60 * 1000;

/** Chromium's ERR_ABORTED: a load replaced by another one (a navigation, a redirect): not a failure. */
const ERR_ABORTED = -3;

/** The shell log's write function (ShellLog.log). */
export type CrashLog = (
  event: string,
  fields?: Record<string, string | number | boolean | null>,
) => void;

/**
 * Which page a window shows, by the first part of its path only ('live', 'compact', 'home'…): never an id or a
 * full address.
 *
 * @param url The window's address.
 * @returns The page's kind, or 'other'.
 * Called from: main.ts (hang events), createPageRecovery(); tests
 */
export function pageKind(url: string): string {
  try {
    return new URL(url).pathname.split('/')[1] || 'root';
  } catch {
    return 'other';
  }
}

/**
 * The name and code of an error, for the log. Never the message or the stack: they can hold paths and words.
 *
 * @param error What was thrown or rejected.
 * @returns Its name and code (null when it has none).
 * Called from: installProcessGuards(); tests
 */
export function errorCodeFields(error: unknown): { name: string; code: string | null } {
  if (!(error instanceof Error)) return { name: typeof error, code: null };
  const code = (error as Error & { code?: unknown }).code;
  return {
    name: error.name.slice(0, 64),
    code: typeof code === 'string' || typeof code === 'number' ? String(code).slice(0, 64) : null,
  };
}

/** The process events installProcessGuards() listens to (Node's process; a fake in tests). */
export interface ProcessEvents {
  /**
   * Adds a listener.
   * @param event    'uncaughtException' or 'unhandledRejection'.
   * @param listener The listener.
   */
  on(
    event: 'uncaughtException' | 'unhandledRejection',
    listener: (error: unknown) => void,
  ): unknown;
}

/**
 * Writes the main process's uncaught exceptions and unhandled rejections to the log, with no dialog. With a
 * listener, Node and Electron no longer show the "A JavaScript error occurred in the main process" box.
 *
 * @param proc The process (process in the app).
 * @param log  Where to write.
 * Called from: start() in main.ts (first thing); tests
 */
export function installProcessGuards(proc: ProcessEvents, log: CrashLog): void {
  proc.on('uncaughtException', (error) => log('main-uncaught-exception', errorCodeFields(error)));
  proc.on('unhandledRejection', (reason) =>
    log('main-unhandled-rejection', errorCodeFields(reason)),
  );
}

/**
 * Whether a failed load is worth loading again: the window's own page (not a frame inside it), and not a load
 * that was simply replaced by another one.
 *
 * @param errorCode   Chromium's error code (negative).
 * @param isMainFrame True for the window's page.
 * @returns True to load it again.
 * Called from: createPageRecovery(); tests
 */
export function loadFailureWorthRetry(errorCode: number, isMainFrame: boolean): boolean {
  return isMainFrame && errorCode !== ERR_ABORTED && errorCode !== 0;
}

/**
 * Counts reloads per window and says how long to wait before the next one.
 *
 * @returns next(): the wait before the next reload of a window, or null once it has had MAX_RELOADS in
 *          RELOAD_WINDOW_MS; and the attempt's number.
 * Called from: createPageRecovery(); tests
 */
export function createReloadBudget(): {
  /**
   * The next reload of a window.
   * @param id  The window's web contents id.
   * @param now The clock, ms.
   * @returns The wait and the attempt (1 to MAX_RELOADS), or null when the budget is used up.
   */
  next(id: number, now: number): { delayMs: number; attempt: number } | null;
} {
  const times = new Map<number, number[]>();
  return {
    next(id, now) {
      const recent = (times.get(id) ?? []).filter((at) => now - at < RELOAD_WINDOW_MS);
      if (recent.length >= MAX_RELOADS) {
        times.set(id, recent);
        return null;
      }
      recent.push(now);
      times.set(id, recent);
      return { delayMs: RELOAD_DELAYS_MS[recent.length - 1]!, attempt: recent.length };
    },
  };
}

/** The part of a web contents the recovery uses (Electron's WebContents; fakes in tests). */
export type RecoverableContents = Pick<
  WebContents,
  'id' | 'getURL' | 'isDestroyed' | 'reload' | 'loadURL'
>;

/** What createPageRecovery() needs from main.ts. */
export interface PageRecoveryDeps {
  /** The shell log. */
  log: CrashLog;
  /** True while the app is quitting (nothing is reloaded then). */
  isQuitting: () => boolean;
  /** True when this is the window running a live call. */
  isLiveCallWindow: (contents: RecoverableContents) => boolean;
  /**
   * The live call's page is gone: main.ts closes its window (ending the call as a close does). Called after
   * the 'call-dropped' line is written.
   */
  onCallDropped: (contents: RecoverableContents) => void;
  /** The Kite origin: a failed load is retried only for an address there. */
  allowedOrigin: string;
  /** Runs a function after a wait (setTimeout in the app). */
  schedule: (run: () => void, ms: number) => void;
  /** The clock, ms. */
  now: () => number;
}

/** The recovery's two entry points, for Electron's events. */
export interface PageRecovery {
  /**
   * A window's renderer process is gone (app 'render-process-gone').
   * @param contents The window's web contents.
   * @param details  Electron's reason and exit code.
   */
  pageGone(contents: RecoverableContents, details: { reason: string; exitCode: number }): void;
  /**
   * A page failed to load (web contents 'did-fail-load').
   * @param contents    The window's web contents.
   * @param errorCode   Chromium's error code.
   * @param url         The address that failed (used only to load it again; never logged).
   * @param isMainFrame True for the window's page.
   */
  loadFailed(
    contents: RecoverableContents,
    errorCode: number,
    url: string,
    isMainFrame: boolean,
  ): void;
}

/**
 * Creates the page recovery (see the file header).
 *
 * @param deps See PageRecoveryDeps.
 * @returns The two entry points.
 * Called from: start() in main.ts; tests
 */
export function createPageRecovery(deps: PageRecoveryDeps): PageRecovery {
  const budget = createReloadBudget();

  /**
   * Schedules one reload, or logs that the budget is used up.
   *
   * @param contents The window.
   * @param page     Its page kind, for the log.
   * @param cause    'page-gone' or 'load-failed'.
   * @param reload   Loads the page again.
   */
  const scheduleReload = (
    contents: RecoverableContents,
    page: string,
    cause: string,
    reload: () => void,
  ) => {
    const next = budget.next(contents.id, deps.now());
    if (!next) {
      deps.log('page-reload-gave-up', { page, cause, attempts: MAX_RELOADS });
      return;
    }
    deps.log('page-reload-scheduled', { page, cause, attempt: next.attempt, inMs: next.delayMs });
    deps.schedule(() => {
      if (contents.isDestroyed() || deps.isQuitting()) return;
      deps.log('page-reload', { page, cause, attempt: next.attempt });
      reload();
    }, next.delayMs);
  };

  return {
    pageGone(contents, details) {
      const page = pageKind(contents.getURL());
      deps.log('page-gone', { page, reason: details.reason, exitCode: details.exitCode });
      if (details.reason === 'clean-exit' || deps.isQuitting() || contents.isDestroyed()) return;
      if (deps.isLiveCallWindow(contents)) {
        // The page that ran the call is gone, so the call already dropped. Say so, and let main.ts close the
        // window (the panel comes back for a new Connect) rather than reload a call page behind the user's back.
        deps.log('call-dropped', { cause: 'page-gone', reason: details.reason });
        deps.onCallDropped(contents);
        return;
      }
      scheduleReload(contents, page, 'page-gone', () => contents.reload());
    },
    loadFailed(contents, errorCode, url, isMainFrame) {
      if (!loadFailureWorthRetry(errorCode, isMainFrame)) return;
      const page = pageKind(url);
      deps.log('page-load-failed', { page, errorCode });
      if (deps.isQuitting() || contents.isDestroyed()) return;
      let sameOrigin = false;
      try {
        sameOrigin = new URL(url).origin === deps.allowedOrigin;
      } catch {
        sameOrigin = false;
      }
      if (!sameOrigin) {
        deps.log('page-reload-skipped', { page, cause: 'load-failed', why: 'not-kite' });
        return;
      }
      // A failed load of the call window means it was navigating, which ends its call anyway (main.ts
      // did-navigate); the line makes that visible in the log.
      if (deps.isLiveCallWindow(contents)) {
        deps.log('call-dropped', { cause: 'load-failed', errorCode });
      }
      // A load that fails again rejects: it is reported by did-fail-load, not as an unhandled rejection.
      scheduleReload(
        contents,
        page,
        'load-failed',
        () => void contents.loadURL(url).catch(() => undefined),
      );
    },
  };
}
