/**
 * File: apps/web/src/core/compass/validate.ts
 * Purpose: Checks everything Compass writes before any of it is shown or kept (ADR-0165, ADR-0171): quotes must be in
 *          the exact text of the line they name, said by the side a goal's completedBy allows and not one of its
 *          "does not count" examples; unknown goals are dropped, sizes are enforced, and a question is dropped when it
 *          is unsure, answered, repeated, skipped, or held by calm mode. Also the after-call results (ADR-0172).
 * Used by: ./loop.ts, ./ask.ts, src/core/compass/afterCall.ts
 * Depends on: @kite/shared, ./partial.ts, ./similar.ts
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md, ADR-0171
 *
 * Pure. Text is never logged: dropped parts are counted by reason only.
 */
import {
  cleanGoalId,
  COMPASS_LIMITS,
  sameGoalId,
  type CompassAction,
  type CompassAskNextReply,
  type CompassAskOption,
  type CompassDiscovery,
  type CompassFactChange,
  type CompassGoal,
  type CompassGoalChange,
  type CompassGoalStatus,
  type CompassLine,
  type CompassLogEntry,
  type CompassPersonChange,
  type CompassResults,
  type CompassSayReply,
  type CompassState,
  type CompassTalkingPoint,
  type CompassWarning,
  type Evidence,
} from '@kite/shared';
import { completeMembers } from './partial';
import { comparable, matchesNotCount, numbersFrom, similarQuestions } from './similar';

/** The least sure a suggested question may be. */
export const MIN_CONFIDENCE = 0.6;

/** The on-device speech engine is less certain, so a question must be surer. */
export const MIN_CONFIDENCE_ON_DEVICE = 0.7;

/** A question like one shown this recently for the same goal is a repeat, ms (ADR-0176: was 10 minutes for any goal). */
export const REPEAT_WINDOW_MS = 3 * 60_000;

/** ADR-0175: the most alternatives a question keeps (one suggestion and two others on the card). */
export const MAX_ALTERNATIVES = 2;

/** Why a question was not shown. */
export type AskDropReason =
  'shape' | 'unknown-goal' | 'confidence' | 'achieved' | 'repeat' | 'skipped' | 'calm';

/** Counts of what was dropped, by reason (for the call log; no text). */
export type DropCounts = Record<string, number>;

/** A line a run sent. */
export interface SentLine {
  /** Its words. Never logged. */
  text: string;
  /** Who spoke. */
  speaker: CompassLine['speaker'];
}

/** The lines a run sent, by id. */
export type SentLines = ReadonlyMap<string, SentLine>;

/**
 * The lines a run sent, by id, for the checks.
 *
 * @param groups The groups of lines sent (recent, new, recheck).
 * @returns Their texts and speakers by id.
 * Called from: features/live/useCompass.ts, checkResults(); tests
 */
export function sentLines(...groups: readonly (readonly CompassLine[])[]): SentLines {
  return new Map(
    groups.flat().map((line) => [line.id, { text: line.text, speaker: line.speaker }]),
  );
}

/**
 * One evidence item, when its quote really is in the line it names.
 *
 * @param value A received value.
 * @param lines The lines sent.
 * @returns The evidence (the quote cut to its limit), or null.
 * Called from: checkGoalChanges(), checkFacts(), checkResults(); tests
 */
export function checkEvidence(value: unknown, lines: SentLines): Evidence | null {
  const evidence = value as Partial<Evidence> | null;
  if (!evidence || typeof evidence.lineId !== 'string' || typeof evidence.quote !== 'string') {
    return null;
  }
  const line = lines.get(evidence.lineId);
  const quote = comparable(evidence.quote);
  if (line === undefined || quote === '' || quote.length > COMPASS_LIMITS.quote) return null;
  return comparable(line.text).includes(quote) ? { lineId: evidence.lineId, quote } : null;
}

