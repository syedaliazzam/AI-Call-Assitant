/**
 * File: apps/web/src/server/compass/coach.ts
 * Purpose: The manual Compass coach's instruction (ADR-0180), in its own table (ADR-0182): the version in force
 *          (the newest saved, or the built-in default when none is saved or the table cannot be read), its history
 *          for the admin page, and saving a new version (admins only). Before ADR-0182 the coach shared the old
 *          Compass company instructions' table, so an older company instruction replaced the coach text and a saved
 *          coach text reached the old Compass prompts. Nothing is copied from that table.
 * Used by: app/api/compass/chat/route.ts, app/(app)/admin/compass/{page,actions}.ts(x)
 * Depends on: drizzle-orm, src/server/db.ts, src/server/schema.ts (compassCoachInstruction, user),
 *             src/server/compass/company.ts (shared helpers and limits), @kite/shared
 * Architecture: docs/decisions/ADR-0182-separate-compass-coach-instruction.md; ADR-0050 (additive migrations)
 *
 * Logs carry an error's name only: never the text, an id or a person.
 */
import 'server-only';
import { COMPASS_LIMITS, DEFAULT_COMPASS_CHAT_INSTRUCTION } from '@kite/shared';
import { desc, eq } from 'drizzle-orm';
import type { CallDataDb } from '../calldata/store';
import { db as appDb } from '../db';
import { compassCoachInstruction, user } from '../schema';
import {
  COMPANY_CACHE_MS,
  CompassTablesMissingError,
  INSTRUCTIONS_HISTORY,
  INSTRUCTIONS_NOTE_CHARS,
  isMissingTable,
  type CompassCaller,
  type CompassInstructionsVersion,
} from './company';

/** The app's Neon client has the common Drizzle Postgres shape (PGlite in tests). */
const APP_DB = appDb as unknown as CallDataDb;

/** The instruction read last, and when (per server instance; COMPANY_CACHE_MS, as before ADR-0182). */
let cache: { at: number; text: string } | null = null;

/** True once the "could not be read" warning was written (one line per server instance). */
let warned = false;

/**
 * Notes, once, that the table could not be read (an error name only).
 *
 * @param error What was thrown.
 * Called from: the reads below
 */
function warnOnce(error: unknown): void {
  if (warned) return;
  warned = true;
  console.warn('compass: coach instruction not read', {
    missing: isMissingTable(error),
    reason: error instanceof Error ? error.name : 'unknown',
  });
}

/**
 * Whether the coach instruction's table exists (migration 0014); the admin page is read only until it does.
 *
 * @param database The database (tests pass PGlite).
 * @returns True when it can be read.
 * Called from: app/(app)/admin/compass/page.tsx; tests
 */
export async function coachTableReady(database: CallDataDb = APP_DB): Promise<boolean> {
  try {
    await database
      .select({ id: compassCoachInstruction.id })
      .from(compassCoachInstruction)
      .limit(1);
    return true;
  } catch (error) {
    warnOnce(error);
    return false;
  }
}

/**
 * The coach instruction in force: the newest saved version, or the built-in default when none is saved, it is
 * blank, or the table cannot be read. The old company instructions are never read here.
 *
 * @param database The database (tests pass PGlite).
 * @param now      Clock in ms.
 * @returns The text (never empty).
 * Called from: app/api/compass/chat/route.ts; tests
 */
export async function getCoachInstruction(
  database: CallDataDb = APP_DB,
  now: number = Date.now(),
): Promise<string> {
  if (!cache || now - cache.at >= COMPANY_CACHE_MS) {
    try {
      const rows = await database
        .select({ text: compassCoachInstruction.text })
        .from(compassCoachInstruction)
        .orderBy(desc(compassCoachInstruction.createdAt))
        .limit(1);
      cache = { at: now, text: rows[0]?.text ?? '' };
    } catch (error) {
      warnOnce(error);
      // Kept for a while too, so a chat never waits on a table that is not there.
      cache = { at: now, text: cache?.text ?? '' };
    }
  }
  return cache.text.trim() || DEFAULT_COMPASS_CHAT_INSTRUCTION;
}

/**
 * The coach instruction's versions, newest first.
 *
 * @param database The database (tests pass PGlite).
 * @returns At most INSTRUCTIONS_HISTORY versions (none when the table cannot be read).
 * Called from: app/(app)/admin/compass/page.tsx; tests
 */
export async function listCoachInstructionVersions(
  database: CallDataDb = APP_DB,
): Promise<CompassInstructionsVersion[]> {
  try {
    const rows = await database
      .select({
        id: compassCoachInstruction.id,
        text: compassCoachInstruction.text,
        note: compassCoachInstruction.note,
        authorName: user.name,
        createdAt: compassCoachInstruction.createdAt,
      })
      .from(compassCoachInstruction)
      .leftJoin(user, eq(user.id, compassCoachInstruction.createdBy))
      .orderBy(desc(compassCoachInstruction.createdAt))
      .limit(INSTRUCTIONS_HISTORY);
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  } catch (error) {
    warnOnce(error);
    return [];
  }
}

/**
 * Saves the coach instruction as a new version, in force at once on this instance and within COMPANY_CACHE_MS on
 * the others. Reset saves the built-in default this way. Never touches the old company instructions.
 *
 * @param caller   The admin.
 * @param text     The instruction (blank is refused: the chat would fall back to the default anyway).
 * @param note     A short note, or ''.
 * @param database The database (tests pass PGlite).
 * @param now      The time.
 * @returns Nothing.
 * @throws Error('FORBIDDEN'), Error('TOO_LONG'), Error('INVALID') for a blank text, CompassTablesMissingError, or the
 *         database's error.
 * Called from: app/(app)/admin/compass/actions.ts; tests
 */
export async function saveCoachInstruction(
  caller: CompassCaller,
  text: string,
  note: string,
  database: CallDataDb = APP_DB,
  now: Date = new Date(),
): Promise<void> {
  if (caller.role !== 'admin') throw new Error('FORBIDDEN');
  const clean = text.replace(/\r\n?/g, '\n').trim();
  if (clean === '') throw new Error('INVALID');
  if (clean.length > COMPASS_LIMITS.coachInstruction) throw new Error('TOO_LONG');
  const shortNote = note.trim().slice(0, INSTRUCTIONS_NOTE_CHARS);
  try {
    await database.insert(compassCoachInstruction).values({
      id: crypto.randomUUID(),
      text: clean,
      note: shortNote === '' ? null : shortNote,
      createdBy: caller.id,
      createdAt: now,
    });
  } catch (error) {
    if (isMissingTable(error)) throw new CompassTablesMissingError();
    throw error;
  }
  cache = null;
}

/**
 * Forgets what is kept in memory (tests).
 *
 * @returns Nothing.
 * Called from: tests
 */
export function resetCoachCache(): void {
  cache = null;
  warned = false;
}
