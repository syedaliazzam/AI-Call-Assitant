/**
 * Tests freshSession() in apps/web/src/features/live/useCompass.ts (ADR-0175): Connect reads the session's plan as saved
 * now (after a pull from the account), not the copy the call page loaded when it opened; it never waits long for the
 * pull, and keeps the loaded copy when nothing newer can be read. Invented content only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@/core/storage/types';

const pull = vi.fn<() => Promise<void>>();
const read = vi.fn<(id: string) => Promise<Session | undefined>>();

vi.mock('@/core/sync/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/sync/client')>()),
  pullAccountSync: () => pull(),
}));
vi.mock('@/core/storage/sessions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/storage/sessions')>()),
  getSession: (id: string) => read(id),
}));

const { freshSession } = await import('@/features/live/useCompass');

/** The copy the page loaded: no plan yet. */
const LOADED = { id: 's1', compass: { enabled: true, goals: [] } } as unknown as Session;
/** The copy saved since: a confirmed plan. */
const SAVED = {
  id: 's1',
  compass: { enabled: true, goals: [{ id: 'budget' }], plan: { confirmed: true } },
} as unknown as Session;

beforeEach(() => {
  vi.useFakeTimers();
  pull.mockReset();
  read.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('freshSession', () => {
  it('pulls from the account, then reads the copy saved now', async () => {
    pull.mockResolvedValue(undefined);
    read.mockResolvedValue(SAVED);
    await expect(freshSession('s1', LOADED)).resolves.toBe(SAVED);
    expect(pull).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith('s1');
  });

  it('does not wait long for a slow pull', async () => {
    pull.mockReturnValue(new Promise<void>(() => undefined));
    read.mockResolvedValue(SAVED);
    const result = freshSession('s1', LOADED, 2_500);
    await vi.advanceTimersByTimeAsync(2_500);
    await expect(result).resolves.toBe(SAVED);
  });

  it('keeps the loaded copy when the pull fails and nothing can be read', async () => {
    pull.mockRejectedValue(new Error('offline'));
    read.mockResolvedValue(undefined);
    await expect(freshSession('s1', LOADED)).resolves.toBe(LOADED);
  });
});
