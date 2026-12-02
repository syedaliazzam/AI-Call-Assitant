/**
 * File: apps/web/src/core/compass/state.ts
 * Purpose: The rules of Compass's running state (ADR-0165): goals move forward, and back only on an explicit
 *          correction; Undo resets a goal and locks it for two minutes; Used marks a question as asked; Skip hides
 *          it for the rest of the call; a newer fact replaces the one of the same name.
 * Used by: src/features/live/useCompass.ts
 * Depends on: @kite/shared
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md
 *
 * Pure: each function returns a new state (or the same one when nothing changed). Text is never logged.
 */
import {
  COMPASS_LIMITS,
  type CompassAskNextReply,
  type CompassFactChange,
  type CompassGoal,
  type CompassGoalChange,
  type CompassGoalStatus,
  type CompassLogStatus,
  type CompassState,
} from '@kite/shared';

/** How long Undo locks a goal, ms. */
export const UNDO_LOCK_MS = 2 * 60_000;

/** How long a suggestion stays at least, unless it is acted on, ms. */
export const ASK_MIN_SHOWN_MS = 10_000;

/** The statuses in order. */
const RANK: Readonly<Record<CompassGoalStatus, number>> = { missing: 0, partial: 1, achieved: 2 };

/**
 * The state at the start of a call.
 *
 * @param callId The call.
 * @param goals  The setup's goals.
 * @returns The state.
 * Called from: features/live/useCompass.ts; tests
 */
export function emptyCompassState(callId: string, goals: readonly CompassGoal[]): CompassState {
  return {
    callId,
    run: 0,
    lastLineId: '',
    minutesUsed: 0,
    goals: goals.map((goal) => ({ id: goal.id, status: 'missing', evidence: [] })),
    facts: [],
    pointsNotMade: [...goals]
      .filter((goal) => goal.kind === 'say')
      .sort((a, b) => a.priority - b.priority)
      .map((goal) => goal.id),
    askNext: null,
    warning: null,
    summary: '',
    log: [],
  };
}

/**
 * "Continue": an earlier call's state, moved to a new call (goals that no longer exist are dropped, new ones added).
 *
 * @param previous The earlier state.
 * @param callId   The new call.
 * @param goals    The setup's goals now.
 * @returns The state.
 * Called from: features/live/useCompass.ts; tests
 */
export function continueCompassState(
  previous: CompassState,
  callId: string,
  goals: readonly CompassGoal[],
): CompassState {
  const empty = emptyCompassState(callId, goals);
  return {
    ...empty,
    run: previous.run,
    // Line ids start again in a new call, so the earlier quotes keep their words but no line.
    goals: empty.goals.map((goal) => {
      const before = previous.goals.find((one) => one.id === goal.id);
      return before
        ? {
            id: goal.id,
            status: before.status,
            evidence: before.evidence.map((one) => ({ ...one, lineId: '' })),
            ...(before.note ? { note: before.note } : {}),
          }
        : goal;
    }),
    facts: previous.facts.map((fact) => ({
      ...fact,
      evidence: { ...fact.evidence, lineId: '' },
    })),
    pointsNotMade: empty.pointsNotMade.filter(
      (id) => previous.goals.find((goal) => goal.id === id)?.status !== 'achieved',
    ),
    summary: previous.summary,
    log: previous.log,
  };
}

/**
 * Applies goal changes. Forward freely; back only with a correction; a locked goal does not move.
 *
 * @param state   The state.
 * @param changes The checked changes.
 * @param now     The clock (Unix ms).
 * @returns The new state, and how many goals changed.
 * Called from: features/live/useCompass.ts; tests
 */
export function applyGoalChanges(
  state: CompassState,
  changes: readonly CompassGoalChange[],
  now: number,
): { state: CompassState; changed: number } {
  let changed = 0;
  const goals = state.goals.map((goal) => {
    const change = changes.find((one) => one.id === goal.id);
    if (!change) return goal;
    if (goal.lockedUntil !== undefined && goal.lockedUntil > now) return goal;
    const forward = RANK[change.status] > RANK[goal.status];
    const back = RANK[change.status] < RANK[goal.status];
    if (back && !change.correction) return goal;
    if (!forward && !back) {
      // The same status: newer evidence or note only.
      if (change.note === '' || change.note === goal.note) return goal;
      return { ...goal, note: change.note, evidence: change.evidence };
    }
    changed += 1;
    return {
      id: goal.id,
      status: change.status,
      evidence: change.evidence,
      ...(change.note ? { note: change.note } : {}),
    };
  });
  const same = goals.every((goal, index) => goal === state.goals[index]);
  if (same) return { state, changed: 0 };
  const achieved = new Set(
    goals.filter((goal) => goal.status === 'achieved').map((goal) => goal.id),
  );
  return {
    state: {
      ...state,
      goals,
      pointsNotMade: state.pointsNotMade.filter((id) => !achieved.has(id)),
    },
    changed,
  };
}

/**
 * Adds facts: a newer one replaces the one of the same name, and the oldest go over the cap.
 *
 * @param state The state.
 * @param facts The checked facts.
 * @param now   The clock (Unix ms).
 * @returns The new state.
 * Called from: features/live/useCompass.ts; tests
 */
export function applyFacts(
  state: CompassState,
  facts: readonly CompassFactChange[],
  now: number,
): CompassState {
  if (facts.length === 0) return state;
  const key = (text: string) => text.trim().toLowerCase();
  const list = [...state.facts];
  for (const fact of facts) {
    const at = list.findIndex((one) => key(one.key) === key(fact.key));
    if (at >= 0) list.splice(at, 1);
    list.push({ ...fact, updatedAt: now });
  }
  return { ...state, facts: list.slice(-COMPASS_LIMITS.facts) };
}