/**
 * A goal's evidence that may count: real quotes, from the side the goal allows, and (for an achieved goal) not one of
 * the examples that must not tick it.
 *
 * @param value    The received list.
 * @param goal     The goal.
 * @param achieved True when the goal would be achieved by it.
 * @param lines    The lines sent.
 * @param drops    Counts what is dropped.
 * @returns The evidence that counts.
 * Called from: checkGoalChanges(), checkResults(); tests
 */
export function goalEvidence(
  value: unknown,
  goal: Pick<CompassGoal, 'completedBy' | 'notCount'>,
  achieved: boolean,
  lines: SentLines,
  drops: DropCounts = {},
): Evidence[] {
  const real = (Array.isArray(value) ? value : [])
    .map((one) => checkEvidence(one, lines))
    .filter((one): one is Evidence => one !== null);
  if (real.length === 0) {
    drop(drops, 'quote');
    return [];
  }
  const side = real.filter(
    (one) => goal.completedBy === 'either' || lines.get(one.lineId)?.speaker === goal.completedBy,
  );
  if (side.length === 0) {
    drop(drops, 'side');
    return [];
  }
  const counted = achieved
    ? side.filter((one) => !matchesNotCount(one.quote, goal.notCount ?? []))
    : side;
  if (counted.length === 0) drop(drops, 'not-count');
  return counted;
}

/**
 * A captured answer: short, and with no number its quotes do not hold.
 *
 * @param value    The received answer.
 * @param evidence The goal's evidence.
 * @returns The answer, or ''.
 * Called from: checkGoalChanges(), checkResults(); tests
 */
export function checkAnswer(value: unknown, evidence: readonly Evidence[]): string {
  const answer = short(value, COMPASS_LIMITS.answer);
  return numbersFrom(answer, evidence.map((one) => one.quote).join(' ')) ? answer : '';
}

/**
 * Whether a value is a goal status.
 *
 * @param value A received value.
 * @returns True for a status.
 * Called from: checkGoalChanges(), checkResults()
 */
function isStatus(value: unknown): value is CompassGoalStatus {
  return value === 'missing' || value === 'partial' || value === 'achieved';
}

/**
 * Text cut to a limit, on one line.
 *
 * @param value A received value.
 * @param chars The limit.
 * @returns The text ('' for anything that is not text).
 * Called from: the checks below
 */
function short(value: unknown, chars: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, chars) : '';
}

/**
 * Counts a dropped part.
 *
 * @param drops  The counts.
 * @param reason Why.
 * Called from: the checks below
 */
function drop(drops: DropCounts, reason: string): void {
  drops[reason] = (drops[reason] ?? 0) + 1;
}

/**
 * The goal changes that may be applied: known goals with a status and at least one real quote.
 *
 * @param value The received list.
 * @param goals The setup's goals.
 * @param lines The lines sent.
 * @param drops Counts what is dropped.
 * @returns The changes.
 * Called from: readLiveReply(); tests
 */
export function checkGoalChanges(
  value: unknown,
  goals: readonly CompassGoal[],
  lines: SentLines,
  drops: DropCounts = {},
): CompassGoalChange[] {
  if (!Array.isArray(value)) return [];
  const changes: CompassGoalChange[] = [];
  for (const item of value as Partial<CompassGoalChange>[]) {
    // ADR-0176: an id is read with or without the brackets the goal list shows around it.
    const goal =
      item && typeof item.id === 'string'
        ? goals.find((one) => sameGoalId(item.id!, one.id))
        : undefined;
    if (!item || !goal) {
      drop(drops, 'unknown-goal');
      continue;
    }
    if (!isStatus(item.status)) {
      drop(drops, 'shape');
      continue;
    }
    // A goal going back quotes whoever corrected it: only the quote must be real.
    const evidence = goalEvidence(
      item.evidence,
      item.correction === true ? { completedBy: 'either' } : goal,
      item.status === 'achieved',
      lines,
      drops,
    ).slice(0, 2);
    if (evidence.length === 0) continue;
    changes.push({
      id: goal.id,
      status: item.status,
      correction: item.correction === true,
      evidence,
      note: short(item.note, COMPASS_LIMITS.note),
      answer: checkAnswer(item.answer, evidence),
    });
  }
  return changes;
}

