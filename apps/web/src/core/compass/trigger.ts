/**
 * File: apps/web/src/core/compass/trigger.ts
 * Purpose: Decides when Compass runs (ADR-0165), in code only: when a turn ends with enough new words, at most every
 *          30 s during continuous talk, at the time checkpoints, and when the user acts; never while an answer is
 *          waiting for its first word, one run at a time, never past the caps, never while paused after failures.
 * Used by: src/features/live/useCompass.ts
 * Depends on: @kite/shared (CompassTrigger, COMPASS_LIMITS)
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md
 *
 * Pure: the caller gives the clock and what it sees, and carries out the run.
 */
import { COMPASS_LIMITS, type CompassTrigger } from '@kite/shared';

/** The fewest new settled words a run is worth. */
export const MIN_NEW_WORDS = 12;

/** The shortest time between two runs started by turns, ms. */
export const MIN_GAP_MS = 8_000;

/** During continuous talk: at most one run in this long, ms. */
export const CONTINUOUS_MS = 30_000;

/**
 * How long one run may take, ms. ADR-0175: 8 s (was 12 s): a run that is still writing then is given up, what it
 * applied stays, and the next run is smaller (core/compass/loop.ts).
 */
export const RUN_LIMIT_MS = 8_000;

/** After this many failures in a row, Compass pauses. */
export const FAILURES_TO_PAUSE = 2;

/** How long it pauses, ms. */
export const PAUSE_MS = 2 * 60_000;

/** The engine's memory. */
export interface TriggerState {
  /** Runs started in this call. */
  runs: number;
  /** When the last run started (Unix ms), or null. */
  lastRunAt: number | null;
  /** True while a run is in flight. */
  running: boolean;
  /** A turn ended during the run: one follow-up run starts when it finishes. */
  followUp: boolean;
  /** The last ended turn already acted on (its key). */
  handledTurn: string;
  /** Time checkpoints already run or passed. */
  checkpoints: readonly CompassTrigger[];
  /** The user's action waiting for a run, or null. */
  action: 'user-action' | 'refresh' | null;
  /** Failures in a row. */
  failures: number;
  /** Paused until (Unix ms), or null. */
  pausedUntil: number | null;
}

/** What the caller sees now. */
export interface TriggerInput {
  /** The clock (Unix ms). */
  now: number;
  /** When the call connected (Unix ms). */
  startedAt: number;
  /** The planned length, minutes, when given. */
  plannedMinutes?: number | undefined;
  /** New settled words since the last run. */
  newWords: number;
  /**
   * The newest ended turn's key (for example its last line's id and length), or '' while someone is still speaking
   * or nothing is settled.
   */
  endedTurn: string;
  /** True while an answer request waits for its first word. */
  answerWaiting: boolean;
}

/**
 * The memory at the start of a call.
 *
 * @returns The state.
 * Called from: features/live/useCompass.ts; tests
 */
export function emptyTrigger(): TriggerState {
  return {
    runs: 0,
    lastRunAt: null,
    running: false,
    followUp: false,
    handledTurn: '',
    checkpoints: [],
    action: null,
    failures: 0,
    pausedUntil: null,
  };
}

/**
 * The time checkpoints of a call that have been reached, oldest first: halfway, 10 minutes before the planned end
 * and 2 minutes before it (those that fall inside the call).
 *
 * @param input The clock, the start and the planned length.
 * @returns The checkpoints.
 * Called from: nextRun(); tests
 */
export function reachedCheckpoints(
  input: Pick<TriggerInput, 'now' | 'startedAt' | 'plannedMinutes'>,
): CompassTrigger[] {
  const planned = input.plannedMinutes;
  if (!planned) return [];
  const used = (input.now - input.startedAt) / 60_000;
  const points: { at: number; name: CompassTrigger }[] = [
    { at: planned / 2, name: 'checkpoint-half' },
    { at: planned - 10, name: 'checkpoint-10' },
    { at: planned - 2, name: 'checkpoint-2' },
  ];
  return points
    .filter((point) => point.at >= 1 && used >= point.at)
    .sort((a, b) => a.at - b.at)
    .map((point) => point.name);
}

