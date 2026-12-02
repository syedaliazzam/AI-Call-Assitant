/**
 * File: apps/web/src/core/compass/ask.ts
 * Purpose: Keeps a next question on screen (ADR-0171): picks one from the open goals' ready questions when the model's
 *          suggestions do not pass, writes the "why" line when it is missing, and tells when the talk has left a
 *          question's topic, so it can make room for another.
 * Used by: ./loop.ts
 * Depends on: ./similar.ts, ./calm.ts (isRealLine), @kite/shared
 * Architecture: docs/decisions/ADR-0171-compass-v2-live-automation.md
 *
 * Pure. Text is never logged.
 */
import {
  activeGoals,
  type CompassAskOption,
  type CompassGoal,
  type CompassLogEntry,
  type CompassPerson,
  type CompassStage,
  type CompassState,
} from '@kite/shared';
import { isRealLine } from './calm';
import type { SettledLine } from './lines';
import { onTopic, similarQuestions } from './similar';

/** After this many turns about something else, the question makes room for the next best. */
export const OFF_TOPIC_TURNS = 2;

/** What is asked when every other question was skipped. */
const LAST_QUESTION = 'What else should we cover before we finish?';

/** What nextQuestion() looks at. */
export interface NextQuestionInput {
  /** Every goal of the call. */
  goals: readonly CompassGoal[];
  /** The state. */
  state: Pick<CompassState, 'goals' | 'log' | 'people'>;
  /** The stage, for the why line. */
  stage?: CompassStage | undefined;
  /** Near the end: the closing goals come first. */
  closing: boolean;
  /** The goals that come first near the end. */
  closingGoalIds: readonly string[];
  /** Calm mode: only questions, never points to make. */
  questionsOnly?: boolean;
  /** Tracker mode: the owner or date an action lacks comes first. */
  tracker?: boolean;
  /** Not this one (it just left the screen). */
  not?: string | undefined;
}

/**
 * A title inside a sentence ("Budget" → "budget", "API limits" stays).
 *
 * @param title The title.
 * @returns The words.
 * Called from: genericQuestions(), whyLine()
 */
function inSentence(title: string): string {
  return /^\p{Lu}\p{Ll}/u.test(title) ? title[0]!.toLowerCase() + title.slice(1) : title;
}

/**
 * Questions for a goal that has none of its own left, in different words.
 *
 * @param goal The goal.
 * @returns The questions.
 * Called from: goalQuestions()
 */
function genericQuestions(goal: CompassGoal): string[] {
  const title = inSentence(goal.title);
  return [
    `What can you tell me about ${title}?`,
    `Could we come back to ${title} for a moment?`,
    `One thing I still want to understand: ${title}. How do you see it?`,
  ];
}

/**
 * Everything that can be asked (or said) for a goal, the best first.
 *
 * @param goal The goal.
 * @returns The texts.
 * Called from: nextQuestion(); tests
 */
export function goalQuestions(goal: CompassGoal): string[] {
  return goal.kind === 'say'
    ? [`Bring up: ${goal.title}`]
    : [...(goal.questions ?? []), ...genericQuestions(goal)];
}

/**
 * The "why" line: the situation and what is missing.
 *
 * @param goal  The goal.
 * @param state Where it stands.
 * @param stage The stage, when known.
 * @returns For example "Discovery: budget is still missing".
 * Called from: nextQuestion(), loop.ts; tests
 */
export function whyLine(
  goal: CompassGoal,
  state: { status?: string; note?: string | undefined } | undefined,
  stage?: CompassStage,
): string {
  const at = stage ? `${stage.title}: ` : '';
  if (state?.status === 'partial') {
    return `${at}${inSentence(goal.title)} is only partly clear${state.note ? ` (${state.note})` : ''}`;
  }
  return goal.kind === 'say'
    ? `${at}you have not mentioned ${inSentence(goal.title)} yet`
    : `${at}${inSentence(goal.title)} is still missing`;
}

/**
 * Questions for actions without an owner or a date (tracker mode).
 *
 * @param people The people.
 * @param goals  The goals (the question is filed under the actions goal).
 * @returns The questions.
 * Called from: nextQuestion(); tests
 */
export function actionQuestions(
  people: readonly CompassPerson[],
  goals: readonly CompassGoal[],
): CompassAskOption[] {
  const goal = goals.find((one) => one.id === 'actions') ?? activeGoals(goals)[0];
  if (!goal) return [];
  return people.flatMap((person) =>
    person.actions.flatMap((action): CompassAskOption[] => {
      const what = action.text.replace(/[.!?]+$/, '');
      if (!action.owner) {
        return [{ text: `Who takes "${what}"?`, goalId: goal.id, why: 'This action has no owner' }];
      }
      if (!action.due) {
        return [
          {
            text: `${action.owner}, by when: "${what}"?`,
            goalId: goal.id,
            why: 'This action has no date',
          },
        ];
      }
      return [];
    }),
  );
}