/**
 * The facts that may be kept: a name, a value and a real quote.
 *
 * @param value The received list.
 * @param lines The lines sent.
 * @param drops Counts what is dropped.
 * @returns The facts.
 * Called from: readLiveReply(), checkResults(); tests
 */
export function checkFacts(
  value: unknown,
  lines: SentLines,
  drops: DropCounts = {},
): CompassFactChange[] {
  if (!Array.isArray(value)) return [];
  const facts: CompassFactChange[] = [];
  for (const item of value as Partial<CompassFactChange>[]) {
    const key = short(item?.key, COMPASS_LIMITS.factKey);
    const fact = short(item?.value, COMPASS_LIMITS.factValue);
    if (key === '' || fact === '') {
      drop(drops, 'shape');
      continue;
    }
    const evidence = checkEvidence(item.evidence, lines);
    if (!evidence) {
      drop(drops, 'quote');
      continue;
    }
    facts.push({ key, value: fact, evidence });
  }
  return facts.slice(0, COMPASS_LIMITS.facts);
}

/**
 * The goal found in the call that may be added: words, a question, and the other side's own words. Never one like a
 * goal that exists.
 *
 * @param value The received list.
 * @param goals Every goal of the call.
 * @param lines The lines sent.
 * @param drops Counts what is dropped.
 * @returns The discovery, or null.
 * Called from: loop.ts; tests
 */
export function checkDiscovery(
  value: unknown,
  goals: readonly CompassGoal[],
  lines: SentLines,
  drops: DropCounts = {},
): CompassDiscovery | null {
  const item = (Array.isArray(value) ? value[0] : undefined) as
    Partial<CompassDiscovery> | undefined;
  if (!item) return null;
  const title = short(item.title, COMPASS_LIMITS.title);
  if (title === '') {
    drop(drops, 'new-shape');
    return null;
  }
  const evidence = checkEvidence(item.evidence, lines);
  if (!evidence || lines.get(evidence.lineId)?.speaker !== 'them') {
    drop(drops, 'new-quote');
    return null;
  }
  if (goals.some((goal) => similarQuestions(goal.title, title))) {
    drop(drops, 'new-known');
    return null;
  }
  return {
    title,
    doneWhen: short(item.doneWhen, COMPASS_LIMITS.doneWhen),
    question: short(item.question, COMPASS_LIMITS.readyQuestion),
    evidence,
  };
}

/**
 * Where the user asked the question on screen, when that really is their own line.
 *
 * @param value The received evidence.
 * @param lines The lines sent.
 * @returns The evidence, or null.
 * Called from: loop.ts; tests
 */
export function checkAskUsed(value: unknown, lines: SentLines): Evidence | null {
  const evidence = checkEvidence(value, lines);
  return evidence && lines.get(evidence.lineId)?.speaker === 'you' ? evidence : null;
}

/**
 * A talking point that may be shown: one of the plan's, called for by the other side's own words.
 *
 * @param value  The received value.
 * @param points The plan's talking points.
 * @param lines  The lines sent.
 * @param drops  Counts what is dropped.
 * @returns The talking point and the words, or null.
 * Called from: loop.ts; tests
 */
export function checkSay(
  value: unknown,
  points: readonly CompassTalkingPoint[],
  lines: SentLines,
  drops: DropCounts = {},
): CompassSayReply | null {
  const item = value as Partial<CompassSayReply> | null;
  if (!item || !points.some((point) => point.id === item.pointId)) {
    if (item) drop(drops, 'say-unknown');
    return null;
  }
  const evidence = checkEvidence(item.evidence, lines);
  if (!evidence || lines.get(evidence.lineId)?.speaker !== 'them') {
    drop(drops, 'say-quote');
    return null;
  }
  return { pointId: item.pointId!, evidence };
}