/** What to do now. */
export interface TriggerDecision {
  /** The run to start, or null. */
  run: CompassTrigger | null;
  /** The memory after this look. */
  state: TriggerState;
}

/**
 * Decides whether a run starts now. The caller calls started() when it starts one.
 *
 * @param state The memory.
 * @param input What the caller sees.
 * @returns See TriggerDecision.
 * Called from: features/live/useCompass.ts; tests
 */
export function nextRun(state: TriggerState, input: TriggerInput): TriggerDecision {
  const turnEnded = input.endedTurn !== '' && input.endedTurn !== state.handledTurn;
  // A turn that ends during a run is merged into one follow-up.
  if (state.running) {
    return { run: null, state: turnEnded ? { ...state, followUp: true } : state };
  }
  if (state.pausedUntil !== null && input.now < state.pausedUntil) return { run: null, state };
  if (state.runs >= COMPASS_LIMITS.runsPerCall) return { run: null, state };
  // Never while the user waits for an answer's first word.
  if (input.answerWaiting) return { run: null, state };
  if (state.action) return { run: state.action, state };
  const due = reachedCheckpoints(input).filter((name) => !state.checkpoints.includes(name));
  if (due.length > 0) {
    // Several at once (a reconnect late in a call): the newest one counts for all.
    return { run: due.at(-1)!, state: { ...state, checkpoints: [...state.checkpoints, ...due] } };
  }
  if (input.newWords < MIN_NEW_WORDS) return { run: null, state };
  const since = state.lastRunAt === null ? Infinity : input.now - state.lastRunAt;
  if (turnEnded && (state.followUp || since >= MIN_GAP_MS)) return { run: 'turn-end', state };
  // Nobody has stopped talking: at most every 30 s, counted from the call's start before the first run.
  const talking = input.now - (state.lastRunAt ?? input.startedAt);
  if (!turnEnded && talking >= CONTINUOUS_MS) return { run: 'continuous', state };
  return { run: null, state };
}

/**
 * Notes that a run started.
 *
 * @param state The memory.
 * @param input What the caller saw.
 * @returns The new memory.
 * Called from: features/live/useCompass.ts; tests
 */
export function started(
  state: TriggerState,
  input: Pick<TriggerInput, 'now' | 'endedTurn'>,
): TriggerState {
  return {
    ...state,
    runs: state.runs + 1,
    lastRunAt: input.now,
    running: true,
    followUp: false,
    handledTurn: input.endedTurn === '' ? state.handledTurn : input.endedTurn,
    action: null,
    pausedUntil: null,
  };
}

/**
 * Notes that a run ended. Two failures in a row pause Compass for PAUSE_MS.
 *
 * @param state The memory.
 * @param ok    Whether it gave a usable reply.
 * @param now   The clock (Unix ms).
 * @returns The new memory.
 * Called from: features/live/useCompass.ts; tests
 */
export function ended(state: TriggerState, ok: boolean, now: number): TriggerState {
  const failures = ok ? 0 : state.failures + 1;
  const pause = failures >= FAILURES_TO_PAUSE;
  return {
    ...state,
    running: false,
    failures: pause ? 0 : failures,
    pausedUntil: pause ? now + PAUSE_MS : null,
  };
}

/**
 * Notes a user action (Used, Skip, Undo, Refresh): the next look runs. A Refresh ends a pause.
 *
 * @param state  The memory.
 * @param action What the user did.
 * @returns The new memory.
 * Called from: features/live/useCompass.ts; tests
 */
export function userActed(state: TriggerState, action: 'user-action' | 'refresh'): TriggerState {
  return {
    ...state,
    action: state.action === 'refresh' ? 'refresh' : action,
    ...(action === 'refresh' ? { pausedUntil: null, failures: 0 } : {}),
  };
}
