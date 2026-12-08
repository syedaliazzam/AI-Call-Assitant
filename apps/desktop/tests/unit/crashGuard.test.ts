/**
 * Tests for apps/desktop/src/crashGuard.ts (ADR-0185, P-05): main-process errors are logged by name and code
 * only, with no dialog; a crashed page is reloaded with growing waits and at most three times in ten minutes,
 * except after a clean exit or while quitting; a failed load of a Kite page is loaded again (not frames, not a
 * replaced load, not another site); a live call window that crashes is logged as a dropped call and handed to
 * main.ts instead of being reloaded; every step is a log line without addresses.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_RELOADS,
  RELOAD_DELAYS_MS,
  RELOAD_WINDOW_MS,
  createPageRecovery,
  createReloadBudget,
  errorCodeFields,
  installProcessGuards,
  loadFailureWorthRetry,
  pageKind,
  type PageRecoveryDeps,
  type RecoverableContents,
} from '../../src/crashGuard';

const ORIGIN = 'https://kite.example';

/**
 * A fake web contents.
 *
 * @param id  Its id.
 * @param url Its address.
 * @returns The fake.
 */
function contents(id: number, url = `${ORIGIN}/home`) {
  return {
    id,
    getURL: () => url,
    isDestroyed: vi.fn(() => false),
    reload: vi.fn(),
    loadURL: vi.fn(() => Promise.resolve()),
  } satisfies RecoverableContents;
}

/**
 * The recovery with fakes: scheduled reloads wait in a list until run.
 *
 * @param overrides Replacements.
 * @returns The recovery, the log lines, the scheduled runs and the clock.
 */
