/**
 * File: apps/web/src/core/compass/panel.ts
 * Purpose: What the Compass card shows (ADR-0166): one plain object built from the setup and the running state, sent
 *          to the overlay as its own message, and the commands the overlay sends back.
 * Used by: src/core/compass/loop.ts, src/core/live/liveChannel.ts, src/features/compass/CompassCard.tsx,
 *          src/features/live/*
 * Depends on: @kite/shared, ./state.ts
 * Architecture: docs/decisions/ADR-0166-compass-overlay-panel.md
 *
 * Pure. Stays inside this browser profile (the overlay's BroadcastChannel); text is never logged.
 */
import type {
  CompassAskNext,
  CompassGoalKind,
  CompassGoalStatus,
  CompassSetup,
  CompassState,
  CompassWarning,
} from '@kite/shared';
import type { CalmState } from './calm';
import { goalProgress } from './state';

/**
 * Where Compass stands in a call.
 * - `listening`: on, nothing to show yet or between runs;
 * - `thinking`: a run is in flight;
 * - `paused`: two failures in a row, it resumes by itself;
 * - `off`: the user turned it off for this call;
 * - `disabled`: unavailable (no key, refused, no credit, a cap).
 */
export type CompassStatus = 'listening' | 'thinking' | 'paused' | 'off' | 'disabled';

/** A goal as the card shows it. */
export interface CompassPanelGoal {
  /** Its id. */
  id: string;
  /** Its label. */
  label: string;
  /** Learn or say. */
  kind: CompassGoalKind;
  /** Where it stands. */
  status: CompassGoalStatus;
  /** The words that showed it ('' for none). */
  quote: string;
  /** A short note ('' for none). */
  note: string;
}

/** A fact as the card shows it. */
export interface CompassPanelFact {
  /** Its name. */
  key: string;
  /** The fact. */
  value: string;
  /** Where it was said ('' for none). */
  quote: string;
}

/** Everything the Compass card shows. */
export interface CompassPanel {
  /** Where Compass stands. */
  status: CompassStatus;
  /** The meeting goal. */
  goal: string;
  /** Goals, in order. */
  goals: CompassPanelGoal[];
  /** Goals achieved. */
  done: number;
  /** Goals in all. */
  total: number;
  /** Whole minutes used. */
  minutesUsed: number;
  /** The planned length, minutes. */
  plannedMinutes?: number;
  /** The suggested question. */
  askNext: CompassAskNext | null;
  /** The goal it fills ('' for none). */
  askGoal: string;
  /** Points not made yet, the most useful first. */
  points: string[];
  /** Facts, newest first. */
  facts: CompassPanelFact[];
  /** The warning line. */
  warning: CompassWarning | null;
  /** Calm mode applies, and the user is answering: points replace the question. */
  calm: boolean;
  /** "Continue" is offered (the session's last call ended a short while ago). */
  canContinue: boolean;
  /** Nobody but the user has been heard (a conversation with the assistant). */
  practice: boolean;
  /** Grows each time the transcript hotkey is pressed, so the overlay switches its left tab. */
  switchCount: number;
}

/** Time warnings are shown in this last part of the planned time, minutes. */
const WARN_MINUTES = 10;

/**
 * The warning to show: the model's, else (near the planned end, with goals open) the time.
 *
 * @param state The state.
 * @param left  Minutes left, or null without a planned length.
 * @param open  Goals not achieved.
 * @returns The warning, or null.
 * Called from: compassPanel(); tests
 */
export function shownWarning(
  state: Pick<CompassState, 'warning'>,
  left: number | null,
  open: number,
): CompassWarning | null {
  if (state.warning) return state.warning;
  if (left === null || open === 0 || left > WARN_MINUTES) return null;
  const goals = `${open} ${open === 1 ? 'goal' : 'goals'} still open`;
  return {
    kind: 'time',
    text:
      left <= 0
        ? `The planned time is over, ${goals}`
        : `${left} ${left === 1 ? 'minute' : 'minutes'} left, ${goals}`,
  };
}

/** What compassPanel() needs besides the setup and the state. */
export interface CompassPanelInput {
  /** Where Compass stands. */
  status: CompassStatus;
  /** Whole minutes used. */
  minutesUsed: number;
  /** Calm mode now. */
  calm: CalmState;
  /** "Continue" is offered. */
  canContinue: boolean;
  /** Nobody but the user has been heard. */
  practice: boolean;
  /** How often the transcript hotkey was pressed. */
  switchCount: number;
}

