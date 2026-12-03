/**
 * File: apps/web/src/core/compass/planEdit.ts
 * Purpose: "Fix it for me" (ADR-0176): the user types a change ("remove duplicates, add support included as a point"),
 *          the planner returns the plan after it, and this code checks every changed or new line with the planner's own
 *          checks (quotes, numbers, names, currencies and units; kinds and sides; a playbook goal keeps its kind; new
 *          goals that mean the same as one kept are left out; at most two of the model's own), then lists what changed,
 *          so the user sees it before it applies.
 * Used by: ./planSession.ts (editPlan), src/features/compass/setup/FixIt.tsx; tests
 * Depends on: ./plan.ts, @kite/shared
 * Architecture: docs/decisions/ADR-0176-compass-planner-v2-and-plan-states.md
 *
 * Pure. Text is never logged.
 */
import {
  COMPASS_LIMITS,
  defaultCompletedBy,
  defaultDoneWhen,
  doneWhenFitsKind,
  goalKindOf,
  sameGoalId,
  type CompassGoal,
  type CompassPlanReply,
} from '@kite/shared';
import {
  checkedNewGoal,
  freeId,
  kindForTitle,
  MAX_SUGGESTED,
  planSources,
  sameMeaningAs,
  type PlanInput,
  type PlanSources,
} from './plan';
import { namesFrom, numbersFrom, unitsFrom } from './similar';

/** One change, as the preview shows it. */
export interface PlanChange {
  /** What happened to the goal. */
  kind: 'added' | 'removed' | 'changed' | 'moved';
  /** The goal after the change (the removed goal itself for 'removed'). */
  goal: CompassGoal;
  /** The goal before ('changed' and 'moved'). */
  before?: CompassGoal;
}

/** A checked change of a plan. */
export interface CheckedEdit {
  /** The goals after the change, numbered, must-haves first. */
  goals: CompassGoal[];
  /** What changed, in the plan's order (removed ones last). */
  changes: PlanChange[];
  /** Lines that failed a check and were left as they were (counts only). */
  dropped: number;
  /** New goals left out because they mean the same as a goal kept (counts only). */
  merged: number;
}

/**
 * Text on one line.
 *
 * @param text The text.
 * @returns It, with spacing made single.
 * Called from: checkedEdit()
 */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Whether nothing specific in a text is unknown.
 *
 * @param text    The text.
 * @param sources The sources.
 * @returns True when it may be used.
 * Called from: checkedEdit()
 */
function known(text: string, sources: PlanSources): boolean {
  return (
    numbersFrom(text, sources.anySource) &&
    namesFrom(text, sources.anySource) &&
    unitsFrom(text, sources.anySource)
  );
}

/**
 * A kept goal with the planner's changes that pass the checks; the rest stays as it was.
 *
 * @param before  The goal now.
 * @param item    The planner's version.
 * @param sources The sources.
 * @returns The goal, and how many of its changes failed.
 * Called from: checkedEdit()
 */
function changedGoal(
  before: CompassGoal,
  item: CompassPlanReply['goals'][number],
  sources: PlanSources,
): { goal: CompassGoal; failed: number } {
  let failed = 0;
  const title = oneLine(item.title);
  const doneWhen = oneLine(item.doneWhen);
  // A playbook goal keeps its kind; another follows what its title and words say it is.
  const kind =
    before.source.kind === 'playbook'
      ? before.kind
      : kindForTitle(goalKindOf(item.kind), title || before.title, doneWhen);
  const titleOk = title !== '' && title.length <= COMPASS_LIMITS.title && known(title, sources);
  if (title !== before.title && !titleOk) failed += 1;
  const nextTitle = title !== before.title && titleOk ? title : before.title;
  const doneOk =
    doneWhen.length >= COMPASS_LIMITS.doneWhenMin &&
    doneWhen.length <= COMPASS_LIMITS.doneWhen &&
    doneWhenFitsKind(kind, doneWhen) &&
    known(doneWhen, sources);
  if (doneWhen !== before.doneWhen && !doneOk) failed += 1;
  let nextDone = doneWhen !== before.doneWhen && doneOk ? doneWhen : before.doneWhen;
  if (!doneWhenFitsKind(kind, nextDone)) nextDone = defaultDoneWhen(kind, nextTitle);
  const questions =
    kind === 'say'
      ? []
      : item.questions
          .map(oneLine)
          .filter(
            (one) =>
              one !== '' && one.length <= COMPASS_LIMITS.readyQuestion && known(one, sources),
          )
          .slice(0, COMPASS_LIMITS.questions);
  const words = nextTitle !== before.title || nextDone !== before.doneWhen || kind !== before.kind;
  const goal: CompassGoal = {
    ...before,
    title: nextTitle,
    doneWhen: nextDone,
    kind,
    completedBy: defaultCompletedBy(kind),
    ...(kind === 'say'
      ? {}
      : { questions: questions.length > 0 ? questions : (before.questions ?? []) }),
    // Changed words are the user's from then on (as an edit by hand); a playbook goal keeps its id's source.
    source: words && before.source.kind !== 'playbook' ? { kind: 'user' } : before.source,
  };
  if (kind === 'say') delete goal.questions;
  if (item.nice) goal.nice = true;
  else delete goal.nice;
  return { goal, failed };
}

