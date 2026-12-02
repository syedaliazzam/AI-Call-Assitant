/**
 * File: apps/web/src/server/compass/signals.ts
 * Purpose: Compass's learning signals (ADR-0173): how often people add, remove or change goals of a plan, tick or
 *          untick a goal by hand, skip a suggestion, use one or let it pass, per playbook and goal. Admins read them
 *          to tune the playbooks. Counts only. Without the table (migration 0013 not run) nothing is kept.
 * Used by: app/api/compass/signals/route.ts, app/(app)/admin/compass/page.tsx
 * Depends on: drizzle-orm, src/server/db.ts, src/server/schema.ts (compassSignal), ./company.ts (the company's
 *             playbooks, isMissingTable), @kite/shared
 * Architecture: docs/decisions/ADR-0173-compass-v2-fixes.md
 *
 * No text, no account and no call is stored or logged: a goal that is not one of the playbook's own is counted under
 * where it came from.
 */
import 'server-only';
import { builtInTemplate, type CompassSignalsRequest } from '@kite/shared';
import { asc, sql } from 'drizzle-orm';
import type { CallDataDb } from '../calldata/store';
import { db as appDb } from '../db';
import { compassSignal } from '../schema';
import { isMissingTable, listCompanyTemplates } from './company';

/** The app's Neon client has the common Drizzle Postgres shape (PGlite in tests). */
const APP_DB = appDb as unknown as CallDataDb;

/** A goal that is neither the playbook's own nor one of the words in brackets. */
const OTHER = '(user)';

/**
 * Adds a call's counts. Never throws.
 *
 * @param request  The counts.
 * @param database The database (tests pass PGlite).
 * @param now      The time.
 * @returns True when they were kept.
 * Called from: app/api/compass/signals/route.ts; tests
 */
export async function recordSignals(
  request: CompassSignalsRequest,
  database: CallDataDb = APP_DB,
  now: Date = new Date(),
): Promise<boolean> {
  try {
    const company = request.playbook.startsWith('company:')
      ? (await listCompanyTemplates(database)).find((one) => one.id === request.playbook)
      : undefined;
    // Only a playbook's own goal ids are kept: any other id could have been made from a person's words.
    const known = new Set(
      (company ?? builtInTemplate(request.meetingType)).goals.map((goal) => goal.id),
    );
    const counts = new Map<string, number>();
    for (const signal of request.signals) {
      const goal = signal.goal.startsWith('(') || known.has(signal.goal) ? signal.goal : OTHER;
      const key = `${goal}|${signal.kind}`;
      counts.set(key, (counts.get(key) ?? 0) + signal.count);
    }
    for (const [key, count] of counts) {
      const [goal = OTHER, kind = ''] = key.split('|');
      await database
        .insert(compassSignal)
        .values({ playbook: request.playbook, goal, kind, count, updatedAt: now })
        .onConflictDoUpdate({
          target: [compassSignal.playbook, compassSignal.goal, compassSignal.kind],
          set: { count: sql`${compassSignal.count} + ${count}`, updatedAt: now },
        });
    }
    return true;
  } catch (error) {
    console.warn('compass: signals not kept', {
      missing: isMissingTable(error),
      reason: error instanceof Error ? error.name : 'unknown',
    });
    return false;
  }
}

/** One counter, for the admin page. */
export interface CompassSignalRow {
  /** The playbook. */
  playbook: string;
  /** The goal. */
  goal: string;
  /** What happened. */
  kind: string;
  /** How often. */
  count: number;
}

/**
 * Every counter.
 *
 * @param database The database (tests pass PGlite).
 * @returns The counters, or null when the table cannot be read.
 * Called from: app/(app)/admin/compass/page.tsx; tests
 */
export async function signalReport(
  database: CallDataDb = APP_DB,
): Promise<CompassSignalRow[] | null> {
  try {
    return await database
      .select({
        playbook: compassSignal.playbook,
        goal: compassSignal.goal,
        kind: compassSignal.kind,
        count: compassSignal.count,
      })
      .from(compassSignal)
      .orderBy(asc(compassSignal.playbook), asc(compassSignal.goal), asc(compassSignal.kind));
  } catch (error) {
    console.warn('compass: signals not read', { missing: isMissingTable(error) });
    return null;
  }
}