/**
 * Builds the card's contents.
 *
 * @param setup The session's setup.
 * @param state The running state.
 * @param input See CompassPanelInput.
 * @returns The contents.
 * Called from: core/compass/loop.ts; tests
 */
export function compassPanel(
  setup: CompassSetup,
  state: CompassState,
  input: CompassPanelInput,
): CompassPanel {
  const byId = new Map(state.goals.map((goal) => [goal.id, goal]));
  const labels = new Map(setup.goals.map((goal) => [goal.id, goal.label]));
  const { done, total } = goalProgress(state);
  const planned = setup.plannedMinutes;
  const left = planned === undefined ? null : planned - input.minutesUsed;
  return {
    status: input.status,
    goal: setup.goal,
    goals: [...setup.goals]
      .sort((a, b) => (a.kind === b.kind ? a.priority - b.priority : a.kind === 'learn' ? -1 : 1))
      .map((goal) => {
        const progress = byId.get(goal.id);
        return {
          id: goal.id,
          label: goal.label,
          kind: goal.kind,
          status: progress?.status ?? 'missing',
          quote: progress?.evidence[0]?.quote ?? '',
          note: progress?.note ?? '',
        };
      }),
    done,
    total,
    minutesUsed: input.minutesUsed,
    ...(planned === undefined ? {} : { plannedMinutes: planned }),
    askNext: state.askNext,
    askGoal: state.askNext ? (labels.get(state.askNext.goalId) ?? '') : '',
    points: state.pointsNotMade.map((id) => labels.get(id) ?? '').filter((label) => label !== ''),
    facts: [...state.facts]
      .reverse()
      .map(({ key, value, evidence }) => ({ key, value, quote: evidence.quote })),
    warning: shownWarning(state, left, total - done),
    calm: input.calm.calm && input.calm.answering,
    canContinue: input.canContinue,
    practice: input.practice,
    switchCount: input.switchCount,
  };
}

/** What the user can do in the Compass card, from the overlay or the call window. */
export interface CompassCommand {
  /** Command type. */
  type: 'compass';
  /**
   * 'used' / 'skip': the question on screen; 'undo': a goal (id); 'refresh': look again now; 'on' / 'off': Compass
   * for this call; 'continue' / 'continue-dismiss': the offer to carry on from the last call.
   */
  action: 'used' | 'skip' | 'undo' | 'refresh' | 'on' | 'off' | 'continue' | 'continue-dismiss';
  /** The goal ('undo'). */
  id?: string;
  /** The wording used ('used'), when it was an alternative. Never logged. */
  text?: string;
}

/** Every action of a CompassCommand. */
const ACTIONS: readonly string[] = [
  'used',
  'skip',
  'undo',
  'refresh',
  'on',
  'off',
  'continue',
  'continue-dismiss',
];

/**
 * Whether a received value is a Compass command.
 *
 * @param value A received value (its type is 'compass').
 * @returns True for a CompassCommand.
 * Called from: isCommand() in core/live/liveChannel.ts; tests
 */
export function isCompassCommand(value: unknown): value is CompassCommand {
  const command = value as Partial<CompassCommand> | null;
  if (!command || command.type !== 'compass' || !ACTIONS.includes(String(command.action))) {
    return false;
  }
  if (command.action === 'undo') {
    return typeof command.id === 'string' && command.id.length > 0 && command.id.length <= 200;
  }
  return (
    command.text === undefined || (typeof command.text === 'string' && command.text.length <= 400)
  );
}

/**
 * Whether a received value looks like a Compass panel (the fields the card reads), or null (Compass is not in the
 * call).
 *
 * @param value A received value.
 * @returns True for a panel or null.
 * Called from: openLiveChannel() in core/live/liveChannel.ts; tests
 */
export function isCompassPanel(value: unknown): value is CompassPanel | null {
  if (value === null) return true;
  const panel = value as Partial<CompassPanel> | undefined;
  return (
    !!panel &&
    typeof panel.status === 'string' &&
    typeof panel.goal === 'string' &&
    Array.isArray(panel.goals) &&
    Array.isArray(panel.facts) &&
    Array.isArray(panel.points) &&
    typeof panel.switchCount === 'number'
  );
}
