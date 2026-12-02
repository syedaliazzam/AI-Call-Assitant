/**
 * File: apps/web/src/core/compass/validate.ts
 * Purpose: Checks everything Compass writes before any of it is shown or kept (ADR-0165): quotes must be in the
 *          exact text of the line they name, unknown goals are dropped, sizes are enforced, and a question is
 *          dropped when it is unsure, answered, repeated, skipped, or held by calm mode. Also the after-call
 *          results (ADR-0168).
 * Used by: src/features/live/useCompass.ts, src/core/compass/afterCall.ts
 * Depends on: @kite/shared, ./partial.ts
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md
 *
 * Pure. Text is never logged: dropped parts are counted by reason only.
 */
import {
  COMPASS_LIMITS,
  type CompassAskNextReply,
  type CompassFactChange,
  type CompassGoal,
  type CompassGoalChange,
  type CompassGoalStatus,
  type CompassLine,
  type CompassLogEntry,
  type CompassResults,
  type CompassState,
  type CompassWarning,
  type Evidence,
} from '@kite/shared';
import { completeMembers } from './partial';

/** The least sure a suggested question may be. */
export const MIN_CONFIDENCE = 0.6;

/** The on-device speech engine is less certain, so a question must be surer. */
export const MIN_CONFIDENCE_ON_DEVICE = 0.7;

/** A question like one shown this recently is a repeat, ms. */
export const REPEAT_WINDOW_MS = 10 * 60_000;

/** How alike two questions may be (share of their words) before one counts as a repeat. */
const SIMILAR_SHARE = 0.6;

/** Words that say nothing about what a question asks. */
const STOP_WORDS = new Set(
  (
    'a an and any are as at be been but by can could did do does for from get give going had has have how i if in ' +
    'is it its just like me mind my of on or our out please so some tell that the their them there they this to ' +
    'us was we were what when where which who why will with would you your'
  ).split(' '),
);

/** Why a question was not shown. */
export type AskDropReason =
  'shape' | 'unknown-goal' | 'confidence' | 'achieved' | 'repeat' | 'skipped' | 'calm';

/** Counts of what was dropped, by reason (for the call log; no text). */
export type DropCounts = Record<string, number>;

/** The lines a run sent, by id. */
export type SentLines = ReadonlyMap<string, string>;

/**
 * The lines a run sent, by id, for the checks.
 *
 * @param groups The groups of lines sent (recent, new, recheck).
 * @returns Their texts by id.
 * Called from: features/live/useCompass.ts, checkResults(); tests
 */
export function sentLines(...groups: readonly (readonly CompassLine[])[]): SentLines {
  return new Map(groups.flat().map((line) => [line.id, line.text]));
}

/**
 * Text with one kind of quote marks and single spaces, for comparing a quote with its line. Nothing else is
 * forgiven: the words, their case and their marks must match.
 *
 * @param text The text.
 * @returns The comparable text.
 * Called from: checkEvidence()
 */
