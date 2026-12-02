/**
 * File: apps/web/src/core/compass/signals.ts
 * Purpose: A call's learning signals (ADR-0173): what the user did with the plan and the suggestions, as counts per
 *          goal, without any text. A goal that is not the playbook's own is counted under where it came from.
 * Used by: ./loop.ts, src/features/live/useCompass.ts
 * Depends on: @kite/shared, ./state.ts
 * Architecture: docs/decisions/ADR-0173-compass-v2-fixes.md
 *
 * Pure. Ids of playbook goals and counts only.
 */
import type {
  CompassSetup,
  CompassSignal,
  CompassSignalKind,
  CompassSignalsRequest,
  CompassState,
} from '@kite/shared';
import { callGoals } from './state';

/** Counts by 'goal id|kind'. */
export type SignalCounts = Map<string, number>;

/**
 * The name a goal is counted under.
 *
 * @param id    The goal.
 * @param setup The plan.
 * @param state The state.
 * @returns The playbook goal's id, or where the goal came from.
 * Called from: callSignals(); tests
 */
export function signalGoal(
  id: string,
  setup: Pick<CompassSetup, 'goals' | 'plan'>,
  state: Pick<CompassState, 'added' | 'demoted'>,
): string {
  const goal = callGoals(setup.goals, state).find((one) => one.id === id);
  if (!goal) return '(user)';
  if (goal.isNew) return '(new)';
  // A playbook goal the user changed is theirs on the card, and still counts for the playbook.
  return goal.source.kind === 'playbook' || setup.plan?.edits.changed.includes(id)
    ? removedGoal(goal.id)
    : `(${goal.source.kind})`;
}

/**
 * The name a goal that left the plan is counted under: ids the app makes from words never leave the device.
 *
 * @param id The goal's id.
 * @returns A playbook goal's id (the server checks it is one), or where the goal came from.
 * Called from: callSignals(); tests
 */
export function removedGoal(id: string): string {
  if (id.startsWith('doc-')) return '(document)';
  if (id.startsWith('own-')) return '(suggested)';
  if (id.startsWith('last')) return '(last-call)';
  if (id.startsWith('new-')) return '(new)';
  return /^[A-Za-z0-9_-]{1,80}$/.test(id) ? id : '(user)';
}

/**
 * The call's signals.
 *
 * @param setup  The plan in force at the end.
 * @param state  The state at the end.
 * @param counts What the user did with goals and suggestions.
 * @param edited Whether the plan's edits count (not again when an earlier call used the same plan).
 * @returns The signals.
 * Called from: ./loop.ts; tests
 */
export function callSignals(
  setup: CompassSetup,
  state: CompassState,
  counts: SignalCounts,
  edited = true,
): CompassSignal[] {
  const total = new Map<string, number>();
  const add = (goal: string, kind: CompassSignalKind, count: number) => {
    const key = `${goal}|${kind}`;
    total.set(key, (total.get(key) ?? 0) + count);
  };
  for (const [key, count] of counts) {
    const at = key.lastIndexOf('|');
    add(signalGoal(key.slice(0, at), setup, state), key.slice(at + 1) as CompassSignalKind, count);
  }
  for (const entry of state.log) {
    if (entry.status === 'shown') add(signalGoal(entry.goalId, setup, state), 'ignored', 1);
  }
  const edits = setup.plan?.edits;
  if (edits && edited) {
    if (edits.added > 0) add('(user)', 'plan-added', edits.added);
    for (const id of edits.removed) add(removedGoal(id), 'plan-removed', 1);
    for (const id of edits.changed) add(signalGoal(id, setup, state), 'plan-changed', 1);
  }
  return [...total].map(([key, count]) => {
    const at = key.lastIndexOf('|');
    return {
      goal: key.slice(0, at),
      kind: key.slice(at + 1) as CompassSignalKind,
      count: Math.min(200, count),
    };
  });
}

/**
 * The request that sends a call's signals.
 *
 * @param setup   The plan in force at the end.
 * @param signals The signals.
 * @returns The body of POST /api/compass/signals.
 * Called from: src/features/live/useCompass.ts; tests
 */
export function signalsRequest(
  setup: CompassSetup,
  signals: readonly CompassSignal[],
): CompassSignalsRequest {
  const id = setup.templateId ?? '';
  return {
    playbook: /^(?:built-in:|company:)/.test(id)
      ? id
      : id.startsWith('personal:')
        ? 'personal'
        : `built-in:${setup.meetingType}`,
    meetingType: setup.meetingType,
    signals: signals.slice(0, 200),
  };
}
