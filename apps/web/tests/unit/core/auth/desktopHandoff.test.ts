/**
 * Tests for apps/web/src/core/auth/desktopHandoff.ts (ADR-0184): the session is pushed to the account
 * before the link code is asked for, and the request waits for that push; "not found" gets exactly one
 * retry after a short wait (with another push); other problems are returned at once; a stuck push does
 * not block the request; clickStillActive() reads the browser's user activation.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  FLUSH_LIMIT_MS,
  NOT_FOUND_RETRY_MS,
  clickStillActive,
  prepareSessionLink,
  type HandoffDeps,
} from '@/core/auth/desktopHandoff';
import type { LinkCodeResult } from '@/core/auth/desktopLink';

/** A code (invented). */
const LINK = { code: 'c'.repeat(43), expiresAt: 1_000_000 };

/**
 * Fake dependencies recording the order of calls. The flush limit's wait never ends (so a flush
 * always wins the race unless the test holds it); other waits end at once.
 *
 * @param answers What each request returns, in order.
 * @param flush   The flush (default: ends at once).
 * @returns The dependencies and the call log.
 */
function fakeDeps(answers: LinkCodeResult[], flush?: () => Promise<void>) {
  const log: string[] = [];
  const deps: HandoffDeps = {
    flush: vi.fn(async () => {
      log.push('flush');
      await flush?.();
      log.push('flushed');
    }),
    request: vi.fn(async (): Promise<LinkCodeResult> => {
      log.push('request');
      return answers.shift() ?? { ok: false, problem: 'failed' };
    }),
    wait: vi.fn((ms: number) => {
      if (ms === FLUSH_LIMIT_MS) return new Promise<void>(() => undefined);
      log.push(`wait ${ms}`);
      return Promise.resolve();
    }),
  };
  return { deps, log };
}

describe('prepareSessionLink', () => {
  it('pushes first and asks only once the push has finished', async () => {
    let release = () => undefined as void;
    const held = new Promise<void>((done) => {
      release = done;
    });
    const { deps, log } = fakeDeps([{ ok: true, link: LINK }], () => held);
    const pending = prepareSessionLink('s1', deps);
    await Promise.resolve();
    expect(log).toEqual(['flush']);
    release();
    await expect(pending).resolves.toEqual({ ok: true, link: LINK });
    expect(log).toEqual(['flush', 'flushed', 'request']);
    expect(deps.request).toHaveBeenCalledWith('s1');
  });

  it('retries once on not_found: wait, push again, ask again', async () => {
    const { deps, log } = fakeDeps([
      { ok: false, problem: 'not_found' },
      { ok: true, link: LINK },
    ]);
    await expect(prepareSessionLink('s1', deps)).resolves.toEqual({ ok: true, link: LINK });
    expect(log).toEqual([
      'flush',
      'flushed',
      'request',
      `wait ${NOT_FOUND_RETRY_MS}`,
      'flush',
      'flushed',
      'request',
    ]);
  });

  it('gives up after the one retry', async () => {
    const { deps } = fakeDeps([
      { ok: false, problem: 'not_found' },
      { ok: false, problem: 'not_found' },
      { ok: true, link: LINK },
    ]);
    await expect(prepareSessionLink('s1', deps)).resolves.toEqual({
      ok: false,
      problem: 'not_found',
    });
    expect(deps.request).toHaveBeenCalledTimes(2);
  });

  it.each(['too_many', 'signed_out', 'offline', 'failed'] as const)(
    'does not retry %s',
    async (problem) => {
      const { deps } = fakeDeps([{ ok: false, problem }]);
      await expect(prepareSessionLink('s1', deps)).resolves.toEqual({ ok: false, problem });
      expect(deps.request).toHaveBeenCalledTimes(1);
    },
  );

  it('asks anyway when the push takes longer than the limit', async () => {
    const { deps } = fakeDeps([{ ok: true, link: LINK }], () => new Promise(() => undefined));
    // The limit's wait ends at once here.
    deps.wait = vi.fn(() => Promise.resolve());
    await expect(prepareSessionLink('s1', deps)).resolves.toEqual({ ok: true, link: LINK });
  });

  it('asks anyway when the push fails', async () => {
    const { deps } = fakeDeps([{ ok: true, link: LINK }], () => Promise.reject(new Error('x')));
    await expect(prepareSessionLink('s1', deps)).resolves.toEqual({ ok: true, link: LINK });
  });
});

describe('clickStillActive', () => {
  it('is true only while the browser reports an active click', () => {
    expect(clickStillActive({ userActivation: { isActive: true } })).toBe(true);
    expect(clickStillActive({ userActivation: { isActive: false } })).toBe(false);
    expect(clickStillActive({})).toBe(false);
    expect(clickStillActive(undefined)).toBe(false);
  });
});
