/**
 * File: apps/web/src/core/compass/panel.ts
 * Purpose: What the Compass card shows (ADR-0166, ADR-0171): one plain object built from the plan and the running state,
 *          sent to the overlay as its own message, and the commands the overlay sends back.
 * Used by: src/core/compass/loop.ts, src/core/live/liveChannel.ts, src/features/compass/CompassCard.tsx,
 *          src/features/live/*
 * Depends on: @kite/shared, ./state.ts, ./stages.ts
 * Architecture: docs/decisions/ADR-0171-compass-v2-live-automation.md, ADR-0177 (the moment pop-up's fields)
 *
 * Pure. Stays inside this browser profile (the overlay's BroadcastChannel); text is never logged.
 */
import {
  activeGoals,
  type CompassAskNext,
  type CompassGoal,
  type CompassGoalKind,
  type CompassGoalState,
  type CompassGoalStatus,
  type CompassMode,
  type CompassSetup,
  type CompassStage,
  type CompassState,
  type CompassTalkingPoint,
  type CompassWarning,
} from '@kite/shared';
import { shortOfTime } from './ask';
import type { CalmState } from './calm';
import { headsUp } from './stages';
import { callGoals, goalProgress } from './state';

/**
 * Where Compass stands in a call.
 * - `listening`: on, nothing to show yet or between runs;
 * - `thinking`: a run is in flight;
 * - `paused`: two failures in a row, it resumes by itself;
 * - `off`: the user turned it off for this call;
 * - `disabled`: unavailable (no key, refused, no credit, a cap).
 */
export type CompassStatus = 'listening' | 'thinking' | 'paused' | 'off' | 'disabled';

/** Where the plan stands: being drafted, ready a moment ago, or nothing to say. */
export type CompassPlanNotice = 'drafting' | 'ready' | null;

