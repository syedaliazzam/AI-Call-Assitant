/**
 * File: apps/web/src/server/usage.ts
 * Purpose: The per-user daily limit on Claude requests and the counts behind Admin → Usage
 *          (v1.0.2, ADR-0036). Each Claude request a user makes is counted in usage_day (one row per
 *          user and UTC day); over the limit (default 300 a day, set by an admin) the request is
 *          refused before anything is sent to Claude. Counts only: no text is stored or logged.
 * Used by: app/api/answer/route.ts, app/api/notes/route.ts, app/api/ask/route.ts, src/server/freshFacts.ts,
 *          app/api/prepare/route.ts, app/api/job-import/route.ts,
 *          app/(app)/admin/usage/page.tsx, app/(app)/admin/usage/actions.ts
 * Depends on: drizzle-orm, src/server/db.ts, src/server/schema.ts (usageDay, appSetting, user)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §8.1; ADR-0036; ADR-0188 (each user's web searches a
 *               day, for the daily search cap; never part of the answer limit)
 *
 * A refused request still counts: the counter is increased first (one atomic statement) and the
 * request is refused when the new count is above the limit. So the hot path is one database round
 * trip, and the count shows how often a user hit the limit.
 */
import 'server-only';
import type { AnswerProvider } from '@kite/shared';
import { and, eq, gte, sql } from 'drizzle-orm';
import { db } from './db';
import { appSetting, usageDay, user } from './schema';

/** Claude requests per user per day when an admin has not set a limit. */
export const DEFAULT_DAILY_LIMIT = 300;

/** The smallest and largest limit an admin may set. */
export const DAILY_LIMIT_RANGE = { min: 1, max: 100_000 } as const;

/** The app_setting key that holds the limit. */
const DAILY_LIMIT_KEY = 'daily_limit';

/** How long the limit is kept in memory before it is read again, in ms. */
const LIMIT_CACHE_MS = 60_000;

/** The limit read last, and when (per server instance; an admin's change applies within 60 s). */
let cachedLimit: { value: number; at: number } | null = null;

/**
 * The UTC day of a time, as stored in usage_day.
 *
 * @param now The time.
 * @returns 'YYYY-MM-DD'.
 * Called from: countRequest(), usageReport(); tests
 */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Reads a stored limit's text as a number.
 *
 * @param value The stored text, or undefined when none is stored.
 * @returns The limit, or DEFAULT_DAILY_LIMIT when it is missing or not a valid limit.
 * Called from: getDailyLimit(); tests
 */
export function parseDailyLimit(value: string | undefined): number {
  const limit = Number(value);
  return Number.isInteger(limit) && limit >= DAILY_LIMIT_RANGE.min && limit <= DAILY_LIMIT_RANGE.max
    ? limit
    : DEFAULT_DAILY_LIMIT;
}

/**
 * The daily limit (from memory when read in the last 60 s).
 *
 * @param now Clock in ms (tests pass one).
 * @returns Claude requests allowed per user per day.
 * Called from: countRequest(); app/(app)/admin/usage/page.tsx
 */
export async function getDailyLimit(now: number = Date.now()): Promise<number> {
  if (cachedLimit && now - cachedLimit.at < LIMIT_CACHE_MS) return cachedLimit.value;
  const rows = await db
    .select({ value: appSetting.value })
    .from(appSetting)
    .where(eq(appSetting.key, DAILY_LIMIT_KEY));
  const value = parseDailyLimit(rows[0]?.value);
  cachedLimit = { value, at: now };
  return value;
}

/**
 * Sets the daily limit (admins only: the caller checks).
 *
 * @param limit The new limit.
 * @returns Nothing.
 * @throws Error('INVALID_LIMIT') when it is not a whole number in DAILY_LIMIT_RANGE.
 * Called from: setDailyLimitAction() in app/(app)/admin/usage/actions.ts
 */
export async function setDailyLimit(limit: number): Promise<void> {
  if (!Number.isInteger(limit) || limit < DAILY_LIMIT_RANGE.min || limit > DAILY_LIMIT_RANGE.max) {
    throw new Error('INVALID_LIMIT');
  }
  await db
    .insert(appSetting)
    .values({ key: DAILY_LIMIT_KEY, value: String(limit) })
    .onConflictDoUpdate({
      target: appSetting.key,
      set: { value: String(limit), updatedAt: new Date() },
    });
  // This instance applies it at once; others within LIMIT_CACHE_MS.
  cachedLimit = { value: limit, at: Date.now() };
}

