/**
 * File: apps/web/src/core/compass/ask.ts
 * Purpose: Keeps a next question on screen (ADR-0171): picks one from the open goals' ready questions when the model's
 *          suggestions do not pass, writes the "why" line when it is missing, and tells when the talk has left a
 *          question's topic, so it can make room for another. ADR-0176: code picks the goal to ask about (pickTargets)
 *          and the model only words its question; the meeting is closing when the open must-haves need more time
 *          than is left.
 * Used by: ./loop.ts
 * Depends on: ./similar.ts, ./calm.ts (isRealLine), @kite/shared
 * Architecture: docs/decisions/ADR-0171-compass-v2-live-automation.md, ADR-0176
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
import { onTopic, similarQuestions, topicWords } from './similar';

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

/** ADR-0176: how long a goal whose question was asked rests before it is the target again (unless they answer). */
export const ASKED_COOLDOWN_MS = 3 * 60_000;

/** ADR-0176: how long a goal whose question was skipped rests. */
export const SKIPPED_COOLDOWN_MS = 5 * 60_000;

/** ADR-0176: minutes each open must-have needs: with less time left than this, the meeting is closing. */
export const MINUTES_PER_GOAL = 2;

/** What pickTargets() looks at. */
export interface TargetInput extends NextQuestionInput {
  /** The settled lines (the last turns decide what the talk is about). */
  lines: readonly SettledLine[];
  /** The clock (Unix ms). */
  now: number;
  /** The goal whose question just left the screen unasked (the talk moved on): it rests a while. */
  rest?: string;
}

/** A target and its score (higher first). */
interface Scored {
  /** The question for the goal. */
  option: CompassAskOption;
  /** Its score. */
  score: number;
}

/**
 * The text of the last two turns.
 *
 * @param lines The settled lines.
 * @returns Their words.
 * Called from: pickTargets()
 */
function lastTurnsText(lines: readonly SettledLine[]): string {
  const turns: string[] = [];
  let speaker: string | null = null;
  for (const line of [...lines].reverse()) {
    if (!isRealLine(line.text)) continue;
    if (line.speaker !== speaker) {
      if (turns.length === 2) break;
      turns.push('');
      speaker = line.speaker;
    }
    turns[turns.length - 1] = `${line.text} ${turns.at(-1)}`;
  }
  return turns.join(' ');
}

/**
 * ADR-0176: whether the meeting is short of time: fewer minutes left than the open must-haves need.
 *
 * @param openMust       How many must-haves are still open.
 * @param minutesUsed    Minutes used.
 * @param plannedMinutes The planned length, if any.
 * @returns True when it is time to close.
 * Called from: loop.ts (closing), panel.ts (the "Still missing" line); tests
 */
export function shortOfTime(
  openMust: number,
  minutesUsed: number,
  plannedMinutes: number | undefined,
): boolean {
  if (!plannedMinutes || openMust === 0) return false;
  return plannedMinutes - minutesUsed < openMust * MINUTES_PER_GOAL;
}

/**
 * The question to ask for a goal: its first ready question not shown or asked yet; for a goal only partly answered,
 * one about what is still unclear; else the one shown longest ago; else a plain one.
 *
 * @param goal   The goal.
 * @param status Where it stands.
 * @param log    The suggestion log.
 * @param not    Not this text.
 * @returns The question.
 * Called from: pickTargets()
 */
