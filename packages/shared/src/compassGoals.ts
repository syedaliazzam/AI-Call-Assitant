/**
 * File: packages/shared/src/compassGoals.ts
 * Purpose: The rules of Compass's goal format (ADR-0169): what a valid goal is, reading a stored goal of any version
 *          (the first version had a label, a description and signals), the cap of 10 active goals with the rest in
 *          "Nice to have", and reading a stored setup, playbook or meeting type of any version.
 * Used by: apps/web/src/core/compass/*, apps/web/src/server/compass/*, apps/web/src/features/compass/*
 * Depends on: ./compass.ts (types and limits), ./compassTemplates.ts (the built-in playbooks' live parts)
 * Architecture: docs/decisions/ADR-0169-compass-v2-goals-and-playbooks.md
 *
 * Pure. Goal text is the user's content: never logged.
 */
import {
  COMPASS_LIMITS,
  COMPASS_MODES,
  COMPASS_STAGE_IDS,
  MEETING_TYPES,
  type CompassCompletedBy,
  type CompassGoal,
  type CompassGoalKind,
  type CompassPlaybookPart,
  type CompassSetup,
  type CompassSource,
  type CompassStage,
  type CompassTemplate,
  type MeetingType,
} from './compass';
import { builtInTemplate } from './compassTemplates';

/** Where a goal may come from. */
const SOURCES: readonly string[] = ['playbook', 'document', 'last-call', 'suggested', 'user'];

/**
 * Text on one line, cut to a limit.
 *
 * @param value Any value.
 * @param chars The limit.
 * @returns The text ('' for anything that is not text).
 * Called from: the functions here
 */
function line(value: unknown, chars: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, chars).trim() : '';
}

/**
 * A list of short texts.
 *
 * @param value Any value.
 * @param count How many at most.
 * @param chars How long each may be.
 * @returns The texts, empty ones left out.
 * Called from: cleanGoal(), playbookPart()
 */
function lines(value: unknown, count: number, chars: number): string[] {
  return (Array.isArray(value) ? value : [])
    .map((item) => line(item, chars))
    .filter((item) => item !== '')
    .slice(0, count);
}

/**
 * A kind of meeting of any version ('technical' became 'project').
 *
 * @param value A stored value.
 * @returns The kind ('general' for anything unknown).
 * Called from: normaliseSetup(), normaliseTemplate(), the stores and prefs; tests
 */
export function meetingTypeOf(value: unknown): MeetingType {
  if (value === 'technical') return 'project';
  return MEETING_TYPES.find((type) => type === value) ?? 'general';
}

/**
 * Who completes a goal when nothing says so.
 *
 * @param kind The goal's kind.
 * @returns 'them' for something to learn, 'you' for a point to make.
 * Called from: cleanGoal(), the plan editor; tests
 */
export function defaultCompletedBy(kind: CompassGoalKind): CompassCompletedBy {
  return kind === 'say' ? 'you' : 'them';
}

/**
 * "Done when" for a goal that has none.
 *
 * @param kind  The goal's kind.
 * @param title Its title.
 * @returns A sentence within the limits.
 * Called from: cleanGoal(), the plan editor; tests
 */
export function defaultDoneWhen(kind: CompassGoalKind, title: string): string {
  return (
    kind === 'say' ? `The user says this clearly: ${title}.` : `They answer this clearly: ${title}.`
  ).slice(0, COMPASS_LIMITS.doneWhen);
}

/**
 * Where a stored goal comes from.
 *
 * @param value    The stored value.
 * @param fallback What to use when it is missing (a goal of the first version).
 * @returns The source.
 * Called from: cleanGoal()
 */
function sourceOf(value: unknown, fallback: CompassSource): CompassSource {
  const source = value as Partial<CompassSource> | null | undefined;
  if (!source || !SOURCES.includes(String(source.kind))) return fallback;
  const file = line(source.file, 300);
  const quote = line(source.quote, COMPASS_LIMITS.quote);
  return {
    kind: source.kind!,
    ...(file ? { file } : {}),
    ...(quote ? { quote } : {}),
  };
}

/**
 * A stored or received goal of any version, in today's format and within the limits.
 *
 * @param value    The goal (a first-version one has label and description).
 * @param priority Its place when it has none.
 * @param source   Where it comes from when it does not say.
 * @returns The goal, or null without an id or words.
 * Called from: cleanGoals(), core/compass/plan.ts; tests
 */