/** What countRequest() decided. */
export interface RequestCount {
  /** True when the request may go to Claude. */
  allowed: boolean;
  /** The user's requests today, this one included (0 when counting failed). */
  count: number;
  /** The daily limit applied. */
  limit: number;
  /** How long the check took, in ms (logged with the request). */
  ms: number;
}

/**
 * Counts one Claude request for a user and decides whether it may go ahead: one atomic
 * INSERT … ON CONFLICT DO UPDATE … RETURNING, so two requests at the same moment both count.
 * When the database cannot be reached the request is allowed (fail open): the limit guards the
 * team's spend, and stopping every answer because a counter failed would be worse.
 *
 * @param userId The signed-in user's id.
 * @param now    The time (tests pass one).
 * @param options.provider The third-party provider a live answer was sent to, if any: Groq (ADR-0095) is also
 *                         counted in groq_requests, Gemini (ADR-0099) in gemini_requests. ADR-0163: no answer goes
 *                         to OpenAI any more, so openai_requests keeps its old counts.
 * @returns See RequestCount.
 * Called from: the Claude routes (app/api/answer, notes, ask, prepare, job-import)
 */
export async function countRequest(
  userId: string,
  now: Date = new Date(),
  options: { provider?: Exclude<AnswerProvider, 'claude'> | undefined } = {},
): Promise<RequestCount> {
  // ADR-0095: a Groq request also counts in groq_requests, in the same statement (still one round trip).
  // ADR-0099: Gemini the same, in its own column (ADR-0163: and OpenAI's column, which no answer uses now).
  const groq = options.provider === 'groq' ? 1 : 0;
  const gemini = options.provider === 'gemini' ? 1 : 0;
  const openai = options.provider === 'openai' ? 1 : 0;
  const startedAt = performance.now();
  const ms = () => Math.round(performance.now() - startedAt);
  try {
    // The limit usually comes from memory; when it does not, both reads go out together.
    const [limit, rows] = await Promise.all([
      getDailyLimit(now.getTime()),
      db
        .insert(usageDay)
        .values({
          userId,
          day: utcDay(now),
          requests: 1,
          groqRequests: groq,
          geminiRequests: gemini,
          openaiRequests: openai,
        })
        .onConflictDoUpdate({
          target: [usageDay.userId, usageDay.day],
          set: {
            requests: sql`${usageDay.requests} + 1`,
            groqRequests: sql`${usageDay.groqRequests} + ${groq}`,
            geminiRequests: sql`${usageDay.geminiRequests} + ${gemini}`,
            openaiRequests: sql`${usageDay.openaiRequests} + ${openai}`,
          },
        })
        .returning({ requests: usageDay.requests }),
    ]);
    const count = rows[0]?.requests ?? 1;
    return { allowed: count <= limit, count, limit, ms: ms() };
  } catch (error) {
    // Ids and the error's name only: nothing about the request.
    console.error('usage: count failed', {
      userId,
      reason: error instanceof Error ? error.name : 'unknown',
    });
    return { allowed: true, count: 0, limit: cachedLimit?.value ?? DEFAULT_DAILY_LIMIT, ms: ms() };
  }
}

/**
 * ADR-0188: how many web searches a user's live answers ran today (UTC), for the daily search cap. Not cached: it
 * is read only for a question that would search.
 *
 * @param userId The signed-in user's id.
 * @param now    The time (tests pass one).
 * @returns The count (0 when there is no row yet).
 * @throws The database error; the caller fails open (src/server/freshFacts.ts).
 * Called from: lookUpFreshFacts() in src/server/freshFacts.ts
 */
export async function searchesToday(userId: string, now: Date = new Date()): Promise<number> {
  const rows = await db
    .select({ searches: usageDay.searchRequests })
    .from(usageDay)
    .where(and(eq(usageDay.userId, userId), eq(usageDay.day, utcDay(now))));
  return rows[0]?.searches ?? 0;
}

/**
 * ADR-0188: adds web searches to a user's count for today, in one atomic statement. A new row starts with
 * requests 0: a search is never an answer request, so it never counts toward the daily answer limit.
 *
 * @param userId   The signed-in user's id.
 * @param searches How many searches ran (at least 1).
 * @param now      The time (tests pass one).
 * @returns Nothing.
 * @throws The database error; the caller ignores it (the answer never waits for this).
 * Called from: lookUpFreshFacts() in src/server/freshFacts.ts
 */
export async function countSearches(
  userId: string,
  searches: number,
  now: Date = new Date(),
): Promise<void> {
  await db
    .insert(usageDay)
    .values({ userId, day: utcDay(now), requests: 0, searchRequests: searches })
    .onConflictDoUpdate({
      target: [usageDay.userId, usageDay.day],
      set: { searchRequests: sql`${usageDay.searchRequests} + ${searches}` },
    });
}

