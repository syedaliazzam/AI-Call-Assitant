/**
 * File: apps/web/src/core/compass/stages.ts
 * Purpose: Where a meeting stands (ADR-0171): its stage by the planned time, whether somebody is wrapping up, whether
 *          the end is near, and the one heads-up line.
 * Used by: ./loop.ts, ./panel.ts, ./snapshot.ts
 * Depends on: @kite/shared
 * Architecture: docs/decisions/ADR-0171-compass-v2-live-automation.md
 *
 * Pure. Text is never logged.
 */
import type { CompassGoal, CompassStage, CompassWarning } from '@kite/shared';

/** How long a wrap-up cue counts, ms. */
export const WRAP_UP_MS = 5 * 60_000;

/** The wrap-up reminder comes this long before the planned end, minutes (less in a short meeting). */
export const WRAP_UP_MINUTES = 5;

/** The time warning comes this long before the planned end, minutes (less in a short meeting). */
const TIME_MINUTES = 10;

/**
 * The share of a short meeting that counts as its end.
 */
const END_SHARE = 0.2;

/**
 * The stage now. Wrapping up is the last stage whatever the clock says; without a planned length a meeting stays in its
 * second stage until somebody wraps up.
 *
 * @param stages         The playbook's stages.
 * @param minutesUsed    Minutes used.
 * @param plannedMinutes The planned length, when there is one.
 * @param wrappingUp     Somebody is wrapping up.
 * @returns The stage.
 * Called from: ./loop.ts, ./snapshot.ts; tests
 */
export function stageNow(
  stages: readonly CompassStage[],
  minutesUsed: number,
  plannedMinutes: number | undefined,
  wrappingUp: boolean,
): CompassStage | undefined {
  const last = stages.at(-1);
  if (wrappingUp) return last;
  if (!plannedMinutes) return minutesUsed < 3 ? stages[0] : (stages[1] ?? last);
  const share = minutesUsed / plannedMinutes;
  return stages.find((stage) => share < stage.until) ?? last;
}

/**
 * Words compared without marks or case.
 *
 * @param text The text.
 * @returns The words.
 * Called from: isWrapUp()
 */
function plain(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
}

/**
 * Whether a turn wraps the meeting up ("let's wrap up", "any questions for us?").
 *
 * @param text A turn.
 * @param cues The playbook's cues.
 * @returns True when it does.
 * Called from: ./loop.ts; tests
 */
export function isWrapUp(text: string, cues: readonly string[]): boolean {
  const said = plain(text);
  return cues.some((cue) => plain(cue).trim() !== '' && said.includes(plain(cue)));
}

/**
 * Whether the last minutes have come.
 *
 * @param minutesUsed    Minutes used.
 * @param plannedMinutes The planned length, when there is one.
 * @param minutes        How many minutes count (less in a short meeting).
 * @returns True near the end.
 * Called from: headsUp(), ./loop.ts; tests
 */
export function nearEnd(
  minutesUsed: number,
  plannedMinutes: number | undefined,
  minutes = WRAP_UP_MINUTES,
): boolean {
  if (!plannedMinutes) return false;
  const last = Math.max(1, Math.min(minutes, Math.ceil(plannedMinutes * END_SHARE)));
  return plannedMinutes - minutesUsed <= last;
}

/** What headsUp() looks at. */
export interface HeadsUpInput {
  /** The model's drift line, if any. */
  drift: CompassWarning | null;
  /** Somebody is wrapping up. */
  wrappingUp: boolean;
  /** Minutes used. */
  minutesUsed: number;
  /** The planned length, when there is one. */
  plannedMinutes?: number | undefined;
  /** The active goals not achieved, the most important first. */
  open: readonly Pick<CompassGoal, 'title'>[];
}

/**
 * The open goals in a few words.
 *
 * @param open The goals.
 * @returns For example "budget, timeline and 2 more".
 * Called from: headsUp()
 */
function openText(open: readonly Pick<CompassGoal, 'title'>[]): string {
  const first = open.slice(0, 2).map((goal) => goal.title);
  const more = open.length - first.length;
  return `${first.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/**
 * The one heads-up line: wrapping up, time running out with goals open, or the talk off the goals.
 *
 * @param input See HeadsUpInput.
 * @returns The line, or null when none is needed.
 * Called from: ./panel.ts; tests
 */
export function headsUp(input: HeadsUpInput): CompassWarning | null {
  const { open, plannedMinutes, minutesUsed } = input;
  const left = plannedMinutes === undefined ? null : plannedMinutes - minutesUsed;
  if (open.length > 0) {
    if (input.wrappingUp) {
      return { kind: 'wrap-up', text: `They are wrapping up. Still open: ${openText(open)}` };
    }
    if (left !== null && left <= 0) {
      return { kind: 'time', text: `The planned time is over. Still open: ${openText(open)}` };
    }
    if (left !== null && nearEnd(minutesUsed, plannedMinutes)) {
      return {
        kind: 'wrap-up',
        text: `${left} min left: time to wrap up. Still open: ${openText(open)}`,
      };
    }
    if (left !== null && nearEnd(minutesUsed, plannedMinutes, TIME_MINUTES)) {
      return { kind: 'time', text: `${left} min left. Still open: ${openText(open)}` };
    }
  } else if (input.wrappingUp || nearEnd(minutesUsed, plannedMinutes)) {
    return { kind: 'wrap-up', text: 'Every goal is covered: thank them and close.' };
  }
  return input.drift;
}