export function cleanGoal(
  value: unknown,
  priority = 0,
  source: CompassSource = { kind: 'user' },
): CompassGoal | null {
  const goal = value as
    | (Partial<CompassGoal> & {
        /** The first version's title. */
        label?: unknown;
        /** The first version's "done when". */
        description?: unknown;
      })
    | null
    | undefined;
  if (!goal || typeof goal.id !== 'string' || goal.id === '') return null;
  const title = line(goal.title ?? goal.label, COMPASS_LIMITS.title);
  if (title === '') return null;
  const kind: CompassGoalKind = goal.kind === 'say' ? 'say' : 'learn';
  const written = line(goal.doneWhen ?? goal.description, COMPASS_LIMITS.doneWhen);
  const doneWhen =
    written.length >= COMPASS_LIMITS.doneWhenMin ? written : defaultDoneWhen(kind, title);
  const completedBy =
    goal.completedBy === 'them' || goal.completedBy === 'you' || goal.completedBy === 'either'
      ? goal.completedBy
      : defaultCompletedBy(kind);
  const notCount = lines(goal.notCount, COMPASS_LIMITS.notCount, COMPASS_LIMITS.notCountText);
  // Ready questions are for goals to learn only.
  const questions =
    kind === 'learn'
      ? lines(goal.questions, COMPASS_LIMITS.questions, COMPASS_LIMITS.readyQuestion)
      : [];
  return {
    id: goal.id.slice(0, 80),
    title,
    kind,
    doneWhen,
    completedBy,
    ...(notCount.length > 0 ? { notCount } : {}),
    ...(questions.length > 0 ? { questions } : {}),
    source: sourceOf(goal.source, source),
    priority: typeof goal.priority === 'number' ? goal.priority : priority,
    ...(goal.nice === true ? { nice: true } : {}),
    ...(goal.isNew === true ? { isNew: true } : {}),
  };
}

/**
 * Why a goal does not fit the format, or null when it does.
 *
 * @param goal The goal.
 * @returns A short sentence for the person editing it.
 * Called from: the plan editor, the playbook editor, server/compass/company.ts; tests
 */
export function goalProblem(goal: CompassGoal): string | null {
  const title = goal.title.trim();
  if (title === '') return 'Give the goal a title.';
  if (title.length > COMPASS_LIMITS.title) {
    return `The title is longer than ${COMPASS_LIMITS.title} characters.`;
  }
  const doneWhen = goal.doneWhen.trim();
  if (doneWhen.length < COMPASS_LIMITS.doneWhenMin || doneWhen.length > COMPASS_LIMITS.doneWhen) {
    return `"Done when" needs ${COMPASS_LIMITS.doneWhenMin} to ${COMPASS_LIMITS.doneWhen} characters.`;
  }
  const questions = goal.questions ?? [];
  if (goal.kind === 'say' && questions.length > 0) return 'A point to make has no questions.';
  if (questions.length > COMPASS_LIMITS.questions) {
    return `At most ${COMPASS_LIMITS.questions} questions.`;
  }
  if (questions.some((question) => question.length > COMPASS_LIMITS.readyQuestion)) {
    return `A question is longer than ${COMPASS_LIMITS.readyQuestion} characters.`;
  }
  if ((goal.notCount ?? []).length > COMPASS_LIMITS.notCount) {
    return `At most ${COMPASS_LIMITS.notCount} examples that do not count.`;
  }
  return null;
}

/**
 * Goals in order, with the first 10 active and the rest "Nice to have" (those the user put there stay there).
 *
 * @param goals The goals, any order.
 * @returns The goals, at most COMPASS_LIMITS.goals, with their places numbered: active ones first.
 * Called from: cleanGoals(), core/compass/plan.ts, core/compass/state.ts, the plan editor; tests
 */
export function capGoals(goals: readonly CompassGoal[]): CompassGoal[] {
  const ordered = [...goals].sort((a, b) => a.priority - b.priority);
  const chosen = ordered.filter((goal) => !goal.nice);
  const active = chosen.slice(0, COMPASS_LIMITS.activeGoals);
  const nice = [
    ...chosen.slice(COMPASS_LIMITS.activeGoals),
    ...ordered.filter((goal) => goal.nice),
  ];
  return [...active, ...nice].slice(0, COMPASS_LIMITS.goals).map((goal, priority) => {
    const { nice: _was, ...rest } = goal;
    return { ...rest, priority, ...(priority >= active.length ? { nice: true } : {}) };
  });
}

/**
 * Stored or received goals of any version: cleaned, ids unique, capped.
 *
 * @param value  The list.
 * @param source Where a goal comes from when it does not say.
 * @returns The goals.
 * Called from: normaliseSetup(), normaliseTemplate(), core/storage readers; tests
 */