/** One user's row on Admin → Usage. */
export interface UsageRow {
  /** The account's id. */
  userId: string;
  /** Display name. */
  name: string;
  /** Login email. */
  email: string;
  /** Claude requests today (UTC). */
  today: number;
  /** Claude requests over the report's days, today included. */
  lastDays: number;
  /** ADR-0095: of today's requests, how many went to Groq. */
  groqToday: number;
  /** ADR-0095: of the period's requests, how many went to Groq. */
  groqLastDays: number;
  /** ADR-0099: of today's requests, how many went to Gemini. */
  geminiToday: number;
  /** ADR-0099: of the period's requests, how many went to Gemini. */
  geminiLastDays: number;
  /** ADR-0099: of today's requests, how many went to OpenAI. */
  openaiToday: number;
  /** ADR-0099: of the period's requests, how many went to OpenAI. */
  openaiLastDays: number;
}

/** One usage_day row as the report reads it (the provider counts are absent in older test data). */
export interface UsageCount {
  /** The account. */
  userId: string;
  /** 'YYYY-MM-DD' (UTC). */
  day: string;
  /** All counted requests that day. */
  requests: number;
  /** Of those, sent to Groq. */
  groqRequests?: number;
  /** Of those, sent to Gemini (ADR-0099). */
  geminiRequests?: number;
  /** Of those, sent to OpenAI (ADR-0099). */
  openaiRequests?: number;
}

/**
 * Builds the usage report from the accounts and their counted days (pure, for tests).
 *
 * @param users  Every account.
 * @param counts usage_day rows from the report's first day on.
 * @param today  Today, 'YYYY-MM-DD' (UTC).
 * @returns One row per account, most requests over the period first, then by name.
 * Called from: usageReport(); tests
 */
export function buildUsageReport(
  users: readonly { id: string; name: string; email: string }[],
  counts: readonly UsageCount[],
  today: string,
): UsageRow[] {
  const rows = users.map((account) => {
    const mine = counts.filter((count) => count.userId === account.id);
    const todays = mine.filter((count) => count.day === today);
    /**
     * Sums one provider's column over some rows.
     *
     * @param list The rows.
     * @param pick Reads the column (absent counts as 0).
     * @returns The total.
     */
    const sum = (list: readonly UsageCount[], pick: (count: UsageCount) => number | undefined) =>
      list.reduce((total, count) => total + (pick(count) ?? 0), 0);
    return {
      userId: account.id,
      name: account.name,
      email: account.email,
      today: mine.filter((count) => count.day === today).reduce((sum, c) => sum + c.requests, 0),
      lastDays: mine.reduce((sum, count) => sum + count.requests, 0),
      groqToday: mine
        .filter((count) => count.day === today)
        .reduce((sum, c) => sum + (c.groqRequests ?? 0), 0),
      groqLastDays: mine.reduce((sum, count) => sum + (count.groqRequests ?? 0), 0),
      geminiToday: sum(todays, (count) => count.geminiRequests),
      geminiLastDays: sum(mine, (count) => count.geminiRequests),
      openaiToday: sum(todays, (count) => count.openaiRequests),
      openaiLastDays: sum(mine, (count) => count.openaiRequests),
    };
  });
  return rows.sort((a, b) => b.lastDays - a.lastDays || a.name.localeCompare(b.name));
}

/**
 * Per-user request counts for Admin → Usage: today and the last `days` days (today included).
 *
 * @param days How many days the period covers (default 7).
 * @param now  The time (tests pass one).
 * @returns See buildUsageReport().
 * Called from: app/(app)/admin/usage/page.tsx
 */
export async function usageReport(days = 7, now: Date = new Date()): Promise<UsageRow[]> {
  const first = new Date(now.getTime() - (days - 1) * 86_400_000);
  // 'YYYY-MM-DD' strings sort in date order, so >= the first day selects the period.
  const [accounts, counts] = await Promise.all([
    db.select({ id: user.id, name: user.name, email: user.email }).from(user),
    db
      .select({
        userId: usageDay.userId,
        day: usageDay.day,
        requests: usageDay.requests,
        groqRequests: usageDay.groqRequests,
        geminiRequests: usageDay.geminiRequests,
        openaiRequests: usageDay.openaiRequests,
      })
      .from(usageDay)
      .where(gte(usageDay.day, utcDay(first))),
  ]);
  return buildUsageReport(accounts, counts, utcDay(now));
}

/**
 * Forgets the limit kept in memory (tests).
 *
 * @returns Nothing.
 * Called from: tests
 */
export function resetUsageCache(): void {
  cachedLimit = null;
}