/**
 * Agreed actions: words and a real quote.
 *
 * @param value The received list.
 * @param lines The lines sent.
 * @param drops Counts what is dropped.
 * @returns The actions.
 * Called from: checkPeople(), checkResults(); tests
 */
export function checkActions(
  value: unknown,
  lines: SentLines,
  drops: DropCounts = {},
): CompassAction[] {
  return (Array.isArray(value) ? value : []).flatMap((item: Partial<CompassAction> | null) => {
    const text = short(item?.text, COMPASS_LIMITS.action);
    const evidence = checkEvidence(item?.evidence, lines);
    if (text === '' || !evidence) {
      drop(drops, 'action-quote');
      return [];
    }
    return [
      {
        text,
        owner: short(item?.owner, COMPASS_LIMITS.person),
        due: short(item?.due, COMPASS_LIMITS.person),
        evidence,
      },
    ];
  });
}

/**
 * The people's news (tracker mode): a name and a real quote each.
 *
 * @param value The received list.
 * @param lines The lines sent.
 * @param drops Counts what is dropped.
 * @returns The news.
 * Called from: loop.ts; tests
 */
export function checkPeople(
  value: unknown,
  lines: SentLines,
  drops: DropCounts = {},
): CompassPersonChange[] {
  return (Array.isArray(value) ? value : []).flatMap(
    (item: Partial<CompassPersonChange> | null) => {
      const name = short(item?.name, COMPASS_LIMITS.person);
      const evidence = checkEvidence(item?.evidence, lines);
      if (name === '' || !evidence) {
        drop(drops, 'person-quote');
        return [];
      }
      return [
        {
          name,
          update: item?.update === true,
          blocker: short(item?.blocker, COMPASS_LIMITS.note),
          evidence,
          actions: checkActions(item?.actions, lines, drops).slice(0, COMPASS_LIMITS.actions),
        },
      ];
    },
  );
}

/** What a question is checked against. */
export interface AskContext {
  /** The setup's goals. */
  goals: readonly CompassGoal[];
  /** The state, after this reply's goal changes. */
  state: Pick<CompassState, 'goals' | 'askNext' | 'log'>;
  /** Calm mode holds new suggestions now. */
  hold: boolean;
  /** The on-device speech engine writes the transcript. */
  onDevice: boolean;
  /** The clock (Unix ms). */
  now: number;
}

/** A question to check: how sure it is counts only for the model's own main question. */
export type AskToCheck = CompassAskOption & {
  /** How sure the model is (absent: not judged). */
  confidence?: number;
};

/**
 * Why a question must not be shown, or null when it may be.
 *
 * @param ask     The question.
 * @param context See AskContext.
 * @returns The reason, or null.
 * Called from: checkAskNext(); tests
 */
export function askDropReason(
  ask: AskToCheck,
  context: AskContext,
): Exclude<AskDropReason, 'shape'> | null {
  const { state, goals, now } = context;
  if (!goals.some((goal) => goal.id === ask.goalId)) return 'unknown-goal';
  if (context.hold) return 'calm';
  const least = context.onDevice ? MIN_CONFIDENCE_ON_DEVICE : MIN_CONFIDENCE;
  if (ask.confidence !== undefined && !(ask.confidence >= least)) return 'confidence';
  if (state.goals.find((goal) => goal.id === ask.goalId)?.status === 'achieved') return 'achieved';
  const matches = (entry: CompassLogEntry) => similarQuestions(entry.text, ask.text);
  if (state.log.some((entry) => entry.status === 'skipped' && matches(entry))) return 'skipped';
  // ADR-0176: the goal on screen may come back in any words: its question is reworded in place, never a "repeat".
  if (state.askNext && (state.askNext.text === ask.text || state.askNext.goalId === ask.goalId)) {
    return null;
  }
  // ADR-0176: a repeat is the same question for the same goal, shown or asked lately (before: any goal, any time in
  // ten minutes, so the card's own question and short questions of other goals were dropped).
  if (
    state.log.some(
      (entry) =>
        (entry.status === 'used' || entry.status === 'shown') &&
        entry.goalId === ask.goalId &&
        now - entry.at <= REPEAT_WINDOW_MS &&
        matches(entry),
    )
  ) {
    return 'repeat';
  }
  return null;
}

