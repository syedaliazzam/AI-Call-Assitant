/**
 * File: apps/web/src/core/storage/compassHabits.ts
 * Purpose: What the user tends to change in Compass plans, per kind of meeting (ADR-0170): goals they remove, goals
 *          they add, and goals whose questions they skip, with counts, so the next plan fits better and a repeated
 *          edit can be offered as a template. Kept in localStorage of this device; it belongs to the signed-in
 *          account (accountScope.ts removes it when another signs in).
 * Used by: src/core/compass/{planSession,afterCall}.ts
 * Depends on: localStorage, @kite/shared
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md
 *
 * Titles the user typed are kept on this device only and are never logged.
 */
import { COMPASS_LIMITS, meetingTypeOf, type CompassHabits, type MeetingType } from '@kite/shared';

/** The localStorage key. */
export const COMPASS_HABITS_KEY = 'kite.compassHabits';

/** The most entries kept in each list (the most frequent stay). */
const MOST = 40;

/** How many plans are remembered as counted. */
const COUNTED = 40;

/** Every kind of meeting's habits, and the plans whose edits were counted. */
type Stored = Partial<Record<MeetingType, CompassHabits>> & {
  /** Keys of counted plans, the newest last. */
  counted?: string[];
};

/**
 * Reads what is stored.
 *
 * @returns The habits ({} when there are none).
 * Called from: getCompassHabits(), noteCompassHabits()
 */
function read(): Stored {
  try {
    const value = JSON.parse(localStorage.getItem(COMPASS_HABITS_KEY) ?? '{}') as unknown;
    return value && typeof value === 'object' ? (value as Stored) : {};
  } catch {
    return {};
  }
}

/**
 * The habits of a kind of meeting.
 *
 * @param type The kind.
 * @returns The habits.
 * Called from: core/compass/planSession.ts; tests
 */
export function getCompassHabits(type: MeetingType): CompassHabits {
  const stored = read()[meetingTypeOf(type)];
  return {
    removed: stored?.removed ?? {},
    added: stored?.added ?? {},
    skipped: stored?.skipped ?? {},
  };
}

/**
 * Adds one call's edits and skips.
 *
 * @param type  The kind of meeting.
 * @param edits The goals removed (ids), the titles added, and the goals whose questions were skipped (ids).
 * @param plan  The plan's key: its edits are counted once, however many calls use it.
 * @returns True when the same edit has now been made in two plans or more.
 * Called from: core/compass/afterCall.ts; tests
 */
export function noteCompassHabits(
  type: MeetingType,
  edits: {
    /** Removed goals' ids. */
    removed: readonly string[];
    /** Added goals' titles. */
    added: readonly string[];
    /** Skipped goals' ids. */
    skipped: readonly string[];
  },
  plan: string,
): boolean {
  const all = read();
  const known = Array.isArray(all.counted) ? all.counted : [];
  const again = known.includes(plan);
  const before = getCompassHabits(type);
  const bump = (counts: Record<string, number>, keys: readonly string[]) => {
    const next = { ...counts };
    for (const key of new Set(keys)) if (key) next[key] = (next[key] ?? 0) + 1;
    return Object.fromEntries(
      Object.entries(next)
        .sort(([, a], [, b]) => b - a)
        .slice(0, MOST),
    );
  };
  const added = edits.added.map((title) =>
    title.trim().toLowerCase().slice(0, COMPASS_LIMITS.title),
  );
  const next: CompassHabits = {
    removed: again ? before.removed : bump(before.removed, edits.removed),
    added: again ? before.added : bump(before.added, added),
    skipped: bump(before.skipped, edits.skipped),
  };
  const counted = again ? known : [...known, plan].slice(-COUNTED);
  try {
    localStorage.setItem(COMPASS_HABITS_KEY, JSON.stringify({ ...all, counted, [type]: next }));
  } catch {
    // Storage blocked: the habit simply is not learned.
  }
  if (again) return false;
  return (
    edits.removed.some((id) => (next.removed[id] ?? 0) >= 2) ||
    added.some((title) => (next.added[title] ?? 0) >= 2)
  );
}