/** A goal as the card shows it. */
export interface CompassPanelGoal {
  /** Its id. */
  id: string;
  /** Its title. */
  title: string;
  /** Learn or say. */
  kind: CompassGoalKind;
  /** Where it stands. */
  status: CompassGoalStatus;
  /** The captured answer ('' for none). */
  answer: string;
  /** The words that showed it ('' for none). */
  quote: string;
  /** A short note ('' for none). */
  note: string;
  /** Found in the call. */
  isNew: boolean;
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

/** An action as the card shows it (tracker mode). */
export interface CompassPanelAction {
  /** What. */
  text: string;
  /** Who ('' for nobody). */
  owner: string;
  /** By when ('' for no date). */
  due: string;
}

/** A person as the card shows them (tracker mode). */
export interface CompassPanelPerson {
  /** Their name. */
  name: string;
  /** They gave their update. */
  update: boolean;
  /** What blocks them ('' for nothing). */
  blocker: string;
  /** Their actions. */
  actions: CompassPanelAction[];
}

/**
 * A "Ready if it comes up" talking point that what they just said called for (the card's moment pop-up, ADR-0177).
 * The last three fields are optional: a window of an older version sends none.
 */
export interface CompassPanelSay extends Pick<CompassTalkingPoint, 'kind' | 'text' | 'file'> {
  /** The talking point's id. */
  id?: string;
  /** What they say that calls for it, from the plan (for example "They ask about price"). Never logged. */
  when?: string;
  /** When the loop showed it (Unix ms): the same point shown again later is a new moment. */
  shownAt?: number;
}

/** Everything the Compass card shows. */
export interface CompassPanel {
  /** Where Compass stands. */
  status: CompassStatus;
  /** How it behaves in this kind of meeting. */
  mode: CompassMode;
  /** The meeting goal. */
  goal: string;
  /** Active goals, in order. */
  goals: CompassPanelGoal[];
  /** The "Nice to have" goals. */
  nice: CompassPanelGoal[];
  /** Active goals achieved. */
  done: number;
  /** Active goals in all. */
  total: number;
  /** Titles of the active goals not achieved, the most important first. */
  missing: string[];
  /**
   * ADR-0176 "Still missing": the open must-haves, most important first (closing goals first when the meeting is
   * closing or short of time), each with what is still unclear when it is partly answered. Optional: a window of an
   * older version sends none.
   */
  stillMissing?: { title: string; note: string }[];
  /** ADR-0176: "Nice to have" goals still open (counted, not named). */
  niceOpen?: number;
  /** ADR-0176: fewer minutes left than the open must-haves need. */
  tight?: boolean;
  /** The stage's name ('' for none). */
  stage: string;
  /** Whole minutes used. */
  minutesUsed: number;
  /** The planned length, minutes. */
  plannedMinutes?: number;
  /** The suggested question. */
  askNext: CompassAskNext | null;
  /** The goal it fills ('' for none). */
  askGoal: string;
  /** The talking point ("Say this"), or null. */
  say: CompassPanelSay | null;
  /** Points not made yet, the most useful first. */
  points: string[];
  /** Facts, newest first. */
  facts: CompassPanelFact[];
  /** The people (tracker mode). */
  people: CompassPanelPerson[];
  /** The heads-up line. */
  warning: CompassWarning | null;
  /** Calm mode applies, and the user is answering: points replace the question. */
  calm: boolean;
  /** Where the plan stands. */
  plan: CompassPlanNotice;
  /** "Continue" is offered (the session's last call ended a short while ago). */
  canContinue: boolean;
  /** Nobody but the user has been heard (a conversation with the assistant). */
  practice: boolean;
  /** Grows each time the transcript hotkey is pressed, so the overlay shows or hides its left side. */
  switchCount: number;
}

/** What compassPanel() needs besides the plan and the state. */
export interface CompassPanelInput {
  /** Where Compass stands. */
  status: CompassStatus;
  /** Whole minutes used. */
  minutesUsed: number;
  /** Calm mode now. */
  calm: CalmState;
  /** The stage now. */
  stage: CompassStage | undefined;
  /** Somebody is wrapping up. */
  wrappingUp: boolean;
  /** Where the plan stands. */
  plan: CompassPlanNotice;
  /** "Continue" is offered. */
  canContinue: boolean;
  /** Nobody but the user has been heard. */
  practice: boolean;
  /** How often the transcript hotkey was pressed. */
  switchCount: number;
  /** ADR-0176: the meeting is closing (its closing goals come first in "Still missing"). */
  closing?: boolean;
}

/**
 * ADR-0176: the "Still missing" part of the card: the open must-haves in order of importance (their place in the
 * plan), closing goals first when the meeting is closing or short of time; how many "Nice to have" goals are open; and
 * whether time is short.
 *
 * @param open  The active goals not achieved, in the plan's order.
 * @param byId  Where each goal stands.
 * @param setup The plan in force.
 * @param input See CompassPanelInput.
 * @returns The fields.
 * Called from: compassPanel(); tests
 */
export function stillMissingOf(
  open: readonly CompassGoal[],
  byId: ReadonlyMap<string, CompassGoalState>,
  setup: CompassSetup,
  input: Pick<CompassPanelInput, 'minutesUsed' | 'closing'>,
): Pick<CompassPanel, 'stillMissing' | 'niceOpen' | 'tight'> {
  const tight = shortOfTime(open.length, input.minutesUsed, setup.plannedMinutes);
  const closingIds = setup.playbook?.closingGoalIds ?? [];
  const first = (goal: CompassGoal) =>
    (input.closing || tight) && closingIds.includes(goal.id) ? 0 : 1;
  const ordered = open
    .map((goal, index) => ({ goal, index }))
    .sort((a, b) => first(a.goal) - first(b.goal) || a.index - b.index)
    .map(({ goal }) => {
      const at = byId.get(goal.id);
      return { title: goal.title, note: at?.status === 'partial' ? (at.note ?? '') : '' };
    });
  const niceOpen = setup.goals.filter(
    (goal) => goal.nice && byId.get(goal.id)?.status !== 'achieved',
  ).length;
  return { stillMissing: ordered, niceOpen, tight };
}

/**
 * Builds the card's contents.
 *
 * @param setup The plan in force.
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
  const all = callGoals(setup.goals, state);
  const titles = new Map(all.map((goal) => [goal.id, goal.title]));
  const { done, total } = goalProgress(state, all);
  const planned = setup.plannedMinutes;
  const open = activeGoals(all).filter((goal) => byId.get(goal.id)?.status !== 'achieved');
  const row = (goal: CompassGoal): CompassPanelGoal => {
    const progress = byId.get(goal.id);
    return {
      id: goal.id,
      title: goal.title,
      kind: goal.kind,
      status: progress?.status ?? 'missing',
      answer: progress?.answer ?? '',
      quote: progress?.evidence[0]?.quote ?? '',
      note: progress?.note ?? '',
      isNew: goal.isNew === true,
    };
  };
  const point = state.say
    ? setup.plan?.talkingPoints.find((one) => one.id === state.say!.pointId)
    : undefined;
  return {
    status: input.status,
    mode: setup.playbook?.mode ?? 'lead',
    goal: setup.goal,
    goals: activeGoals(all).map(row),
    nice: all.filter((goal) => goal.nice).map(row),
    done,
    total,
    missing: open.map((goal) => goal.title),
    ...stillMissingOf(open, byId, setup, input),
    stage: input.stage?.title ?? '',
    minutesUsed: input.minutesUsed,
    ...(planned === undefined ? {} : { plannedMinutes: planned }),
    askNext: state.askNext,
    askGoal: state.askNext ? (titles.get(state.askNext.goalId) ?? '') : '',
    // ADR-0177: the point's id, its "when" and the moment it was shown let the card name what they said and time out.
    say:
      point && state.say
        ? {
            kind: point.kind,
            text: point.text,
            file: point.file,
            id: point.id,
            when: point.when,
            shownAt: state.say.shownAt,
          }
        : null,
    points: state.pointsNotMade.map((id) => titles.get(id) ?? '').filter((title) => title !== ''),
    facts: [...state.facts]
      .reverse()
      .map(({ key, value, evidence }) => ({ key, value, quote: evidence.quote })),
    people: state.people.map((person) => ({
      name: person.name,
      update: person.update,
      blocker: person.blocker,
      actions: person.actions.map(({ text, owner, due }) => ({ text, owner, due })),
    })),
    warning: headsUp({
      drift: state.warning,
      wrappingUp: input.wrappingUp,
      minutesUsed: input.minutesUsed,
      plannedMinutes: planned,
      open,
    }),
    calm: input.calm.calm && input.calm.answering,
    plan: input.plan,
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
   * 'skip': the question on screen, never again in this call; 'choose': another of its questions (text); 'tick' /
   * 'untick': a goal by hand (id); 'on' / 'off': Compass for this call; 'edit-plan': open the plan in the call window;
   * 'plan-seen': close "Plan ready"; 'continue' / 'continue-dismiss': the offer to carry on from the last call.
   */
  action:
    | 'skip'
    | 'choose'
    | 'tick'
    | 'untick'
    | 'on'
    | 'off'
    | 'edit-plan'
    | 'plan-seen'
    | 'continue'
    | 'continue-dismiss';
  /** The goal ('tick', 'untick'). */
  id?: string;
  /** The question ('choose'). Never logged. */
  text?: string;
}

/** Every action of a CompassCommand. */
const ACTIONS: readonly string[] = [
  'skip',
  'choose',
  'tick',
  'untick',
  'on',
  'off',
  'edit-plan',
  'plan-seen',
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
  if (command.action === 'tick' || command.action === 'untick') {
    return typeof command.id === 'string' && command.id.length > 0 && command.id.length <= 200;
  }
  if (command.action === 'choose') {
    return (
      typeof command.text === 'string' && command.text.length > 0 && command.text.length <= 400
    );
  }
  return true;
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
    Array.isArray(panel.nice) &&
    Array.isArray(panel.missing) &&
    Array.isArray(panel.facts) &&
    Array.isArray(panel.points) &&
    Array.isArray(panel.people) &&
    typeof panel.switchCount === 'number'
  );
}