/**
 * A suggested question's words and goal, when it has the right shape.
 *
 * @param value A received value.
 * @returns The question, or null.
 * Called from: checkAskNext()
 */
function askOption(value: unknown): CompassAskOption | null {
  const item = value as Partial<CompassAskOption> | null | undefined;
  const text = typeof item?.text === 'string' ? item.text.replace(/\s+/g, ' ').trim() : '';
  if (text === '' || text.length > COMPASS_LIMITS.question || typeof item?.goalId !== 'string') {
    return null;
  }
  // ADR-0176: "[budget]" names the goal budget.
  return { text, goalId: cleanGoalId(item.goalId), why: short(item.why, COMPASS_LIMITS.note) };
}

/**
 * The question that may be shown: the main one, or (when it must not be shown) the first alternative that may be
 * (ADR-0171: the card is never emptied by one bad suggestion).
 *
 * @param value   The received value (null: no question).
 * @param context See AskContext.
 * @param drops   Counts what is dropped.
 * @returns The question with the alternatives that may be shown, or null.
 * Called from: loop.ts; tests
 */
export function checkAskNext(
  value: unknown,
  context: AskContext,
  drops: DropCounts = {},
): CompassAskNextReply | null {
  if (value === null || value === undefined) return null;
  const item = value as Partial<CompassAskNextReply>;
  const main = askOption(value);
  if (!main || typeof item.confidence !== 'number') {
    drop(drops, 'ask-shape');
    return null;
  }
  const others = (Array.isArray(item.alternatives) ? item.alternatives : [])
    .map(askOption)
    .filter((one): one is CompassAskOption => one !== null && one.text !== main.text);
  const passing: CompassAskOption[] = [];
  [main, ...others].forEach((option, index) => {
    const reason = askDropReason(
      index === 0 ? { ...option, confidence: item.confidence! } : option,
      context,
    );
    if (reason) drop(drops, `ask-${reason}`);
    else if (!passing.some((one) => one.text === option.text)) passing.push(option);
  });
  const [first, ...rest] = passing;
  if (!first) return null;
  return { ...first, confidence: item.confidence, alternatives: rest.slice(0, MAX_ALTERNATIVES) };
}

/**
 * The points not made: known 'say' goals that are not achieved.
 *
 * @param value The received list.
 * @param goals The setup's goals.
 * @param state The state.
 * @returns The ids, each once.
 * Called from: features/live/useCompass.ts; tests
 */
export function checkPoints(
  value: unknown,
  goals: readonly CompassGoal[],
  state: Pick<CompassState, 'goals'>,
): string[] {
  if (!Array.isArray(value)) return [];
  const open = new Set(
    goals
      .filter(
        (goal) =>
          goal.kind === 'say' &&
          state.goals.find((one) => one.id === goal.id)?.status !== 'achieved',
      )
      .map((goal) => goal.id),
  );
  return [
    ...new Set(
      value
        .filter((id): id is string => typeof id === 'string')
        .map(cleanGoalId)
        .filter((id) => open.has(id)),
    ),
  ];
}

/**
 * The warning line.
 *
 * @param value The received value.
 * @returns The warning, or null.
 * Called from: features/live/useCompass.ts; tests
 */
export function checkWarning(value: unknown): CompassWarning | null {
  const warning = value as Partial<CompassWarning> | null;
  const text = short(warning?.text, COMPASS_LIMITS.note);
  if (!warning || text === '') return null;
  // Time and wrapping up are judged in code (heads-up in panel.ts): only the drift is the model's to see.
  return warning.kind === 'off-track' ? { kind: warning.kind, text } : null;
}

