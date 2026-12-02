/**
 * File: apps/web/src/server/compass/usage.ts
 * Purpose: Compass's own request counter (ADR-0167): how many runs each account makes a day, its daily cap
 *          (COMPASS_LIMITS.runsPerDay), and the tokens and estimated cost behind Admin → Compass. It writes
 *          compass_usage_day only and never touches usage_day, so Compass never counts towards the 300-a-day
 *          answer limit (ADR-0036). Without the table (migration 0012 not run) it counts in this server
 *          instance's memory.
 * Used by: app/api/compass/*, app/(app)/admin/compass/page.tsx
 * Depends on: drizzle-orm, src/server/db.ts, src/server/schema.ts (compassUsageDay, user),
 *             src/server/calldata/store.ts (the database type), ./company.ts (isMissingTable), @kite/shared
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 *
 * Counts only: no text is stored or logged.
 */
import 'server-only';
import { COMPASS_LIMITS, type AnswerUsage } from '@kite/shared';
import { desc, eq, gte, sql } from 'drizzle-orm';
import type { CallDataDb } from '../calldata/store';
import { db as appDb } from '../db';
import { compassUsageDay, user } from '../schema';
import { isMissingTable } from './company';

/** The app's Neon client has the common Drizzle Postgres shape (PGlite in tests). */
const APP_DB = appDb as unknown as CallDataDb;

/** A run's kind: a live run, or a draft, digest or results run. */
export type CompassRunKind = 'live' | 'other';

/** What countCompassRun() decided. */
export interface CompassRunCount {
  /** True when the run may go ahead. */
  allowed: boolean;
}

/** Runs counted in memory while the table cannot be used, by account and day. */
const inMemory = new Map<string, number>();

/** True once the "counting in memory" warning was written. */
let warned = false;

/**
 * The UTC day of a time, as stored.
 *
 * @param now The time.
 * @returns 'YYYY-MM-DD'.
 * Called from: the functions here
 */