function comparable(text: string): string {
  return text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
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
  return comparable(line).includes(quote) ? { lineId: evidence.lineId, quote } : null;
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
    if (!item || !goals.some((goal) => goal.id === item.id)) {
      drop(drops, 'unknown-goal');
      continue;
    }
    if (!isStatus(item.status)) {
      drop(drops, 'shape');
      continue;
    }
    const evidence = (Array.isArray(item.evidence) ? item.evidence : [])
      .map((one) => checkEvidence(one, lines))
      .filter((one): one is Evidence => one !== null)
      .slice(0, 2);
    if (evidence.length === 0) {
      drop(drops, 'quote');
      continue;
    }
    changes.push({
      id: item.id!,
      status: item.status,
      correction: item.correction === true,
      evidence,
      note: short(item.note, COMPASS_LIMITS.note),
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
 * The words of a question that say what it asks.
 *
 * @param text The question.
 * @returns The words, lower case, without endings that differ between wordings.
 * Called from: similarQuestions()
 */
function keyWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
      .map((word) => word.replace(/(ing|ed|es|s)$/, '')),
  );
}

/**
 * Whether two questions ask the same thing in nearly the same words.
 *
 * @param a A question.
 * @param b Another.
 * @returns True when they are alike.
 * Called from: askDropReason(); tests
 */
export function similarQuestions(a: string, b: string): boolean {
  const first = keyWords(a);
  const second = keyWords(b);
  if (first.size === 0 || second.size === 0) {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
  }
  const shared = [...first].filter((word) => second.has(word)).length;
  return shared / Math.min(first.size, second.size) >= SIMILAR_SHARE && shared >= 1;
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

/**
 * Why a question must not be shown, or null when it may be.
 *
 * @param ask     The question.
 * @param context See AskContext.
 * @returns The reason, or null.
 * Called from: checkAskNext(); tests
 */
export function askDropReason(
  ask: CompassAskNextReply,
  context: AskContext,
): Exclude<AskDropReason, 'shape'> | null {
  const { state, goals, now } = context;
  if (!goals.some((goal) => goal.id === ask.goalId)) return 'unknown-goal';
  if (context.hold) return 'calm';
  const least = context.onDevice ? MIN_CONFIDENCE_ON_DEVICE : MIN_CONFIDENCE;
  if (!(ask.confidence >= least)) return 'confidence';
  if (state.goals.find((goal) => goal.id === ask.goalId)?.status === 'achieved') return 'achieved';
  const matches = (entry: CompassLogEntry) => similarQuestions(entry.text, ask.text);
  if (state.log.some((entry) => entry.status === 'skipped' && matches(entry))) return 'skipped';
  // The one on screen may come back as it is: it stays.
  if (state.askNext && state.askNext.text === ask.text) return null;
  if (
    state.log.some(
      (entry) =>
        (entry.status === 'used' || entry.status === 'shown') &&
        now - entry.at <= REPEAT_WINDOW_MS &&
        matches(entry),
    )
  ) {
    return 'repeat';
  }
  return null;
}

/**
 * The question that may be shown.
 *
 * @param value   The received value (null: no question).
 * @param context See AskContext.
 * @param drops   Counts what is dropped.
 * @returns The question, or null.
 * Called from: features/live/useCompass.ts; tests
 */
export function checkAskNext(
  value: unknown,
  context: AskContext,
  drops: DropCounts = {},
): CompassAskNextReply | null {
  if (value === null || value === undefined) return null;
  const item = value as Partial<CompassAskNextReply>;
  const text = typeof item.text === 'string' ? item.text.replace(/\s+/g, ' ').trim() : '';
  if (
    text === '' ||
    text.length > COMPASS_LIMITS.question ||
    typeof item.goalId !== 'string' ||
    typeof item.confidence !== 'number'
  ) {
    drop(drops, 'ask-shape');
    return null;
  }
  const ask: CompassAskNextReply = {
    text,
    goalId: item.goalId,
    why: short(item.why, COMPASS_LIMITS.note),
    confidence: item.confidence,
    alternatives: (Array.isArray(item.alternatives) ? item.alternatives : [])
      .map((one) => short(one, COMPASS_LIMITS.question))
      .filter((one) => one !== '' && one !== text)
      .slice(0, 2),
  };
  const reason = askDropReason(ask, context);
  if (reason) {
    drop(drops, `ask-${reason}`);
    return null;
  }
  return ask;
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
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && open.has(id)))];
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
  return warning.kind === 'time' || warning.kind === 'off-track'
    ? { kind: warning.kind, text }
    : null;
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
  return {
    scorecard: goals.map((goal) => {
      const row = seen.get(goal.id);
      const evidence = (row?.evidence ?? [])
        .map((one) => checkEvidence(one, sent))
        .filter((one): one is Evidence => one !== null)
        .slice(0, 3);
      const status = row && evidence.length > 0 ? row.status : 'missing';
      return {
        goalId: goal.id,
        status,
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
  };
}
