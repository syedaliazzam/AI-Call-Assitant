/**
 * File: apps/web/src/core/storage/compassPrefs.ts
 * Purpose: Settings → Compass: "Turn Compass on automatically for" (ADR-0167): the kinds of meeting whose new
 *          sessions start with Compass on. All off by default. Kept in localStorage of the browser the sessions
 *          are set up in; it belongs to the signed-in account (accountScope.ts removes it when another signs in).
 * Used by: src/features/settings/CompassSetting.tsx, src/features/session-setup/SessionWizard.tsx,
 *          src/features/compass/setup/PlanStep.tsx
 * Depends on: localStorage, @kite/shared (MEETING_TYPES)
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
import { MEETING_TYPES, type MeetingType } from '@kite/shared';

/** The localStorage key: the kinds of meeting that are on, comma-separated. */
export const COMPASS_AUTO_KEY = 'kite.compassAuto';

/**
 * The kinds of meeting whose new sessions start with Compass on.
 *
 * @returns The kinds (none when storage is unavailable or nothing was chosen).
 * Called from: CompassSetting.tsx, SessionWizard.tsx, PlanStep.tsx; tests
 */
export function getCompassAuto(): MeetingType[] {
  try {
    const stored = (localStorage.getItem(COMPASS_AUTO_KEY) ?? '').split(',');
    // 'technical' is the first version's name of 'project'.
    return MEETING_TYPES.filter(
      (type) => stored.includes(type) || (type === 'project' && stored.includes('technical')),
    );
  } catch {
    // Storage blocked: Compass stays off until it is turned on in the session.
    return [];
  }
}

/**
 * Turns a kind of meeting on or off.
 *
 * @param type The kind.
 * @param on   True for on.
 * @returns The kinds that are on now.
 * Called from: CompassSetting.tsx; tests
 */
export function setCompassAuto(type: MeetingType, on: boolean): MeetingType[] {
  const next = MEETING_TYPES.filter((known) =>
    known === type ? on : getCompassAuto().includes(known),
  );
  try {
    if (next.length > 0) localStorage.setItem(COMPASS_AUTO_KEY, next.join(','));
    else localStorage.removeItem(COMPASS_AUTO_KEY);
  } catch {
    // Storage blocked: the choice simply does not stick.
  }
  return next;
}