function dayOf(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Notes, once, that the counter's table could not be used.
 *
 * @param error What was thrown.
 * Called from: countCompassRun(), recordCompassUsage()
 */
function warnOnce(error: unknown): void {
  if (warned) return;
  warned = true;
  console.warn('compass: usage counted in memory', {
    missing: isMissingTable(error),
    reason: error instanceof Error ? error.name : 'unknown',
  });
}

/**
 * Counts one run for an account and decides whether it may go ahead: one atomic statement, or (no table, or
 * the database cannot be reached) a count in this instance's memory, which still stops a runaway.
 *
 * @param userId   The signed-in account.
 * @param kind     'live' or 'other'.
 * @param database The database (tests pass PGlite).
 * @param now      The time.
 * @returns See CompassRunCount.
 * Called from: app/api/compass/{live,draft,digest,results}/route.ts; tests
 */
export async function countCompassRun(
  userId: string,
  kind: CompassRunKind,
  database: CallDataDb = APP_DB,
  now: Date = new Date(),
): Promise<CompassRunCount> {
  const day = dayOf(now);
  const live = kind === 'live' ? 1 : 0;
  try {
    const rows = await database
      .insert(compassUsageDay)
      .values({ userId, day, liveRuns: live, otherRuns: 1 - live })
      .onConflictDoUpdate({
        target: [compassUsageDay.userId, compassUsageDay.day],
        set: {
          liveRuns: sql`${compassUsageDay.liveRuns} + ${live}`,
          otherRuns: sql`${compassUsageDay.otherRuns} + ${1 - live}`,
        },
      })
      .returning({ live: compassUsageDay.liveRuns, other: compassUsageDay.otherRuns });
    const count = (rows[0]?.live ?? 0) + (rows[0]?.other ?? 0);
    return { allowed: count <= COMPASS_LIMITS.runsPerDay };
  } catch (error) {
    warnOnce(error);
    const key = `${userId}|${day}`;
    // Yesterday's counts go when a new day starts, so the map stays small.
    for (const known of inMemory.keys()) if (!known.endsWith(day)) inMemory.delete(known);
    const count = (inMemory.get(key) ?? 0) + 1;
    inMemory.set(key, count);
    return { allowed: count <= COMPASS_LIMITS.runsPerDay };
  }
}

/** Dollars per million tokens (list prices, 2 Dec 2026). A model not listed counts as 0 dollars. */
const PRICES: readonly { match: RegExp; input: number; cached: number; output: number }[] = [
  { match: /gpt-5\.6-luna/i, input: 0.2, cached: 0.02, output: 1.2 },
];

/**
 * Whether a model's price is known (the admin page says when an estimate leaves one out).
 *
 * @param model The model's name.
 * @returns True when it is in the list.
 * Called from: app/(app)/admin/compass/page.tsx; tests
 */
export function isPriced(model: string): boolean {
  return PRICES.some((price) => price.match.test(model));
}

/**
 * What one run cost, in millionths of a dollar (dollars per million tokens times tokens is exactly that).
 *
 * @param model The model's name.
 * @param usage Its token counts.
 * @returns Whole micro-dollars (0 for a model whose price is not known).
 * Called from: recordCompassUsage(); tests
 */
export function compassCostMicros(model: string, usage: AnswerUsage): number {
  const price = PRICES.find((entry) => entry.match.test(model));
  if (!price) return 0;
  return Math.round(
    usage.input_tokens * price.input +
      usage.cache_read_input_tokens * price.cached +
      usage.output_tokens * price.output,
  );
}

/**
 * Adds one finished run's tokens and cost to the account's day. Never throws: the run is already done.
 *
 * @param userId   The account.
 * @param model    The model that ran.
 * @param usage    Its token counts.
 * @param database The database (tests pass PGlite).
 * @param now      The time.
 * @returns When written (or given up).
 * Called from: app/api/compass/{live,draft,digest,results}/route.ts; tests
 */
export async function recordCompassUsage(
  userId: string,
  model: string,
  usage: AnswerUsage,
  database: CallDataDb = APP_DB,
  now: Date = new Date(),
): Promise<void> {
  const cost = compassCostMicros(model, usage);
  try {
    await database
      .insert(compassUsageDay)
      .values({
        userId,
        day: dayOf(now),
        inputTokens: usage.input_tokens,
        cachedTokens: usage.cache_read_input_tokens,
        outputTokens: usage.output_tokens,
        costMicros: cost,
      })
      .onConflictDoUpdate({
        target: [compassUsageDay.userId, compassUsageDay.day],
        set: {
          inputTokens: sql`${compassUsageDay.inputTokens} + ${usage.input_tokens}`,
          cachedTokens: sql`${compassUsageDay.cachedTokens} + ${usage.cache_read_input_tokens}`,
          outputTokens: sql`${compassUsageDay.outputTokens} + ${usage.output_tokens}`,
          costMicros: sql`${compassUsageDay.costMicros} + ${cost}`,
        },
      });
  } catch (error) {
    warnOnce(error);
  }
}

/** One account's use on one day, for the admin page. */
export interface CompassUsageRow {
  /** 'YYYY-MM-DD' (UTC). */
  day: string;
  /** The account's display name. */
  name: string;
  /** The account's email. */
  email: string;
  /** Live runs. */
  liveRuns: number;
  /** Drafts, digests and results. */
  otherRuns: number;
  /** Input tokens, cached ones left out. */
  inputTokens: number;
  /** Cached input tokens. */
  cachedTokens: number;
  /** Output tokens. */
  outputTokens: number;
  /** Estimated cost, dollars. */
  dollars: number;
}

/**
 * Compass use per day and account over the last `days` days, newest day first.
 *
 * @param days     How many days, today included.
 * @param database The database (tests pass PGlite).
 * @param now      The time.
 * @returns The rows, or null when the table cannot be read.
 * Called from: app/(app)/admin/compass/page.tsx; tests
 */
export async function compassUsageReport(
  days = 7,
  database: CallDataDb = APP_DB,
  now: Date = new Date(),
): Promise<CompassUsageRow[] | null> {
  const first = new Date(now.getTime() - (days - 1) * 86_400_000);
  try {
    const rows = await database
      .select({
        day: compassUsageDay.day,
        name: user.name,
        email: user.email,
        liveRuns: compassUsageDay.liveRuns,
        otherRuns: compassUsageDay.otherRuns,
        inputTokens: compassUsageDay.inputTokens,
        cachedTokens: compassUsageDay.cachedTokens,
        outputTokens: compassUsageDay.outputTokens,
        costMicros: compassUsageDay.costMicros,
      })
      .from(compassUsageDay)
      .innerJoin(user, eq(user.id, compassUsageDay.userId))
      .where(gte(compassUsageDay.day, dayOf(first)))
      .orderBy(desc(compassUsageDay.day));
    return rows.map(({ costMicros, ...row }) => ({ ...row, dollars: costMicros / 1_000_000 }));
  } catch (error) {
    warnOnce(error);
    return null;
  }
}

/**
 * Forgets the counts kept in memory (tests).
 *
 * @returns Nothing.
 * Called from: tests
 */
export function resetCompassUsage(): void {
  inMemory.clear();
  warned = false;
}
