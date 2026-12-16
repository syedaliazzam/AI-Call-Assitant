/**
 * File: apps/web/src/core/storage/compassPrefs.ts
 * Purpose: Settings → Compass: "Turn Compass on automatically for" (ADR-0167): the kinds of meeting whose new
 *          sessions start with Compass on. All off by default. Kept in localStorage of the browser the sessions
 *          are set up in; it belongs to the signed-in account (accountScope.ts removes it when another signs in).
 *          ADR-0196: also the Compass side chat's Claude model, remembered per account (and synced).
 * Used by: src/features/settings/CompassSetting.tsx, src/features/session-setup/SessionWizard.tsx,
 *          src/features/compass/setup/PlanStep.tsx, src/features/live/useCompassChat.ts, src/core/sync/prefs.ts
 * Depends on: localStorage, @kite/shared (MEETING_TYPES, the Compass chat models), src/core/sync/prefsSignal.ts
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md;
 *               docs/decisions/ADR-0196-compass-chat-on-claude.md
 */
import {
  COMPASS_CHAT_DEFAULT_MODEL,
  MEETING_TYPES,
  isCompassChatModel,
  type CompassChatModel,
  type MeetingType,
} from '@kite/shared';
import { accountPrefChanged } from '../sync/prefsSignal';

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

/**
 * ADR-0196: the localStorage key of the Compass side chat's Claude model ('opus', 'sonnet' or 'haiku'). It belongs
 * to the signed-in account (accountScope.ts removes it when another signs in) and follows the account to its other
 * devices with the synced preferences (core/sync/prefs.ts).
 */
export const COMPASS_MODEL_KEY = 'kite.compassModel';

/**
 * ADR-0196: the Compass side chat's model for this account.
 *
 * @returns The stored choice, or COMPASS_CHAT_DEFAULT_MODEL (Opus) when none is stored, it is unknown, or storage is
 *          blocked.
 * Called from: src/features/live/useCompassChat.ts; tests
 */
export function getCompassModel(): CompassChatModel {
  try {
    const stored = localStorage.getItem(COMPASS_MODEL_KEY);
    return isCompassChatModel(stored) ? stored : COMPASS_CHAT_DEFAULT_MODEL;
  } catch {
    // Storage blocked: the default.
    return COMPASS_CHAT_DEFAULT_MODEL;
  }
}

/**
 * ADR-0196: remembers the Compass side chat's model for this account, and tells account sync.
 *
 * @param model The choice.
 * Called from: src/features/live/useCompassChat.ts; tests
 */
export function setCompassModel(model: CompassChatModel): void {
  try {
    localStorage.setItem(COMPASS_MODEL_KEY, model);
  } catch {
    // Storage blocked: the choice lasts for this call only.
    return;
  }
  accountPrefChanged();
}