/**
 * The next question while goals are open: first what was never shown, asked or skipped; then what was shown and not
 * asked (the longest ago first); then what was asked and is still open. A skipped question never comes back.
 *
 * @param input See NextQuestionInput.
 * @returns The question, or null when no goal is open (or everything left was skipped).
 * Called from: ./loop.ts; tests
 */
export function nextQuestion(input: NextQuestionInput): CompassAskOption | null {
  const { state } = input;
  const status = new Map(state.goals.map((goal) => [goal.id, goal]));
  const open = activeGoals(input.goals).filter(
    (goal) =>
      status.get(goal.id)?.status !== 'achieved' && !(input.questionsOnly && goal.kind === 'say'),
  );
  const closing = new Set(input.closingGoalIds);
  const rank = (goal: CompassGoal) =>
    (input.closing && closing.has(goal.id) ? -100 : 0) + (goal.kind === 'say' ? 50 : 0);
  const ordered = [...open].sort((a, b) => rank(a) - rank(b) || a.priority - b.priority);
  const options: CompassAskOption[] = [
    ...(input.tracker ? actionQuestions(state.people, input.goals) : []),
    ...ordered.flatMap((goal) =>
      goalQuestions(goal).map((text) => ({
        text,
        goalId: goal.id,
        why: whyLine(goal, status.get(goal.id), input.stage),
      })),
    ),
  ].filter((option) => option.text !== input.not);
  // One candidate per goal before a second wording of any goal, and a goal that was already asked about (or skipped,
  // or left behind) after the others.
  const tried = (goalId: string) => state.log.filter((entry) => entry.goalId === goalId).length;
  const actions = new Set(
    (input.tracker ? actionQuestions(state.people, input.goals) : []).map((one) => one.text),
  );
  const spread = options
    .map((option, index) => ({
      option,
      // What an action lacks comes before any goal.
      round: actions.has(option.text)
        ? -1
        : options.slice(0, index).filter((one) => one.goalId === option.goalId).length +
          tried(option.goalId),
      index,
    }))
    .sort((a, b) => a.round - b.round || a.index - b.index)
    .map((one) => one.option);
  const like = (option: CompassAskOption, kind: CompassLogEntry['status']) =>
    state.log.filter(
      (entry) =>
        entry.status === kind &&
        (entry.text === option.text ||
          (entry.goalId === option.goalId && similarQuestions(entry.text, option.text))),
    );
  const allowed = spread.filter((option) => like(option, 'skipped').length === 0);
  const fresh = allowed.find(
    (option) => like(option, 'shown').length === 0 && like(option, 'used').length === 0,
  );
  if (fresh) return fresh;
  const shownAt = (option: CompassAskOption) =>
    Math.max(0, ...like(option, 'shown').map((entry) => entry.at));
  const unasked = allowed
    .filter((option) => like(option, 'used').length === 0)
    .sort((a, b) => shownAt(a) - shownAt(b))[0];
  const left = unasked ?? allowed[0];
  if (left) return left;
  // Every question of every open goal was skipped: one last, neutral one (unless it was skipped too).
  const first = ordered[0];
  return first && !state.log.some((entry) => entry.text === LAST_QUESTION)
    ? {
        text: LAST_QUESTION,
        goalId: first.id,
        why: whyLine(first, status.get(first.id), input.stage),
      }
    : null;
}

/** A turn: one speaker's consecutive real lines. */
interface Turn {
  /** Who. */
  speaker: SettledLine['speaker'];
  /** Their words. */
  text: string;
}

/**
 * How many of the newest turns in a row were about something else than the question on screen (backchannels such as
 * "okay" are no turn).
 *
 * @param lines    The settled lines, oldest first.
 * @param question The question's words, its goal's title, and when it was shown.
 * @returns The count.
 * Called from: ./loop.ts; tests
 */
export function offTopicTurns(
  lines: readonly SettledLine[],
  question: {
    /** The question. */
    text: string;
    /** Its goal's title. */
    title: string;
    /** When it was shown (Unix ms). */
    shownAt: number;
  },
): number {
  const turns: Turn[] = [];
  for (const line of lines) {
    if (line.tStart < question.shownAt || !isRealLine(line.text)) continue;
    const last = turns.at(-1);
    if (last && last.speaker === line.speaker) last.text += ` ${line.text}`;
    else turns.push({ speaker: line.speaker, text: line.text });
  }
  let count = 0;
  for (const turn of [...turns].reverse()) {
    if (onTopic(turn.text, question.text, question.title)) break;
    count += 1;
  }
  return count;
}
