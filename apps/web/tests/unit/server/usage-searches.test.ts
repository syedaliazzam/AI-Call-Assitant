/**
 * Tests ADR-0188's web search counts in apps/web/src/server/usage.ts, with the database mocked: searchesToday()
 * reads the user's search_requests for the UTC day (0 without a row), and countSearches() adds to it in one
 * atomic insert that starts a new row with requests 0, so a search never counts toward the daily answer limit.
 */
import { describe, expect, it, vi } from 'vitest';

/** What the fake database was asked, and what it answers. */
const fake = vi.hoisted(() => ({
  /** The rows a select returns. */
  selected: [] as { searches: number }[],
  /** The values each insert carried. */
  inserted: [] as Record<string, unknown>[],
  /** The `set` of each conflict update. */
  updates: [] as Record<string, unknown>[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/db', () => ({
  db: {
    select: () => ({ from: () => ({ where: async () => fake.selected }) }),
    insert: () => ({
      values: (value: Record<string, unknown>) => {
        fake.inserted.push(value);
        return {
          onConflictDoUpdate: async (conflict: { set: Record<string, unknown> }) => {
            fake.updates.push(conflict.set);
          },
        };
      },
    }),
  },
}));

const { countSearches, searchesToday } = await import('@/server/usage');

/** A fixed time: 12 Dec 2026, 23:30 UTC. */
const NOW = new Date('2026-12-12T23:30:00Z');

describe('web search counts (ADR-0188)', () => {
  it("reads today's searches, 0 without a row", async () => {
    fake.selected = [];
    expect(await searchesToday('u1', NOW)).toBe(0);
    fake.selected = [{ searches: 7 }];
    expect(await searchesToday('u1', NOW)).toBe(7);
  });

  it('adds searches without counting an answer request', async () => {
    await countSearches('u1', 2, NOW);
    expect(fake.inserted.at(-1)).toEqual({
      userId: 'u1',
      day: '2026-12-12',
      requests: 0,
      searchRequests: 2,
    });
    // The conflict update adds to search_requests only; requests is left as it is.
    expect(Object.keys(fake.updates.at(-1)!)).toEqual(['searchRequests']);
  });
});