export function cleanGoals(value: unknown, source?: CompassSource): CompassGoal[] {
  const seen = new Set<string>();
  const list = (Array.isArray(value) ? value : []).flatMap((item, index) => {
    const goal = cleanGoal(item, index, source);
    if (!goal || seen.has(goal.id)) return [];
    seen.add(goal.id);
    return [goal];
  });
  // First-version goals were numbered inside each kind: what to learn came first.
  const old = (Array.isArray(value) ? value : []).some(
    (item) => item && typeof item === 'object' && 'label' in item && !('title' in item),
  );
  const ordered = old
    ? [...list].sort((a, b) =>
        a.kind === b.kind ? a.priority - b.priority : a.kind === 'learn' ? -1 : 1,
      )
    : list;
  return capGoals(old ? ordered.map((goal, priority) => ({ ...goal, priority })) : ordered);
}

/**
 * The active goals (not "Nice to have"), in order.
 *
 * @param goals The goals.
 * @returns The active ones.
 * Called from: core/compass/*, features/compass/*; tests
 */
export function activeGoals(goals: readonly CompassGoal[]): CompassGoal[] {
  return goals.filter((goal) => !goal.nice).sort((a, b) => a.priority - b.priority);
}

/**
 * The live parts of a stored playbook, each missing part from the built-in playbook of its meeting type.
 *
 * @param value       What is stored (a template, a setup's playbook part, or nothing).
 * @param meetingType The kind of meeting.
 * @returns The parts.
 * Called from: normaliseSetup(), normaliseTemplate(); tests
 */
export function playbookPart(value: unknown, meetingType: MeetingType): CompassPlaybookPart {
  const part = (value ?? {}) as Partial<CompassPlaybookPart>;
  const base = builtInTemplate(meetingType);
  const stages = (Array.isArray(part.stages) ? part.stages : []).flatMap(
    (stage): CompassStage[] => {
      const id = COMPASS_STAGE_IDS.find((known) => known === stage?.id);
      const title = line(stage?.title, 40);
      const until = Number(stage?.until);
      return id && title && until > 0 && until <= 1 ? [{ id, title, until }] : [];
    },
  );
  return {
    mode: COMPASS_MODES.find((mode) => mode === part.mode) ?? base.mode,
    stages: stages.length > 0 ? stages : base.stages,
    wrapUpCues: Array.isArray(part.wrapUpCues)
      ? lines(part.wrapUpCues, COMPASS_LIMITS.cues, COMPASS_LIMITS.cue)
      : base.wrapUpCues,
    closingGoalIds: Array.isArray(part.closingGoalIds)
      ? lines(part.closingGoalIds, COMPASS_LIMITS.goals, 80)
      : base.closingGoalIds,
  };
}

/**
 * A stored setup of any version, in today's format.
 *
 * @param setup The stored setup.
 * @returns The setup.
 * Called from: the browser code that reads Session.compass; tests
 */
export function normaliseSetup(setup: CompassSetup): CompassSetup {
  const meetingType = meetingTypeOf(setup.meetingType);
  return {
    ...setup,
    meetingType,
    ...(setup.templateId === 'built-in:technical' ? { templateId: 'built-in:project' } : {}),
    goals: cleanGoals(setup.goals),
    playbook: playbookPart(setup.playbook, meetingType),
  };
}

/**
 * A stored playbook or template of any version, in today's format.
 *
 * @param template The stored template.
 * @returns The template.
 * Called from: core/storage/compass.ts, server/compass/company.ts, core/compass/client.ts; tests
 */
export function normaliseTemplate<T extends CompassTemplate>(template: T): T {
  const meetingType = meetingTypeOf(template.meetingType);
  return {
    ...template,
    meetingType,
    goals: cleanGoals(template.goals, { kind: 'playbook' }),
    ...playbookPart(template, meetingType),
    questionStyle: line(template.questionStyle, COMPASS_LIMITS.style),
    triggers: line(template.triggers, COMPASS_LIMITS.style),
  };
}

/**
 * The playbook of a kind of meeting: the one an admin saved for it, else the built-in one.
 *
 * @param meetingType The kind of meeting.
 * @param company     The company's playbooks and templates.
 * @returns The playbook.
 * Called from: features/compass/*, core/compass/plan.ts, server/compass/http.ts; tests
 */
export function playbookFor(
  meetingType: MeetingType,
  company: readonly CompassTemplate[],
): CompassTemplate {
  return (
    company.find((one) => one.forType === true && one.meetingType === meetingType) ??
    builtInTemplate(meetingType)
  );
}
