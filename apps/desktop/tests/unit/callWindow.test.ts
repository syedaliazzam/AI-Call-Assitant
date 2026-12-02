/**
 * Tests for apps/desktop/src/callWindow.ts (ADR-0160): at most one call window is opened ahead of Connect; it is handed
 * over once, for its own session only; leaving the card, choosing another session and waiting too long destroy it.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createCallWindowPreparer,
  preparedPage,
  samePage,
  PREPARED_KEEP_MS,
} from '../../src/callWindow';

/**
 * A fake window.
 *
 * @returns The window.
 */
function fakeWindow() {
  let gone = false;
  return {
    isDestroyed: () => gone,
    destroy: vi.fn(() => {
      gone = true;
    }),
  };
}

describe('createCallWindowPreparer (ADR-0160)', () => {
  it('opens one window per session and hands it over once', () => {
    const preparer = createCallWindowPreparer<ReturnType<typeof fakeWindow>>();
    const window = fakeWindow();
    const open = vi.fn(() => window);
    preparer.prepare('s1', open);
    preparer.prepare('s1', open);
    expect(open).toHaveBeenCalledTimes(1);
    expect(preparer.take('s1')).toBe(window);
    expect(preparer.take('s1')).toBeNull();
    preparer.release();
    expect(window.destroy).not.toHaveBeenCalled();
  });

  it('destroys it when another session is chosen or connected, and when the card is left', () => {
    const preparer = createCallWindowPreparer<ReturnType<typeof fakeWindow>>();
    const [one, two, three] = [fakeWindow(), fakeWindow(), fakeWindow()];
    preparer.prepare('s1', () => one!);
    preparer.prepare('s2', () => two!);
    expect(one!.destroy).toHaveBeenCalled();
    expect(preparer.take('s3')).toBeNull();
    expect(two!.destroy).toHaveBeenCalled();
    preparer.prepare('s3', () => three!);
    preparer.release();
    expect(three!.destroy).toHaveBeenCalled();
    expect(preparer.take('s3')).toBeNull();
  });

  it('never hands over a window that is gone, and opens a new one instead', () => {
    const preparer = createCallWindowPreparer<ReturnType<typeof fakeWindow>>();
    const gone = fakeWindow();
    preparer.prepare('s1', () => gone);
    gone.destroy();
    const open = vi.fn(fakeWindow);
    preparer.prepare('s1', open);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('closes it after PREPARED_KEEP_MS without a Connect', () => {
    vi.useFakeTimers();
    const preparer = createCallWindowPreparer<ReturnType<typeof fakeWindow>>();
    const window = fakeWindow();
    preparer.prepare('s1', () => window);
    vi.advanceTimersByTime(PREPARED_KEEP_MS);
    expect(window.destroy).toHaveBeenCalled();
    vi.useRealTimers();
  });
});

describe('the page opened ahead', () => {
  it('is the same page as the one Connect asks for, whatever the query', () => {
    const base = 'https://kite.test';
    expect(preparedPage('s1')).toBe('/live/s1?prepare=1');
    expect(samePage(`${base}${preparedPage('s1')}`, `${base}/live/s1`)).toBe(true);
    expect(samePage(`${base}/live/s2`, `${base}/live/s1`)).toBe(false);
    expect(samePage('', `${base}/live/s1`)).toBe(false);
  });
});