/** The parts of a live reply that have arrived and passed their checks. */
export interface CheckedReply {
  /** Goal changes, once that field is complete. */
  goals?: CompassGoalChange[];
  /** Facts, once complete. */
  facts?: CompassFactChange[];
  /** The other fields as received, once complete (checked against the state when applied). */
  rest: Record<string, unknown>;
  /** True once the text is a whole, valid reply. */
  whole: boolean;
}

/**
 * Reads a live reply while it streams. Bad JSON never throws: only the parts that are complete and pass their
 * checks come back.
 *
 * @param text  The reply so far.
 * @param goals The setup's goals.
 * @param lines The lines sent.
 * @param drops Counts what is dropped (pass a fresh one per reading).
 * @returns See CheckedReply.
 * Called from: features/live/useCompass.ts; tests
 */
export function readLiveReply(
  text: string,
  goals: readonly CompassGoal[],
  lines: SentLines,
  drops: DropCounts = {},
): CheckedReply {
  const members = completeMembers(text);
  const { goals: goalList, facts: factList, ...rest } = members;
  return {
    ...('goals' in members ? { goals: checkGoalChanges(goalList, goals, lines, drops) } : {}),
    ...('facts' in members ? { facts: checkFacts(factList, lines, drops) } : {}),
    rest,
    whole: typeof members.silent === 'boolean',
  };
}

/**
 * The after-call results with everything that does not check out taken away: unknown goals, quotes that are not in
 * the line they name (a goal without a real quote counts as missing), facts without one, and text over its limits.
 * Every goal has exactly one row.
 *
 * @param results The received results.
 * @param goals   The goals.
 * @param lines   The call's lines, as sent.
 * @returns The results to keep.
 * Called from: core/compass/afterCall.ts; tests
 */
export function checkResults(
  results: CompassResults,
  goals: readonly CompassGoal[],
  lines: readonly CompassLine[],
): CompassResults {
  const sent = sentLines(lines);
  const list = (value: unknown): string[] =>
    (Array.isArray(value) ? value : [])
      .map((item) => short(item, COMPASS_LIMITS.factValue))
      .filter((item) => item !== '')
      .slice(0, 20);
  const seen = new Map(
    results.scorecard
      .filter((row) => isStatus(row.status))
      .map((row) => [row.goalId, row] as const),
  );
  const facts = checkFacts(results.facts, sent);
  const conversation = lines.map((line) => line.text).join('\n');
  const draft = results.followUp;
  // A line of the follow-up with a number nobody said is left out.
  const body = (draft?.body ?? '')
    .split('\n')
    .filter((line) => numbersFrom(line.replace(/^\s*\d+[.)]\s+/, ''), conversation))
    .join('\n')
    .trim()
    .slice(0, COMPASS_LIMITS.followUp);
  return {
    scorecard: goals.map((goal) => {
      const row = seen.get(goal.id);
      const evidence = goalEvidence(row?.evidence, goal, row?.status === 'achieved', sent).slice(
        0,
        3,
      );
      const status = row && evidence.length > 0 ? row.status : 'missing';
      const answer = status === 'missing' ? '' : checkAnswer(row?.answer, evidence);
      return {
        goalId: goal.id,
        status,
        ...(answer ? { answer } : {}),
        evidence: status === 'missing' ? [] : evidence,
        // A note whose quotes did not check out is not kept either.
        note:
          row && (row.status === 'missing' || evidence.length > 0)
            ? short(row.note, COMPASS_LIMITS.note)
            : '',
      };
    }),
    facts,
    missing: list(results.missing),
    followUps: list(results.followUps),
    nextSteps: list(results.nextSteps),
    summary: short(results.summary, COMPASS_LIMITS.summary),
    practice: results.practice,
    actions: checkActions(results.actions, sent).slice(0, 20),
    ...(draft && body !== ''
      ? { followUp: { kind: draft.kind, subject: short(draft.subject, 160), body } }
      : {}),
  };
}