/**
 * Whether two goals differ in words, kind or questions.
 *
 * @param a A goal.
 * @param b Another.
 * @returns True when they differ.
 * Called from: checkedEdit()
 */
function differs(a: CompassGoal, b: CompassGoal): boolean {
  return (
    a.title !== b.title ||
    a.doneWhen !== b.doneWhen ||
    a.kind !== b.kind ||
    JSON.stringify(a.questions ?? []) !== JSON.stringify(b.questions ?? [])
  );
}

/**
 * ADR-0176: the plan after the user's change, every line checked, with what changed.
 *
 * @param reply       The planner's reply (the plan after the change).
 * @param input       What the plan is made from (playbook, documents, details).
 * @param current     The goals now.
 * @param instruction What the user typed (its words count as typed by the user).
 * @returns The checked change, or null when the reply holds no plan at all.
 * Called from: ./planSession.ts (editPlan); tests
 */
export function checkedEdit(
  reply: CompassPlanReply,
  input: PlanInput,
  current: readonly CompassGoal[],
  instruction: string,
): CheckedEdit | null {
  // An empty reply is a failure, never "remove everything".
  if (reply.goals.length === 0) return null;
  const sources = planSources({ ...input, ask: `${input.ask}\n${instruction}` });
  const kept: CompassGoal[] = [];
  const used = new Set<string>();
  const ids = new Set(current.map((goal) => goal.id));
  let dropped = 0;
  let merged = 0;
  let suggested = current.filter((goal) => goal.source.kind === 'suggested').length;
  for (const item of reply.goals) {
    const before = current.find((goal) => !used.has(goal.id) && sameGoalId(item.fromId, goal.id));
    if (before) {
      used.add(before.id);
      const result = changedGoal(before, item, sources);
      dropped += result.failed;
      kept.push(result.goal);
      continue;
    }
    const checked = checkedNewGoal(
      {
        ...item,
        source:
          item.source === 'document'
            ? 'document'
            : item.source === 'suggested'
              ? 'suggested'
              : 'aim',
      },
      sources,
    );
    if (!checked) {
      dropped += 1;
      continue;
    }
    // What the user asked for is theirs ("You"), not the model's.
    const goal: CompassGoal =
      checked.goal.source.kind === 'aim'
        ? { ...checked.goal, source: { kind: 'user' } }
        : checked.goal;
    if (sameMeaningAs(goal, kept)) {
      merged += 1;
      continue;
    }
    if (goal.source.kind === 'suggested') {
      if (suggested >= MAX_SUGGESTED) {
        dropped += 1;
        continue;
      }
      suggested += 1;
    }
    const id = freeId(goal.id, ids);
    ids.add(id);
    kept.push({ ...goal, id, ...(item.nice ? { nice: true } : {}) });
  }
  const goals = [...kept.filter((goal) => !goal.nice), ...kept.filter((goal) => goal.nice)]
    .slice(0, COMPASS_LIMITS.goals)
    .map((goal, priority) => ({ ...goal, priority }));
  const changes: PlanChange[] = [];
  for (const goal of goals) {
    const before = current.find((one) => one.id === goal.id);
    if (!before) changes.push({ kind: 'added', goal });
    else if (differs(before, goal)) changes.push({ kind: 'changed', goal, before });
    else if ((before.nice === true) !== (goal.nice === true)) {
      changes.push({ kind: 'moved', goal, before });
    }
  }
  for (const goal of current) {
    if (!goals.some((one) => one.id === goal.id)) changes.push({ kind: 'removed', goal });
  }
  return { goals, changes, dropped, merged };
}