function setup(overrides: Partial<PageRecoveryDeps> = {}) {
  const lines: [string, Record<string, unknown> | undefined][] = [];
  const scheduled: { run: () => void; ms: number }[] = [];
  let clock = 1_000_000;
  const deps: PageRecoveryDeps = {
    log: (event, fields) => void lines.push([event, fields]),
    isQuitting: () => false,
    isLiveCallWindow: () => false,
    onCallDropped: vi.fn(),
    allowedOrigin: ORIGIN,
    schedule: (run, ms) => void scheduled.push({ run, ms }),
    now: () => clock,
    ...overrides,
  };
  return {
    recovery: createPageRecovery(deps),
    deps,
    lines,
    scheduled,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe('installProcessGuards', () => {
  it('logs uncaught exceptions and unhandled rejections by name and code, nothing else', () => {
    const listeners = new Map<string, (error: unknown) => void>();
    const log = vi.fn();
    installProcessGuards({ on: (event, listener) => listeners.set(event, listener) }, log);
    const error = Object.assign(new Error('C:\\Users\\someone\\secret path'), { code: 'EPERM' });
    listeners.get('uncaughtException')!(error);
    listeners.get('unhandledRejection')!(new TypeError('words'));
    listeners.get('unhandledRejection')!('a string reason');
    expect(log.mock.calls).toEqual([
      ['main-uncaught-exception', { name: 'Error', code: 'EPERM' }],
      ['main-unhandled-rejection', { name: 'TypeError', code: null }],
      ['main-unhandled-rejection', { name: 'string', code: null }],
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret');
  });

  it('errorCodeFields keeps numeric codes as text', () => {
    expect(errorCodeFields(Object.assign(new Error('x'), { code: -105 }))).toEqual({
      name: 'Error',
      code: '-105',
    });
  });
});

describe('createReloadBudget', () => {
  it('waits longer each time, at most MAX_RELOADS in the window, per window', () => {
    const budget = createReloadBudget();
    expect(budget.next(1, 0)).toEqual({ delayMs: RELOAD_DELAYS_MS[0], attempt: 1 });
    expect(budget.next(1, 10)).toEqual({ delayMs: RELOAD_DELAYS_MS[1], attempt: 2 });
    expect(budget.next(1, 20)).toEqual({ delayMs: RELOAD_DELAYS_MS[2], attempt: 3 });
    expect(budget.next(1, 30)).toBeNull();
    // Another window has its own count.
    expect(budget.next(2, 30)?.attempt).toBe(1);
    // Once the window has passed for every earlier reload, the count starts again.
    expect(budget.next(1, RELOAD_WINDOW_MS + 21)).toEqual({
      delayMs: RELOAD_DELAYS_MS[0],
      attempt: 1,
    });
    expect(MAX_RELOADS).toBe(3);
  });
});

describe('createPageRecovery: a crashed page', () => {
  it('reloads after a wait, logging each step with the page kind only', () => {
    const { recovery, lines, scheduled } = setup();
    const page = contents(1, `${ORIGIN}/sessions/1234/desktop?x=secret`);
    recovery.pageGone(page, { reason: 'crashed', exitCode: 5 });
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.ms).toBe(RELOAD_DELAYS_MS[0]);
    expect(page.reload).not.toHaveBeenCalled();
    scheduled[0]!.run();
    expect(page.reload).toHaveBeenCalledTimes(1);
    expect(lines).toEqual([
      ['page-gone', { page: 'sessions', reason: 'crashed', exitCode: 5 }],
      ['page-reload-scheduled', { page: 'sessions', cause: 'page-gone', attempt: 1, inMs: 1_000 }],
      ['page-reload', { page: 'sessions', cause: 'page-gone', attempt: 1 }],
    ]);
    expect(JSON.stringify(lines)).not.toContain('secret');
  });

  it('gives up after three reloads in ten minutes, and says so', () => {
    const { recovery, lines, scheduled } = setup();
    const page = contents(1);
    for (let i = 0; i < 4; i += 1) recovery.pageGone(page, { reason: 'oom', exitCode: 1 });
    expect(scheduled.map((s) => s.ms)).toEqual([...RELOAD_DELAYS_MS]);
    expect(lines.at(-1)).toEqual([
      'page-reload-gave-up',
      { page: 'home', cause: 'page-gone', attempts: 3 },
    ]);
  });

  it('does not reload after a clean exit, while quitting, or a destroyed window', () => {
    const quitting = setup({ isQuitting: () => true });
    quitting.recovery.pageGone(contents(1), { reason: 'crashed', exitCode: 1 });
    expect(quitting.scheduled).toHaveLength(0);

    const clean = setup();
    clean.recovery.pageGone(contents(1), { reason: 'clean-exit', exitCode: 0 });
    expect(clean.scheduled).toHaveLength(0);
    expect(clean.lines).toEqual([
      ['page-gone', { page: 'home', reason: 'clean-exit', exitCode: 0 }],
    ]);

    const late = setup();
    const page = contents(1);
    late.recovery.pageGone(page, { reason: 'crashed', exitCode: 1 });
    page.isDestroyed.mockReturnValue(true);
    late.scheduled[0]!.run();
    expect(page.reload).not.toHaveBeenCalled();
  });

  it('a live call window: logs the dropped call and hands it to main.ts, never reloads it', () => {
    const { recovery, lines, scheduled, deps } = setup({ isLiveCallWindow: () => true });
    const page = contents(7, `${ORIGIN}/live/abc`);
    recovery.pageGone(page, { reason: 'crashed', exitCode: 3 });
    expect(lines).toEqual([
      ['page-gone', { page: 'live', reason: 'crashed', exitCode: 3 }],
      ['call-dropped', { cause: 'page-gone', reason: 'crashed' }],
    ]);
    expect(deps.onCallDropped).toHaveBeenCalledWith(page);
    expect(scheduled).toHaveLength(0);
    expect(page.reload).not.toHaveBeenCalled();
  });
});

describe('createPageRecovery: a failed load', () => {
  it('loads a Kite page again after a wait', () => {
    const { recovery, lines, scheduled } = setup();
    const page = contents(1);
    recovery.loadFailed(page, -106, `${ORIGIN}/home?session=s`, true);
    scheduled[0]!.run();
    expect(page.loadURL).toHaveBeenCalledWith(`${ORIGIN}/home?session=s`);
    expect(lines[0]).toEqual(['page-load-failed', { page: 'home', errorCode: -106 }]);
  });

  it('ignores frames and replaced loads; never loads another site', () => {
    const { recovery, lines, scheduled } = setup();
    recovery.loadFailed(contents(1), -106, `${ORIGIN}/home`, false);
    recovery.loadFailed(contents(1), -3, `${ORIGIN}/home`, true);
    expect(lines).toEqual([]);
    recovery.loadFailed(contents(1), -105, 'https://elsewhere.example/', true);
    expect(scheduled).toHaveLength(0);
    expect(lines.at(-1)).toEqual([
      'page-reload-skipped',
      { page: 'root', cause: 'load-failed', why: 'not-kite' },
    ]);
  });

  it('a live call window that fails to load writes a call-dropped line', () => {
    const { recovery, lines } = setup({ isLiveCallWindow: () => true });
    recovery.loadFailed(contents(1, `${ORIGIN}/live/a`), -2, `${ORIGIN}/live/a`, true);
    expect(lines).toContainEqual(['call-dropped', { cause: 'load-failed', errorCode: -2 }]);
  });

  it('loadFailureWorthRetry and pageKind', () => {
    expect(loadFailureWorthRetry(-105, true)).toBe(true);
    expect(loadFailureWorthRetry(-3, true)).toBe(false);
    expect(loadFailureWorthRetry(-105, false)).toBe(false);
    expect(pageKind('https://kite.example/')).toBe('root');
    expect(pageKind('not a url')).toBe('other');
  });
});