/**
 * Adds a line to the suggestion log (the newest kept). A question has one line: its status is raised.
 *
 * @param state  The state.
 * @param text   The question.
 * @param goalId Its goal.
 * @param status What happened to it.
 * @param now    The clock (Unix ms).
 * @returns The log.
 * Called from: showAsk(), markAsk()
 */
function logged(
  state: CompassState,
  text: string,
  goalId: string,
  status: CompassLogStatus,
  now: number,
): CompassState['log'] {
  const others = state.log.filter((entry) => entry.text !== text);
  return [...others, { text, goalId, status, at: now }].slice(-COMPASS_LIMITS.log);
}

/** What happened to a question that may be shown. */
export type ShowAskOutcome = 'shown' | 'same' | 'early';

/**
 * Shows a question, unless the one on screen has been there less than ASK_MIN_SHOWN_MS (then it waits: 'early').
 *
 * @param state The state.
 * @param ask   The checked question.
 * @param now   The clock (Unix ms).
 * @returns The new state and what happened.
 * Called from: features/live/useCompass.ts; tests
 */
export function showAsk(
  state: CompassState,
  ask: CompassAskNextReply,
  now: number,
): { state: CompassState; outcome: ShowAskOutcome } {
  const current = state.askNext;
  if (current && current.text === ask.text) return { state, outcome: 'same' };
  if (current && now - current.shownAt < ASK_MIN_SHOWN_MS) return { state, outcome: 'early' };
  return {
    state: {
      ...state,
      askNext: {
        text: ask.text,
        goalId: ask.goalId,
        why: ask.why,
        alternatives: ask.alternatives,
        shownAt: now,
      },
      log: logged(state, ask.text, ask.goalId, 'shown', now),
    },
    outcome: 'shown',
  };
}

/**
 * Takes the question off the screen once its goal is achieved (after it was shown long enough to be read).
 *
 * @param state The state.
 * @param now   The clock (Unix ms).
 * @returns The new state.
 * Called from: features/live/useCompass.ts; tests
 */
export function clearAnsweredAsk(state: CompassState, now: number): CompassState {
  const ask = state.askNext;
  if (!ask || now - ask.shownAt < ASK_MIN_SHOWN_MS) return state;
  const goal = state.goals.find((one) => one.id === ask.goalId);
  return goal?.status === 'achieved' ? { ...state, askNext: null } : state;
}

/**
 * Used or Skip: the question leaves the screen and its line in the log says which.
 *
 * @param state  The state.
 * @param status 'used' or 'skipped'.
 * @param now    The clock (Unix ms).
 * @param text   The wording used, when the user picked an alternative.
 * @returns The new state (the same when there is no question).
 * Called from: features/live/useCompass.ts; tests
 */
export function markAsk(
  state: CompassState,
  status: 'used' | 'skipped',
  now: number,
  text?: string,
): CompassState {
  const ask = state.askNext;
  if (!ask) return state;
  let next: CompassState = { ...state, log: logged(state, ask.text, ask.goalId, status, now) };
  const other = text?.trim();
  if (other && other !== ask.text && ask.alternatives.includes(other)) {
    next = { ...next, log: logged(next, other, ask.goalId, status, now) };
  }
  return { ...next, askNext: null };
}

/**
 * Undo: the goal starts again and does not move for UNDO_LOCK_MS.
 *
 * @param state The state.
 * @param id    The goal.
 * @param kind  The goal's kind ('say' goals come back as points not made).
 * @param now   The clock (Unix ms).
 * @returns The new state (the same for an unknown goal).
 * Called from: features/live/useCompass.ts; tests
 */
export function undoGoal(
  state: CompassState,
  id: string,
  kind: CompassGoal['kind'],
  now: number,
): CompassState {
  if (!state.goals.some((goal) => goal.id === id)) return state;
  return {
    ...state,
    goals: state.goals.map((goal) =>
      goal.id === id
        ? { id, status: 'missing', evidence: [], lockedUntil: now + UNDO_LOCK_MS }
        : goal,
    ),
    pointsNotMade:
      kind === 'say' && !state.pointsNotMade.includes(id)
        ? [...state.pointsNotMade, id]
        : state.pointsNotMade,
  };
}

/**
 * The state as it may be saved: without the spoken words when the session does not save its transcript.
 *
 * @param state          The state.
 * @param saveTranscript Whether the session saves its transcript.
 * @returns The state to save.
 * Called from: features/live/useCompass.ts; tests
 */
export function savableState(state: CompassState, saveTranscript: boolean): CompassState {
  if (saveTranscript) return state;
  const bare = { quote: '' };
  return {
    ...state,
    goals: state.goals.map((goal) => ({
      ...goal,
      evidence: goal.evidence.map((one) => ({ ...one, ...bare })),
    })),
    facts: state.facts.map((fact) => ({ ...fact, evidence: { ...fact.evidence, ...bare } })),
  };
}

/**
 * How many goals are achieved, of how many.
 *
 * @param state The state.
 * @returns The counts.
 * Called from: features/live/useCompass.ts, features/compass/*; tests
 */
export function goalProgress(state: Pick<CompassState, 'goals'>): { done: number; total: number } {
  return {
    done: state.goals.filter((goal) => goal.status === 'achieved').length,
    total: state.goals.length,
  };
}