function questionFor(
  goal: CompassGoal,
  status: { status?: string; note?: string } | undefined,
  log: readonly CompassLogEntry[],
  not: string | undefined,
): string {
  const asked = (text: string) =>
    log.some(
      (entry) =>
        entry.goalId === goal.id &&
        entry.status !== 'shown' &&
        (entry.text === text || similarQuestions(entry.text, text)),
    );
  const shownAt = (text: string) =>
    Math.max(
      0,
      ...log
        .filter((entry) => entry.goalId === goal.id && similarQuestions(entry.text, text))
        .map((entry) => entry.at),
    );
  if (goal.kind === 'say') return `Bring up: ${goal.title}`;
  if (status?.status === 'partial' && status.note) {
    const follow = `Could you say a bit more about ${inSentence(goal.title)}: ${status.note.replace(/[.?!]+$/, '')}?`;
    if (!asked(follow) && follow !== not) return follow;
  }
  const ready = (goal.questions ?? []).filter((text) => text !== not && !asked(text));
  const fresh = ready.find((text) => shownAt(text) === 0);
  if (fresh) return fresh;
  const oldest = [...ready].sort((a, b) => shownAt(a) - shownAt(b))[0];
  return (
    oldest ??
    genericQuestions(goal).find((text) => text !== not && !asked(text)) ??
    genericQuestions(goal)[0]!
  );
}

/**
 * ADR-0176: the goals to ask about now, best first, one question each. Code chooses the goal; the model only words its
 * question. A must-have's place in the plan counts most; a goal partly answered or still missing, one the talk is on
 * now, and (when closing or short of time) a closing goal come forward; a goal just asked or skipped rests a while; a
 * point to make comes forward only when the talk is on it or at the end. "Nice to have" goals are asked only when every
 * must-have is covered. In tracker mode what an action lacks (owner, date) comes first.
 *
 * @param input See TargetInput.
 * @returns The questions, best first (empty when nothing is open).
 * Called from: ./loop.ts; tests
 */
export function pickTargets(input: TargetInput): CompassAskOption[] {
  const { state, now } = input;
  const status = new Map(state.goals.map((goal) => [goal.id, goal]));
  const open = (goal: CompassGoal) =>
    status.get(goal.id)?.status !== 'achieved' && !(input.questionsOnly && goal.kind === 'say');
  const active = activeGoals(input.goals);
  const mustOpen = active.filter(open);
  // "Nice to have" only once every must-have is covered.
  const pool =
    mustOpen.length > 0 ? mustOpen : input.goals.filter((goal) => goal.nice && open(goal));
  const talk = topicWords(lastTurnsText(input.lines));
  const closing = new Set(input.closingGoalIds);
  const scored: Scored[] = pool.map((goal) => {
    const at = status.get(goal.id);
    const place = Math.max(0, active.indexOf(goal));
    const wanted = topicWords(`${goal.title} ${(goal.questions ?? []).join(' ')}`);
    const shared = [...wanted].filter((word) => talk.has(word)).length;
    const onTopic = wanted.size > 0 && shared >= Math.min(2, wanted.size);
    const entries = state.log.filter((entry) => entry.goalId === goal.id);
    const recently = (kind: CompassLogEntry['status'], ms: number) =>
      entries.some((entry) => entry.status === kind && now - entry.at <= ms);
    const shownOnly = entries.filter((entry) => entry.status === 'shown').length;
    let score = 100 - place * 6;
    if (goal.source.kind === 'suggested') score -= 15;
    score += at?.status === 'partial' ? 30 : 20;
    if (onTopic) score += 40;
    if (goal.kind === 'say' && !onTopic && !input.closing) score -= 40;
    if (input.closing && closing.has(goal.id)) score += 100;
    if (recently('used', ASKED_COOLDOWN_MS)) score -= 60;
    if (recently('skipped', SKIPPED_COOLDOWN_MS)) score -= 80;
    if (shownOnly >= 2) score -= 30;
    if (goal.id === input.rest) score -= 50;
    const text = questionFor(goal, at, state.log, input.not);
    return {
      option: { text, goalId: goal.id, why: whyLine(goal, at, input.stage) },
      score,
    };
  });
  const ordered = scored
    .sort((a, b) => b.score - a.score)
    .map((one) => one.option)
    // A question the user skipped never comes back as it was.
    .filter(
      (option) =>
        !state.log.some(
          (entry) =>
            entry.status === 'skipped' &&
            entry.goalId === option.goalId &&
            similarQuestions(entry.text, option.text),
        ),
    );
  return [...(input.tracker ? actionQuestions(state.people, input.goals) : []), ...ordered].filter(
    (option) => option.text !== input.not,
  );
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
